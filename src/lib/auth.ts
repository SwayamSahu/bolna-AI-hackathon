import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type Clinician = {
  id: string;
  email: string;
  full_name: string | null;
  clinic_name: string;
  recording_notice: string;
  emergency_guidance: string;
  active: boolean;
};

type ClinicianResult =
  | { kind: "anonymous" }
  | { kind: "not_provisioned"; email: string | null }
  | { kind: "ok"; clinician: Clinician };

/** Verifies the session server-side and loads the server-managed clinician record. */
export const getClinician = cache(async (): Promise<ClinicianResult> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (error || !sub) return { kind: "anonymous" };

  const { data: row } = await supabase
    .from("clinicians")
    .select("id, email, full_name, clinic_name, recording_notice, emergency_guidance, active")
    .eq("id", sub)
    .maybeSingle();

  if (!row || !row.active) {
    return { kind: "not_provisioned", email: (data.claims.email as string | undefined) ?? null };
  }
  return { kind: "ok", clinician: row as Clinician };
});

/** For pages and server actions: redirects when the user may not use the dashboard. */
export async function requireClinician(): Promise<Clinician> {
  const result = await getClinician();
  if (result.kind === "anonymous") redirect("/login");
  if (result.kind === "not_provisioned") redirect("/no-access");
  return result.clinician;
}

/** For route handlers: returns null instead of redirecting. */
export async function clinicianOrNull(): Promise<Clinician | null> {
  const result = await getClinician();
  return result.kind === "ok" ? result.clinician : null;
}
