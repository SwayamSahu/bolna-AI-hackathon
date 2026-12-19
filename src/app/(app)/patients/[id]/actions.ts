"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireClinician } from "@/lib/auth";
import { processReport } from "@/lib/calls/sync";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const Uuid = z.uuid();

const ReviewSchema = z.object({
  reportId: Uuid,
  edited_summary: z.string().max(5000),
  clinician_decisions: z.string().max(5000),
  clinician_plan: z.string().max(5000),
  flag_reviews: z.record(
    z.string().max(80),
    z.object({ status: z.enum(["open", "acknowledged", "dismissed"]), note: z.string().max(1000).optional() }),
  ),
  protocol_reviews: z.record(
    z.string().max(200),
    z.object({ status: z.enum(["pending", "accepted", "edited", "dismissed"]), text: z.string().max(1000).optional() }),
  ),
  status: z.enum(["draft", "reviewed"]),
});

export type ReviewInput = z.infer<typeof ReviewSchema>;

/** Saves the clinician layer. The original AI draft is never touched (DB-enforced). */
export async function saveReportReview(input: ReviewInput): Promise<{ ok: boolean; error?: string; reviewedAt?: string | null }> {
  await requireClinician();
  const parsed = ReviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Some fields are invalid." };
  const { reportId, ...fields } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("intake_reports")
    .update(fields)
    .eq("id", reportId)
    .select("patient_id, reviewed_at")
    .maybeSingle();
  if (error || !data) return { ok: false, error: "Couldn't save the review. Please try again." };
  revalidatePath(`/patients/${data.patient_id}`);
  revalidatePath("/dashboard");
  return { ok: true, reviewedAt: data.reviewed_at };
}

/** Retries interrupted report generation without redialling the patient. */
export async function retryReport(attemptId: string): Promise<{ ok: boolean; error?: string }> {
  await requireClinician();
  if (!Uuid.safeParse(attemptId).success) return { ok: false, error: "Invalid request." };
  const supabase = await createClient();
  // RLS: only the owner can see the attempt.
  const { data: attempt } = await supabase.from("call_attempts").select("id, patient_id, report_state").eq("id", attemptId).maybeSingle();
  if (!attempt) return { ok: false, error: "Call not found." };
  const result = await processReport(createAdminClient(), attempt.id);
  revalidatePath(`/patients/${attempt.patient_id}`);
  if (result === "failed") return { ok: false, error: "Report generation failed again. Try later." };
  return { ok: true };
}

/**
 * For an unreconciled submission: the clinician confirms in Bolna's dashboard that no
 * call was placed, which unlocks a new attempt.
 */
export async function markAttemptNotPlaced(attemptId: string): Promise<{ ok: boolean; error?: string }> {
  await requireClinician();
  if (!Uuid.safeParse(attemptId).success) return { ok: false, error: "Invalid request." };
  const supabase = await createClient();
  const { data: attempt } = await supabase.from("call_attempts").select("id, patient_id, status").eq("id", attemptId).maybeSingle();
  if (!attempt) return { ok: false, error: "Call not found." };
  if (attempt.status !== "submit_uncertain") return { ok: false, error: "This call is no longer awaiting confirmation." };
  await createAdminClient()
    .from("call_attempts")
    .update({ status: "failed", status_rank: 10, status_detail: "Clinician confirmed no call was placed.", report_state: "not_applicable" })
    .eq("id", attempt.id)
    .eq("status", "submit_uncertain")
    .is("bolna_execution_id", null);
  revalidatePath(`/patients/${attempt.patient_id}`);
  return { ok: true };
}
