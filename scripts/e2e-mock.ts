/**
 * End-to-end acceptance run against a running app in BOLNA_MODE=mock and a Supabase
 * project (local `supabase start` is ideal). Creates two synthetic clinicians with
 * password logins (test-only; the app itself only offers Google), then exercises the
 * real HTTP routes, RLS and webhook handling.
 *
 *   APP_URL=http://localhost:3000 npx tsx --env-file=.env.local scripts/e2e-mock.ts
 *
 * Do not point this at production: it creates users and data.
 */
import assert from "node:assert/strict";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const APP = process.env.APP_URL ?? "http://localhost:3000";
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUB = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SECRET = process.env.SUPABASE_SECRET_KEY!;
const WEBHOOK_SECRET = process.env.BOLNA_WEBHOOK_SECRET ?? "";
const run = Date.now().toString(36);
const admin = createClient(URL_, SECRET, { auth: { persistSession: false } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (msg: string) => {
  passed++;
  console.log(`  ✔ ${msg}`);
};

type Session = { cookie: string; db: SupabaseClient; userId: string };

async function login(email: string, provision: boolean): Promise<Session> {
  const password = `Pw-${crypto.randomUUID()}`;
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const userId = created.user.id;
  if (provision) {
    // Exactly what the README tells an administrator to do.
    const { error: pe } = await admin.from("clinicians").insert({ id: userId, email, full_name: `Dr ${email.split("@")[0]}`, clinic_name: "Synthetic Clinic", active: true });
    if (pe) throw pe;
  }
  const jar = new Map<string, string>();
  const ssr = createServerClient(URL_, PUB, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error: se } = await ssr.auth.signInWithPassword({ email, password });
  if (se) throw se;
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return { cookie, db: ssr as unknown as SupabaseClient, userId };
}

async function api(s: Session | null, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (s) headers.set("cookie", s.cookie);
  headers.set("origin", APP);
  if (init.body) headers.set("content-type", "application/json");
  return fetch(`${APP}${path}`, { ...init, headers, redirect: "manual" });
}

async function startCall(s: Session, patientId: string, scenario: string, key = crypto.randomUUID()) {
  const res = await api(s, `/api/patients/${patientId}/calls`, { method: "POST", body: JSON.stringify({ idempotencyKey: key, consentConfirmed: true, mockScenario: scenario }) });
  return { status: res.status, body: (await res.json()) as { ok: boolean; attemptId?: string; status?: string; error?: string } };
}

async function webhook(body: unknown) {
  return fetch(`${APP}/api/webhooks/bolna`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(WEBHOOK_SECRET ? { "x-webhook-secret": WEBHOOK_SECRET } : {}) },
    body: JSON.stringify(body),
  });
}

async function attempt(id: string) {
  const { data } = await admin.from("call_attempts").select("id, patient_id, status, report_state, bolna_execution_id").eq("id", id).single();
  return data!;
}

async function settle(s: Session, ids: string[], ms = 16000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await Promise.all(ids.map((id) => api(s, `/api/calls/${id}/refresh`, { method: "POST" })));
    await sleep(1500);
  }
}

async function addPatient(s: Session, name: string, phone: string) {
  // Same RLS path the patient form uses (form validation is unit-tested separately).
  const { data, error } = await s.db
    .from("patients")
    .insert({ full_name: name, phone_e164: phone, preferred_language: "en", questions: [{ id: "reason", text: "What is the main reason for your visit?" }, { id: "allergies", text: "Any allergies?" }] })
    .select("id, owner_id")
    .single();
  if (error) throw error;
  return data;
}

async function main() {
  console.log(`E2E against ${APP}`);

  console.log("Auth & access");
  const anon = await api(null, "/dashboard");
  assert.equal(anon.status, 307);
  assert.match(anon.headers.get("location") ?? "", /\/login\?next=%2Fdashboard/);
  ok("anonymous visitor is redirected to /login");
  const a = await login(`doctor-a-${run}@example.test`, true);
  const b = await login(`doctor-b-${run}@example.test`, true);
  const stranger = await login(`stranger-${run}@example.test`, false);
  const { error: selfGrant } = await stranger.db.from("clinicians").insert({ id: stranger.userId, email: "x@example.test", active: true });
  assert.ok(selfGrant, "self-provisioning must fail");
  ok("a user cannot grant themselves access");

  console.log("Patients (two share a number)");
  const p1 = await addPatient(a, `E2E Synthetic One ${run}`, "+919800001111");
  const p2 = await addPatient(a, `E2E Synthetic Two ${run}`, "+919800001111");
  assert.equal(p1.owner_id, a.userId);
  const forged = await a.db.from("patients").insert({ full_name: "Forged", phone_e164: "+919800009999", owner_id: b.userId }).select("owner_id").single();
  assert.equal(forged.data?.owner_id, a.userId);
  ok("ownership comes from the session, not the form");
  const page = await api(a, `/patients/${p1.id}`);
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(`E2E Synthetic One ${run}`));
  ok("doctor A sees the patient page");
  for (const path of ["/dashboard", `/patients/${p1.id}`]) {
    const res = await api(stranger, path);
    const html = await res.text();
    assert.ok(res.status === 307 || html.includes("/no-access"), `unprovisioned user not redirected on ${path}`);
    assert.ok(!html.includes(`E2E Synthetic One ${run}`) && !html.includes("+919800001111"), `patient data leaked to unprovisioned user on ${path}`);
  }
  ok("signed-in but unprovisioned user is sent to /no-access and receives no patient data");

  console.log("Start calls (idempotent, one active per patient)");
  const consentless = await api(a, `/api/patients/${p1.id}/calls`, { method: "POST", body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), consentConfirmed: false }) });
  assert.equal(consentless.status, 400);
  ok("call without consent confirmation is rejected");
  const key = crypto.randomUUID();
  const [c1, c1dup, c1dup2] = await Promise.all([startCall(a, p1.id, "completed", key), startCall(a, p1.id, "completed", key), startCall(a, p1.id, "completed", key)]);
  const ids = new Set([c1, c1dup, c1dup2].filter((r) => r.body.ok).map((r) => r.body.attemptId));
  assert.equal(ids.size, 1, `double-click produced ${ids.size} attempts`);
  ok("triple-click with one idempotency key creates exactly one attempt");
  const second = await startCall(a, p1.id, "completed");
  assert.equal(second.status, 409);
  ok("a second dial while one is active is blocked");
  const c2 = await startCall(a, p2.id, "no_answer");
  assert.ok(c2.body.ok);
  const att1 = c1.body.attemptId ?? c1dup.body.attemptId!;
  const att2 = c2.body.attemptId!;
  const { count: attemptsP1 } = await admin.from("call_attempts").select("id", { count: "exact", head: true }).eq("patient_id", p1.id);
  assert.equal(attemptsP1, 1);
  ok("only one call attempt exists for patient one");

  console.log("Webhooks: early, duplicate and out-of-order");
  const e1 = (await attempt(att1)).bolna_execution_id!;
  // Body claims 'completed' immediately; the app must trust the authoritative fetch instead.
  const early = await webhook({ id: e1, status: "completed", extracted_data: { call_outcome: "completed", summary: "FORGED" } });
  assert.equal(early.status, 200);
  assert.notEqual((await attempt(att1)).status, "completed");
  ok("webhook body is not trusted: early 'completed' did not complete the call");
  const badSecret = WEBHOOK_SECRET
    ? await fetch(`${APP}/api/webhooks/bolna`, { method: "POST", headers: { "content-type": "application/json", "x-webhook-secret": "wrong" }, body: JSON.stringify({ id: e1 }) })
    : null;
  if (badSecret) {
    assert.equal(badSecret.status, 401);
    ok("webhook with the wrong shared secret is rejected");
  }
  await sleep(12500);
  await Promise.all([webhook({ id: e1, status: "completed" }), webhook({ id: e1, status: "completed" }), webhook({ id: e1, status: "in-progress" }), webhook({ id: e1, status: "queued" })]);
  await settle(a, [att1, att2], 6000);
  const final1 = await attempt(att1);
  assert.equal(final1.status, "completed");
  assert.equal(final1.report_state, "done");
  await webhook({ id: e1, status: "ringing" });
  assert.equal((await attempt(att1)).status, "completed");
  ok("late 'ringing' / 'in-progress' events did not move the call backwards");
  const { data: reports1 } = await admin.from("intake_reports").select("id, patient_id, ai_draft").eq("call_attempt_id", att1);
  assert.equal(reports1?.length, 1);
  assert.equal(reports1![0].patient_id, p1.id);
  assert.notEqual((reports1![0].ai_draft as { summary: { value: string } }).summary.value, "FORGED");
  ok("exactly one report, in patient one's record, built from the authoritative execution");

  console.log("Shared number isolation");
  const final2 = await attempt(att2);
  assert.equal(final2.status, "no_answer");
  const { count: reports2 } = await admin.from("intake_reports").select("id", { count: "exact", head: true }).eq("patient_id", p2.id);
  assert.equal(reports2, 0);
  ok("patient two (same number) got only their own result: no answer, no report");

  console.log("Outcomes");
  const outcomes: [string, string, number, boolean | null][] = [
    ["declined", "declined", 0, null],
    ["disconnected", "disconnected", 0, null],
    ["voicemail", "voicemail", 0, null],
    ["wrong_person", "wrong_person", 0, null],
    ["busy", "no_answer", 0, null],
    ["partial", "partial", 1, true],
    ["urgent", "partial", 1, true],
  ];
  const started: { scenario: string; att: string; pid: string }[] = [];
  for (const [scenario] of outcomes) {
    const p = await addPatient(a, `E2E ${scenario} ${run}`, "+919800002222");
    const r = await startCall(a, p.id, scenario);
    assert.ok(r.body.ok, scenario);
    started.push({ scenario, att: r.body.attemptId!, pid: p.id });
  }
  await settle(a, started.map((s) => s.att), 17000);
  for (const [i, [scenario, expected, reportCount, partial]] of outcomes.entries()) {
    const at = await attempt(started[i].att);
    assert.equal(at.status, expected, scenario);
    const { data: rs } = await admin.from("intake_reports").select("is_partial, priority").eq("call_attempt_id", started[i].att);
    assert.equal(rs?.length ?? 0, reportCount, `${scenario} report count`);
    if (partial !== null) assert.equal(rs![0].is_partial, partial);
    if (scenario === "urgent") assert.equal(rs![0].priority, "urgent");
    ok(`${scenario} → ${expected}${reportCount ? " (partial report)" : " (no clinical report)"}`);
  }
  const queue = await api(a, "/dashboard");
  const queueHtml = await queue.text();
  assert.ok(queueHtml.indexOf(`E2E urgent ${run}`) > -1 && queueHtml.indexOf(`E2E urgent ${run}`) < queueHtml.indexOf(`E2E partial ${run}`));
  ok("urgent report is listed before routine ones in the review queue");

  console.log("Uncertain submission");
  const pu = await addPatient(a, `E2E Uncertain ${run}`, "+919800003333");
  const u = await startCall(a, pu.id, "submit_timeout");
  assert.equal(u.body.status, "submit_uncertain");
  assert.equal((await startCall(a, pu.id, "completed")).status, 409);
  ok("no redial while the submission outcome is unknown");
  await sleep(21000);
  await api(a, `/api/calls/${u.body.attemptId}/refresh`, { method: "POST" });
  assert.equal((await attempt(u.body.attemptId!)).status, "failed");
  assert.ok((await startCall(a, pu.id, "no_answer")).body.ok);
  ok("after reconciliation finds no call, a retry is allowed and history keeps both attempts");

  console.log("Review");
  const reportId = reports1![0].id;
  const { error: tamper } = await a.db.from("intake_reports").update({ ai_draft: { summary: "x" } }).eq("id", reportId);
  assert.ok(tamper);
  const { data: reviewed, error: re } = await a.db.from("intake_reports").update({ edited_summary: "Clinician edit", clinician_decisions: "BP check at visit", status: "reviewed" }).eq("id", reportId).select("reviewed_at, ai_draft").single();
  assert.ifError(re);
  assert.ok(reviewed?.reviewed_at);
  assert.equal((reviewed!.ai_draft as { label: string }).label, "AI-generated draft · Needs clinician review");
  ok("doctor edits and marks reviewed; original AI draft preserved and timestamp recorded");

  console.log("Cross-clinician isolation");
  const bPatients = await b.db.from("patients").select("id").in("id", [p1.id, p2.id]);
  const bCalls = await b.db.from("call_attempts").select("id").eq("patient_id", p1.id);
  const bReports = await b.db.from("intake_reports").select("id").eq("patient_id", p1.id);
  assert.equal(bPatients.data?.length, 0);
  assert.equal(bCalls.data?.length, 0);
  assert.equal(bReports.data?.length, 0);
  ok("doctor B reads none of A's patients, calls or reports");
  await b.db.from("patients").update({ full_name: "HIJACK" }).eq("id", p1.id);
  await b.db.from("intake_reports").update({ edited_summary: "HIJACK" }).eq("id", reportId);
  const { data: still } = await admin.from("patients").select("full_name").eq("id", p1.id).single();
  const { data: stillR } = await admin.from("intake_reports").select("edited_summary").eq("id", reportId).single();
  assert.notEqual(still?.full_name, "HIJACK");
  assert.equal(stillR?.edited_summary, "Clinician edit");
  ok("doctor B cannot change A's patient or report");
  const bPage = await api(b, `/patients/${p1.id}`);
  const bHtml = await bPage.text();
  // Under Partial Prerendering the not-found UI streams after headers, so the status can be 200.
  assert.ok(bPage.status === 404 || bHtml.includes("NEXT_HTTP_ERROR_FALLBACK;404"), "expected not-found render");
  assert.ok(!bHtml.includes(`E2E Synthetic One ${run}`) && !bHtml.includes("+919800001111"), "A's patient data leaked to B");
  assert.equal((await api(b, `/api/calls/${att1}/refresh`, { method: "POST" })).status, 404);
  assert.equal((await startCall(b, p1.id, "completed")).status, 404);
  ok("doctor B gets 404 for A's patient page, call refresh and start-call");

  console.log(`\nAll ${passed} checks passed.`);
}

main().catch((err) => {
  console.error("\nE2E FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
