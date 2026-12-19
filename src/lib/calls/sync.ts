import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bolnaForExecution, bolnaForNewCall, isMockExecutionId } from "@/lib/bolna";
import { mapExecution, TERMINAL_RANK } from "@/lib/bolna/status";
import type { BolnaExecution } from "@/lib/bolna/types";
import { findIntakeRef } from "@/lib/bolna/user-data";
import { serverEnv } from "@/lib/env";
import { errorMessage, log } from "@/lib/log";
import { sanitizeQuestions } from "@/lib/questions";
import { buildDraft, draftPriority, type Protocol } from "@/lib/report/build";

type Admin = SupabaseClient;

export type AttemptRow = {
  id: string;
  owner_id: string;
  patient_id: string;
  status: string;
  status_rank: number;
  status_detail: string | null;
  bolna_execution_id: string | null;
  phone_e164: string;
  questions_snapshot: unknown;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  report_state: string;
  report_locked_until: string | null;
  mock_scenario: string | null;
};

const ATTEMPT_COLUMNS =
  "id, owner_id, patient_id, status, status_rank, status_detail, bolna_execution_id, phone_e164, questions_snapshot, submitted_at, created_at, updated_at, report_state, report_locked_until, mock_scenario";

const UNCERTAIN_GRACE_MS_LIVE = 3 * 60_000;
const UNCERTAIN_GRACE_MS_MOCK = 20_000;

const toInt = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * Applies the authoritative Bolna execution to its attempt. Safe to call repeatedly and
 * concurrently: status changes are monotonic in the database (apply_call_status).
 * Returns the attempt id if one was matched.
 */
export async function applyExecution(admin: Admin, exec: BolnaExecution): Promise<string | null> {
  let { data: attempt } = await admin.from("call_attempts").select(ATTEMPT_COLUMNS).eq("bolna_execution_id", exec.id).maybeSingle<AttemptRow>();

  if (!attempt) {
    // Possibly an uncertain submission: link it only via our own intake_ref, and only
    // if that attempt has no execution yet. Never match by phone number.
    const ref = findIntakeRef(exec.context_details);
    if (!ref) return null;
    const { data: linked } = await admin
      .from("call_attempts")
      .update({ bolna_execution_id: exec.id, submit_error: null })
      .eq("id", ref)
      .is("bolna_execution_id", null)
      .in("status", ["requested", "submit_uncertain"])
      .select(ATTEMPT_COLUMNS)
      .maybeSingle<AttemptRow>();
    if (!linked) return null;
    log.info("bolna.attempt_linked_by_ref", { attemptId: linked.id });
    attempt = linked;
  }

  const mapped = mapExecution(exec);
  const { retainRecordings } = serverEnv();
  const { error } = await admin.rpc("apply_call_status", {
    p_attempt_id: attempt.id,
    p_status: mapped.status,
    p_rank: mapped.rank,
    p_bolna_status: String(exec.status),
    p_bolna_updated_at: exec.updated_at ?? null,
    // "" (not null) clears an earlier interim note such as "waiting for final data".
    p_detail: mapped.detail ?? (mapped.rank >= TERMINAL_RANK ? "" : null),
    p_started_at: mapped.rank >= 3 ? exec.created_at ?? null : null,
    p_ended_at: mapped.rank >= 10 ? exec.updated_at ?? new Date().toISOString() : null,
    p_duration_seconds: toInt(exec.conversation_duration ?? exec.telephony_data?.duration),
    p_termination_reason: exec.termination_reason ?? exec.telephony_data?.hangup_reason ?? null,
    p_answered_by_voicemail: exec.answered_by_voice_mail ?? null,
    p_recording_url: retainRecordings ? exec.telephony_data?.recording_url ?? null : null,
    p_report_state: mapped.reportState,
  });
  if (error) throw new Error(`apply_call_status failed: ${error.message}`);
  return attempt.id;
}

/** Fetches the execution from Bolna (never trusting a webhook body) and applies it. */
export async function syncExecution(admin: Admin, executionId: string): Promise<string | null> {
  const exec = await bolnaForExecution(executionId).getExecution(executionId);
  if (!exec) {
    log.warn("bolna.execution_not_found", { executionId });
    return null;
  }
  if (exec.id !== executionId) exec.id = executionId;
  return applyExecution(admin, exec);
}

/**
 * Resolves a submission whose outcome is unknown. Links it if Bolna has an execution
 * carrying our intake_ref; marks it failed (safe to retry) only once the grace window has
 * passed with no plausible matching call.
 */
export async function reconcileUncertain(admin: Admin, attempt: AttemptRow): Promise<void> {
  if (attempt.status !== "submit_uncertain" && attempt.status !== "requested") return;
  const submittedAt = new Date(attempt.submitted_at ?? attempt.created_at).getTime();
  const isMock = attempt.mock_scenario != null;
  const grace = isMock ? UNCERTAIN_GRACE_MS_MOCK : UNCERTAIN_GRACE_MS_LIVE;

  // A 'requested' attempt older than the grace window means the server died mid-submit.
  if (attempt.status === "requested" && Date.now() - submittedAt < grace) return;

  const client = isMock ? (await import("@/lib/bolna/mock")).mockBolna : bolnaForNewCall();
  let executions: BolnaExecution[] = [];
  try {
    executions = await client.listExecutions(new Date(submittedAt - 5 * 60_000), new Date(Date.now() + 60_000));
  } catch (err) {
    log.warn("bolna.reconcile_list_failed", { attemptId: attempt.id, error: errorMessage(err) });
    return; // stay uncertain; try again later
  }

  const match = executions.find((e) => findIntakeRef(e.context_details) === attempt.id);
  if (match) {
    await applyExecution(admin, match);
    return;
  }
  if (Date.now() - submittedAt < grace) return;

  // Same number, same window, not linked anywhere: we cannot prove no call was placed.
  const lookalike = executions.find((e) => {
    const to = e.telephony_data?.to_number?.replace(/\s/g, "");
    const created = e.created_at ? new Date(e.created_at).getTime() : 0;
    return to === attempt.phone_e164 && created >= submittedAt - 60_000;
  });
  if (lookalike) {
    const { data: taken } = await admin.from("call_attempts").select("id").eq("bolna_execution_id", lookalike.id).maybeSingle();
    if (!taken) {
      await admin
        .from("call_attempts")
        .update({
          status: "submit_uncertain",
          status_detail: "A call to this number may have been placed. Check the Bolna dashboard before retrying.",
        })
        .eq("id", attempt.id)
        .is("bolna_execution_id", null);
      return;
    }
  }

  await admin
    .from("call_attempts")
    .update({ status: "failed", status_rank: 10, status_detail: "Verified that no call was placed. Safe to retry.", report_state: "not_applicable" })
    .eq("id", attempt.id)
    .is("bolna_execution_id", null)
    .in("status", ["requested", "submit_uncertain"]);
}

/**
 * Builds the single clinician-only report for an attempt. Uses a lease so concurrent
 * triggers do the work once; a crashed run is retried after the lease expires.
 */
export async function processReport(admin: Admin, attemptId: string): Promise<"done" | "skipped" | "failed"> {
  const { data: claimed, error: claimError } = await admin.rpc("claim_report_job", { p_attempt_id: attemptId, p_lease_seconds: 120 });
  if (claimError) throw new Error(`claim_report_job failed: ${claimError.message}`);
  if (!claimed) return "skipped";

  try {
    const { data: attempt, error } = await admin
      .from("call_attempts")
      .select("id, owner_id, patient_id, status, status_detail, bolna_execution_id, questions_snapshot, duration_seconds, termination_reason")
      .eq("id", attemptId)
      .single();
    if (error || !attempt?.bolna_execution_id) throw new Error("attempt missing execution id");

    const exec = await bolnaForExecution(attempt.bolna_execution_id).getExecution(attempt.bolna_execution_id);
    if (!exec) throw new Error("execution not found at Bolna");

    const { data: protocols } = await admin
      .from("clinical_protocols")
      .select("id, name, kind, trigger_keywords, suggestion")
      .eq("owner_id", attempt.owner_id)
      .eq("active", true);

    const draft = buildDraft({
      extractedData: exec.extracted_data,
      transcript: exec.transcript,
      questions: sanitizeQuestions(attempt.questions_snapshot),
      partial: attempt.status === "partial",
      partialReason: attempt.status === "partial" ? attempt.status_detail : null,
      protocols: (protocols ?? []) as Protocol[],
      durationSeconds: attempt.duration_seconds,
      terminationReason: attempt.termination_reason,
    });

    const { error: insertError } = await admin.from("intake_reports").upsert(
      {
        owner_id: attempt.owner_id,
        patient_id: attempt.patient_id,
        call_attempt_id: attempt.id,
        ai_draft: draft,
        is_partial: draft.partial,
        priority: draftPriority(draft),
        edited_summary: draft.summary.value,
      },
      { onConflict: "call_attempt_id", ignoreDuplicates: true },
    );
    if (insertError) throw new Error(`report insert failed: ${insertError.message}`);

    await admin.from("call_attempts").update({ report_state: "done", report_locked_until: null, report_error: null }).eq("id", attemptId);
    log.info("report.generated", { attemptId, partial: draft.partial, priority: draftPriority(draft) });
    return "done";
  } catch (err) {
    const message = errorMessage(err);
    await admin
      .from("call_attempts")
      .update({ report_state: "failed", report_locked_until: null, report_error: message })
      .eq("id", attemptId);
    log.error("report.failed", { attemptId, error: message });
    return "failed";
  }
}

/** One idempotent "bring this attempt up to date" step, used by webhooks and polling. */
export async function refreshAttempt(admin: Admin, attemptId: string): Promise<void> {
  const { data: attempt } = await admin.from("call_attempts").select(ATTEMPT_COLUMNS).eq("id", attemptId).maybeSingle<AttemptRow>();
  if (!attempt) return;

  if (!attempt.bolna_execution_id) {
    await reconcileUncertain(admin, attempt);
  } else if (attempt.status_rank < 10) {
    await syncExecution(admin, attempt.bolna_execution_id);
  }

  const { data: after } = await admin.from("call_attempts").select("status, report_state, report_locked_until").eq("id", attemptId).single();
  const stale = after?.report_state === "processing" && after.report_locked_until && new Date(after.report_locked_until).getTime() < Date.now();
  if (after && ["completed", "partial"].includes(after.status) && (after.report_state === "pending" || stale)) {
    await processReport(admin, attemptId);
  }
}

export { isMockExecutionId };
