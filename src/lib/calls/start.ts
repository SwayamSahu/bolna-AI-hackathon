import "server-only";
import type { Clinician } from "@/lib/auth";
import { bolnaForNewCall } from "@/lib/bolna";
import { isMockScenario } from "@/lib/bolna/fixtures";
import { buildUserData } from "@/lib/bolna/user-data";
import { bolnaMode, serverEnv } from "@/lib/env";
import { errorMessage, log } from "@/lib/log";
import { sanitizeQuestions } from "@/lib/questions";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type StartCallResult =
  | { ok: true; attemptId: string; status: string }
  | { ok: false; error: string; attemptId?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * 1. Create the local attempt (RLS: own patient, 'requested', snapshot of questions).
 * 2. Submit to Bolna.
 * 3. Record the execution id, a definite rejection, or an uncertain outcome.
 * Duplicate protection: idempotency key (same dialog) + one-active-attempt index (any source).
 */
export async function startIntakeCall(
  clinician: Clinician,
  input: { patientId: string; idempotencyKey: string; consentConfirmed: boolean; mockScenario?: string },
): Promise<StartCallResult> {
  if (!input.consentConfirmed) return { ok: false, error: "Confirm the patient agreed to receive the call." };
  if (!UUID_RE.test(input.patientId) || !UUID_RE.test(input.idempotencyKey)) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();

  // Repeated submit of the same dialog: return the original attempt, never dial twice.
  const { data: existing } = await supabase
    .from("call_attempts")
    .select("id, status, patient_id")
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (existing) {
    if (existing.patient_id !== input.patientId) return { ok: false, error: "Invalid request." };
    return { ok: true, attemptId: existing.id, status: existing.status };
  }

  const { data: patient } = await supabase
    .from("patients")
    .select("id, full_name, phone_e164, preferred_language, appointment_date, questions")
    .eq("id", input.patientId)
    .maybeSingle();
  if (!patient) return { ok: false, error: "Patient not found." };

  const questions = sanitizeQuestions(patient.questions);
  if (questions.length === 0) return { ok: false, error: "Add at least one intake question before calling." };

  const mode = bolnaMode();
  if (mode === "live" && !serverEnv().bolnaApiKey) {
    return { ok: false, error: "Live calling is not configured (BOLNA_API_KEY missing)." };
  }
  const mockScenario = mode === "mock" ? (isMockScenario(input.mockScenario) ? input.mockScenario : "completed") : null;

  const { data: attempt, error: insertError } = await supabase
    .from("call_attempts")
    .insert({
      patient_id: patient.id,
      idempotency_key: input.idempotencyKey,
      phone_e164: patient.phone_e164,
      language: patient.preferred_language,
      questions_snapshot: questions,
      consent_confirmed_at: new Date().toISOString(),
      mock_scenario: mockScenario,
    })
    .select("id")
    .single();

  if (insertError || !attempt) {
    if (insertError?.code === "23505") {
      // Either the same idempotency key raced us, or another call is still active.
      const { data: raced } = await supabase.from("call_attempts").select("id, status").eq("idempotency_key", input.idempotencyKey).maybeSingle();
      if (raced) return { ok: true, attemptId: raced.id, status: raced.status };
      return { ok: false, error: "A call for this patient is already active or still being confirmed. Wait for it to finish before retrying." };
    }
    log.error("call.insert_failed", { code: insertError?.code });
    return { ok: false, error: "Could not create the call attempt." };
  }

  const admin = createAdminClient();
  const userData = buildUserData({
    attemptId: attempt.id,
    patientName: patient.full_name,
    language: patient.preferred_language,
    appointmentDate: patient.appointment_date,
    questions,
    clinic: clinician,
  });

  await admin.from("call_attempts").update({ submitted_at: new Date().toISOString() }).eq("id", attempt.id);

  let result;
  try {
    const { bolnaAgentId, bolnaFromNumber } = serverEnv();
    result = await bolnaForNewCall().makeCall(
      { agent_id: bolnaAgentId, recipient_phone_number: patient.phone_e164, from_phone_number: bolnaFromNumber, user_data: userData },
      { mockScenario: mockScenario ?? undefined },
    );
  } catch (err) {
    result = { kind: "uncertain" as const, reason: errorMessage(err) };
  }

  if (result.kind === "ok") {
    await admin
      .from("call_attempts")
      .update({ bolna_execution_id: result.executionId, status: "queued", status_rank: 1, status_detail: null })
      .eq("id", attempt.id)
      .eq("status_rank", 0);
    log.info("call.submitted", { attemptId: attempt.id, mode });
    return { ok: true, attemptId: attempt.id, status: "queued" };
  }
  if (result.kind === "rejected") {
    await admin
      .from("call_attempts")
      .update({ status: "failed", status_rank: 10, submit_error: result.message, status_detail: "Bolna rejected the call request", report_state: "not_applicable" })
      .eq("id", attempt.id)
      .eq("status_rank", 0);
    log.warn("call.rejected", { attemptId: attempt.id, httpStatus: result.httpStatus });
    return { ok: false, attemptId: attempt.id, error: `Bolna rejected the call: ${result.message}` };
  }
  await admin
    .from("call_attempts")
    .update({ status: "submit_uncertain", submit_error: result.reason, status_detail: "Confirming with Bolna whether the call was placed…" })
    .eq("id", attempt.id)
    .eq("status_rank", 0);
  log.warn("call.uncertain", { attemptId: attempt.id });
  return { ok: true, attemptId: attempt.id, status: "submit_uncertain" };
}
