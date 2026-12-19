"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireClinician } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type SettingsState = { ok: boolean; message?: string };

const ClinicSchema = z.object({
  full_name: z.string().trim().max(120),
  clinic_name: z.string().trim().min(1, "Clinic name is required").max(120),
  recording_notice: z.string().trim().max(600),
  emergency_guidance: z.string().trim().min(10, "Emergency guidance is required").max(800),
});

export async function saveClinicSettings(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const me = await requireClinician();
  const parsed = ClinicSchema.safeParse(Object.fromEntries(["full_name", "clinic_name", "recording_notice", "emergency_guidance"].map((k) => [k, String(fd.get(k) ?? "")])));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  const supabase = await createClient();
  // Column grants allow only these four fields; id/email/active are not writable.
  const { error } = await supabase
    .from("clinicians")
    .update({ ...parsed.data, full_name: parsed.data.full_name || null })
    .eq("id", me.id);
  if (error) return { ok: false, message: "Couldn't save settings." };
  revalidatePath("/settings");
  return { ok: true, message: "Saved." };
}

const ProtocolSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["test", "medication_review"]),
  trigger_keywords: z
    .string()
    .transform((s) => s.split(",").map((k) => k.trim()).filter(Boolean).slice(0, 30))
    .refine((a) => a.length > 0, "Add at least one keyword"),
  suggestion: z.string().trim().min(1).max(1000),
});

export async function addProtocol(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  await requireClinician();
  const parsed = ProtocolSchema.safeParse(Object.fromEntries(["name", "kind", "trigger_keywords", "suggestion"].map((k) => [k, String(fd.get(k) ?? "")])));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  const supabase = await createClient();
  const { error } = await supabase.from("clinical_protocols").insert(parsed.data);
  if (error) return { ok: false, message: "Couldn't add the protocol." };
  revalidatePath("/settings");
  return { ok: true, message: "Protocol added. It applies to reports generated from now on." };
}

export async function toggleProtocol(id: string, active: boolean) {
  await requireClinician();
  if (!z.uuid().safeParse(id).success) return;
  const supabase = await createClient();
  await supabase.from("clinical_protocols").update({ active }).eq("id", id);
  revalidatePath("/settings");
}

export async function deleteProtocol(id: string) {
  await requireClinician();
  if (!z.uuid().safeParse(id).success) return;
  const supabase = await createClient();
  await supabase.from("clinical_protocols").delete().eq("id", id);
  revalidatePath("/settings");
}

export async function deleteQuestionSet(id: string) {
  await requireClinician();
  if (!z.uuid().safeParse(id).success) return;
  const supabase = await createClient();
  await supabase.from("question_sets").delete().eq("id", id);
  revalidatePath("/settings");
}
