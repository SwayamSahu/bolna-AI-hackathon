"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireClinician } from "@/lib/auth";
import { startIntakeCall, type StartCallResult } from "@/lib/calls/start";
import { normalizePhone } from "@/lib/phone";
import { sanitizeQuestions } from "@/lib/questions";
import { createClient } from "@/lib/supabase/server";

export type PatientFormState = { ok: boolean; message?: string; errors?: Record<string, string>; values?: Record<string, string> };

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v));

const PatientSchema = z.object({
  full_name: z.string().trim().min(1, "Full name is required.").max(200),
  country: z.string().regex(/^[A-Z]{2}$/).default("IN"),
  phone: z.string().trim().min(1, "Mobile number is required.").max(32),
  age: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 130) {
        ctx.addIssue({ code: "custom", message: "Enter an age between 0 and 130." });
        return z.NEVER;
      }
      return n;
    }),
  preferred_language: z.enum(["en", "hi"]).default("en"),
  appointment_date: z
    .string()
    .trim()
    .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Use a valid date.")
    .transform((v) => (v === "" ? null : v)),
  visit_reason: optionalText(1000),
  clinician_notes: optionalText(5000),
  question_set_id: z
    .string()
    .trim()
    .transform((v) => (/^[0-9a-f-]{36}$/i.test(v) ? v : null)),
  questions: z.string().max(20000),
  save_as_set_name: optionalText(120),
});

const FIELDS = ["call_now", "call_consent", "full_name", "country", "phone", "age", "preferred_language", "appointment_date", "visit_reason", "clinician_notes", "question_set_id", "questions", "save_as_set_name"];

function rawValues(formData: FormData): Record<string, string> {
  return Object.fromEntries(FIELDS.map((k) => [k, String(formData.get(k) ?? "").slice(0, 20000)]));
}

function parse(formData: FormData) {
  return PatientSchema.safeParse(rawValues(formData));
}

async function buildRecord(formData: FormData): Promise<{ record?: Record<string, unknown>; saveAs?: string | null; callNow?: boolean; state?: PatientFormState }> {
  const parsed = parse(formData);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
    return { state: { ok: false, errors, message: "Please fix the highlighted fields.", values: rawValues(formData) } };
  }
  const v = parsed.data;
  const phone = normalizePhone(v.phone, v.country);
  if (!phone.ok) return { state: { ok: false, errors: { phone: phone.error }, message: "Please fix the highlighted fields.", values: rawValues(formData) } };

  let questions: unknown = [];
  try {
    questions = JSON.parse(v.questions || "[]");
  } catch {
    /* fallthrough */
  }
  const clean = sanitizeQuestions(questions);
  if (clean.length === 0) return { state: { ok: false, errors: { questions: "Add at least one question." }, message: "Please fix the highlighted fields.", values: rawValues(formData) } };

  const callNow = formData.get("call_now") === "on";
  if (callNow && formData.get("call_consent") !== "on") {
    return {
      state: {
        ok: false,
        errors: { call_consent: "Confirm the patient agreed to the call, or untick “Call now”." },
        message: "Please fix the highlighted fields.",
        values: rawValues(formData),
      },
    };
  }

  // owner_id is intentionally absent: the database sets it from the session.
  return {
    callNow,
    record: {
      full_name: v.full_name,
      phone_e164: phone.e164,
      age: v.age,
      preferred_language: v.preferred_language,
      appointment_date: v.appointment_date,
      visit_reason: v.visit_reason,
      clinician_notes: v.clinician_notes,
      question_set_id: v.question_set_id,
      questions: clean,
    },
    saveAs: v.save_as_set_name,
  };
}

async function maybeSaveQuestionSet(supabase: Awaited<ReturnType<typeof createClient>>, name: string | null | undefined, questions: unknown) {
  if (!name) return null;
  const { data } = await supabase.from("question_sets").insert({ name, questions }).select("id").single();
  return data?.id ?? null;
}

/** Places the intake call right after a save when "Call now" was ticked (consent already checked). */
async function afterSave(clinician: Awaited<ReturnType<typeof requireClinician>>, patientId: string, callNow: boolean | undefined): Promise<never> {
  if (!callNow) redirect(`/patients/${patientId}?saved=1`);
  const result = await startIntakeCall(clinician, { patientId, idempotencyKey: randomUUID(), consentConfirmed: true });
  revalidatePath(`/patients/${patientId}`);
  if (result.ok) redirect(`/patients/${patientId}?call=started`);
  redirect(`/patients/${patientId}?call_error=${encodeURIComponent(result.error.slice(0, 300))}`);
}

export async function createPatient(_prev: PatientFormState, formData: FormData): Promise<PatientFormState> {
  const clinician = await requireClinician();
  const { record, saveAs, callNow, state } = await buildRecord(formData);
  if (!record) return state!;
  const supabase = await createClient();
  const setId = await maybeSaveQuestionSet(supabase, saveAs, record.questions);
  if (setId) record.question_set_id = setId;
  const { data, error } = await supabase.from("patients").insert(record).select("id").single();
  if (error || !data) return { ok: false, message: "Couldn't save the patient. Please try again.", values: rawValues(formData) };
  revalidatePath("/dashboard");
  return afterSave(clinician, data.id, callNow);
}

export async function updatePatient(patientId: string, _prev: PatientFormState, formData: FormData): Promise<PatientFormState> {
  const clinician = await requireClinician();
  const { record, saveAs, callNow, state } = await buildRecord(formData);
  if (!record) return state!;
  const supabase = await createClient();
  const setId = await maybeSaveQuestionSet(supabase, saveAs, record.questions);
  if (setId) record.question_set_id = setId;
  const { data, error } = await supabase.from("patients").update(record).eq("id", patientId).select("id").maybeSingle();
  if (error || !data) return { ok: false, message: "Couldn't save changes. Please try again.", values: rawValues(formData) };
  revalidatePath(`/patients/${patientId}`);
  revalidatePath("/dashboard");
  return afterSave(clinician, patientId, callNow);
}

export async function startCallAction(input: {
  patientId: string;
  idempotencyKey: string;
  consentConfirmed: boolean;
  mockScenario?: string;
}): Promise<StartCallResult> {
  const clinician = await requireClinician();
  const result = await startIntakeCall(clinician, input);
  revalidatePath(`/patients/${input.patientId}`);
  revalidatePath("/dashboard");
  return result;
}
