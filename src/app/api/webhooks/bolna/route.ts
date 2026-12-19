import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { processReport, syncExecution } from "@/lib/calls/sync";
import { serverEnv } from "@/lib/env";
import { errorMessage, log } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Bolna call-status webhook.
 *
 * Bolna does not document a signature scheme for webhooks, so the body is treated as an
 * untrusted NOTIFICATION: we take only the execution id from it, fetch the authoritative
 * execution from Bolna's authenticated API, and apply that. Optional hardening:
 *  - BOLNA_WEBHOOK_SECRET: required value of the `x-webhook-secret` header (add it under
 *    "Add headers" in the agent's webhook configuration).
 *  - BOLNA_WEBHOOK_IP_ALLOWLIST: comma-separated source IPs (Bolna publishes theirs).
 * Duplicate, delayed and out-of-order deliveries are harmless: status application is
 * monotonic in the database and report generation is leased + unique per attempt.
 */
const MAX_BODY_BYTES = 1_000_000;
const EXECUTION_ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mock_[a-z_]+_\d{13}_[a-z0-9]{6,})$/i;

function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sourceIp(req: NextRequest): string | null {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

export async function POST(req: NextRequest) {
  const { bolnaWebhookSecret } = serverEnv();
  if (bolnaWebhookSecret && !secretMatches(req.headers.get("x-webhook-secret"), bolnaWebhookSecret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const allowlist = (process.env.BOLNA_WEBHOOK_IP_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allowlist.length) {
    const ip = sourceIp(req);
    if (!ip || !allowlist.includes(ip)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const executionId = String(body.id ?? body.execution_id ?? "");
  const reportedStatus = typeof body.status === "string" ? body.status.slice(0, 40) : null;
  if (!EXECUTION_ID_RE.test(executionId)) return NextResponse.json({ error: "missing_execution_id" }, { status: 400 });

  const admin = createAdminClient();
  let attemptId: string | null = null;
  let outcome = "ignored_unknown_execution";
  try {
    attemptId = await syncExecution(admin, executionId);
    if (attemptId) outcome = "applied";
  } catch (err) {
    outcome = "error";
    log.error("webhook.sync_failed", { executionId, error: errorMessage(err) });
  }

  await admin.from("webhook_events").insert({ execution_id: executionId, reported_status: reportedStatus, outcome });
  log.info("webhook.received", { executionId, reportedStatus, outcome });

  if (outcome === "error") {
    // Ask Bolna to redeliver; the dashboard poller is a second safety net.
    return NextResponse.json({ ok: false }, { status: 503 });
  }

  if (attemptId) {
    const id = attemptId;
    // Report work happens after the response so Bolna's delivery isn't held open.
    after(async () => {
      try {
        const { data } = await admin.from("call_attempts").select("status, report_state").eq("id", id).single();
        if (data && ["completed", "partial"].includes(data.status) && data.report_state === "pending") {
          await processReport(admin, id);
        }
      } catch (err) {
        log.error("webhook.report_failed", { attemptId: id, error: errorMessage(err) });
      }
    });
  }
  return NextResponse.json({ ok: true });
}
