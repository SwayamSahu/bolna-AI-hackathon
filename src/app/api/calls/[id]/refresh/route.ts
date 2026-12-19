import { NextResponse } from "next/server";
import { clinicianOrNull } from "@/lib/auth";
import { refreshAttempt } from "@/lib/calls/sync";
import { sameOriginRequest } from "@/lib/csrf";
import { errorMessage, log } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Owner-only: reconciles one attempt with Bolna (authoritative fetch). Used by the
 * dashboard while a call is active, and as a fallback when a webhook is missed.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/calls/[id]/refresh">) {
  if (!sameOriginRequest(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const clinician = await clinicianOrNull();
  if (!clinician) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Ownership check through RLS before any privileged work.
  const supabase = await createClient();
  const select = "id, status, report_state, intake_reports(id)";
  const { data: before } = await supabase.from("call_attempts").select(select).eq("id", id).maybeSingle();
  if (!before) return NextResponse.json({ error: "not_found" }, { status: 404 });

  try {
    await refreshAttempt(createAdminClient(), id);
  } catch (err) {
    log.warn("call.refresh_failed", { attemptId: id, error: errorMessage(err) });
  }

  const { data: after } = await supabase.from("call_attempts").select(select).eq("id", id).maybeSingle();
  const sig = (r: typeof before | null) => (r ? `${r.status}|${r.report_state}|${JSON.stringify(r.intake_reports)}` : "");
  return NextResponse.json(
    { status: after?.status ?? before.status, changed: sig(before) !== sig(after) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
