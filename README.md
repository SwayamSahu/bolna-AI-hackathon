# Clinic Intake

Pre-appointment intake calls for doctors. A clinician adds a patient, chooses intake
questions and starts a call. The clinic's existing **Bolna** voice agent phones the patient,
and a structured **"AI-generated draft · Needs clinician review"** report appears in the
patient's record for the doctor to edit and sign off.

Stack: Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind CSS 4 · Supabase Auth
(Google) + Postgres with RLS · Bolna REST API + webhooks · Vercel.

> MVP scope: clinician intake only. No patient accounts, scheduling, billing or EHR integration.
> The app never orders tests, prescribes, or sends treatment suggestions to patients.

---

## Contents

1. [How it works](#how-it-works)
2. [Local setup (mock calls)](#local-setup-mock-calls)
3. [Supabase and Google sign-in](#supabase-and-google-sign-in)
4. [Provision the first clinician](#provision-the-first-clinician)
5. [Connect the real Bolna agent](#connect-the-real-bolna-agent)
6. [Browser test widget](#browser-test-widget)
7. [Deploy to Vercel](#deploy-to-vercel)
8. [Verification](#verification)
9. [Security and privacy model](#security-and-privacy-model)
10. [Project layout](#project-layout)

---

## How it works

```
Doctor ──Google──▶ Supabase Auth ──▶ active clinicians row? ──no──▶ /no-access
                                        │yes
Add patient + questions ──▶ patients (RLS, owner from session)
Start intake call (consent confirmed) ──▶ call_attempts row 'requested' + questions snapshot
                                        └─▶ POST api.bolna.ai/call  (E.164 + minimal user_data)
                                              ok ──▶ store execution_id, 'queued'
                                              4xx ─▶ 'failed' (safe to retry)
                                              timeout/5xx ─▶ 'submit_uncertain' (blocks redial until reconciled)
Bolna ──webhook──▶ /api/webhooks/bolna ──▶ GET /executions/{id} (authoritative) ──▶ apply_call_status (monotonic)
Dashboard poller ──▶ /api/calls/{id}/refresh ──▶ same reconcile path (fallback for missed webhooks)
completed / partial ──▶ claim_report_job (lease) ──▶ one intake_reports row per attempt
Doctor reviews ──▶ edited summary, flags, protocol items, decisions ──▶ 'reviewed' + server timestamp
```

## Local setup (mock calls)

Requirements: Node 20+ (tested on Node 24), a Supabase project (hosted, or local via the
Supabase CLI + Docker).

```bash
npm install
cp .env.example .env.local        # fill in Supabase URL + keys; keep BOLNA_MODE=mock
npx supabase link --project-ref <ref>   # hosted project, or: npx supabase start (local)
npx supabase db push                     # applies supabase/migrations
npm run dev                              # http://localhost:3000
```

In mock mode, no phone calls are placed. The start-call dialog offers synthetic scenarios
(completed, emergency, Hindi, partial, no answer, busy, declined, wrong person, voicemail,
disconnected, Bolna failure, uncertain submission). A mock execution moves through
queued → ringing → in progress → finished in about 11 seconds. The fixtures are in
[src/lib/bolna/fixtures.ts](src/lib/bolna/fixtures.ts).

After provisioning yourself (below), load synthetic demo data:

```bash
psql "$DATABASE_URL" -f supabase/seed.sql   # seeds every active clinician without patients
```

## Supabase and Google sign-in

### 1. Google Cloud OAuth client
1. In Google Cloud Console, open **APIs & Services → OAuth consent screen**. Configure it as
   *External* (or *Internal* for a Workspace clinic) and add the `openid`, `email` and
   `profile` scopes.
2. Go to **Credentials → Create credentials → OAuth client ID → Web application**.
3. **Authorized JavaScript origins:** your app origins (`http://localhost:3000`,
   `https://<prod-domain>`).
4. **Authorized redirect URIs:** the callback URL that Supabase shows on its Google provider
   page: `https://<project-ref>.supabase.co/auth/v1/callback` (for local CLI:
   `http://127.0.0.1:54321/auth/v1/callback`). This is Supabase's URL, not the app's.

### 2. Supabase dashboard
1. **Authentication → Sign In / Providers → Google:** enable it and paste the client ID and
   secret.
2. **Authentication → URL Configuration:**
   - **Site URL:** the production Vercel domain, e.g. `https://clinic-intake.vercel.app`.
   - **Redirect URLs:** add
     - `http://localhost:3000/auth/callback`
     - `https://<prod-domain>/auth/callback`
     - approved previews only, e.g. `https://clinic-intake-git-*-<team>.vercel.app/auth/callback`
3. **Project Settings → API Keys:** copy the publishable key to
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and the secret key to `SUPABASE_SECRET_KEY`
   (server only).

The app uses `@supabase/ssr` cookie sessions with the PKCE flow: `signInWithOAuth` →
Google → Supabase → `/auth/callback?code=…` → `exchangeCodeForSession`. The post-login path
must be relative (`safeNextPath`), and the redirect origin must be a trusted app origin
(`NEXT_PUBLIC_SITE_URL`, localhost in development, the Vercel deployment URL, or
`ADDITIONAL_TRUSTED_ORIGINS`). Every private page, server action and API route verifies the
JWT on the server with `getClaims()` and then requires an **active** row in `clinicians`.

## Provision the first clinician

Google sign-in only proves identity. Access comes from a server-managed `clinicians` row that
users cannot create or activate (RLS plus column grants; see the migration). To provision:

1. Have the doctor open the app and click **Continue with Google** once. They'll land on
   "Your account isn't activated yet", and their `auth.users` row now exists.
2. In the Supabase SQL editor (runs as the database owner), run:

```sql
insert into public.clinicians (id, email, full_name, clinic_name, active)
select id, email, 'Dr. Priya Rao', 'Rao Family Clinic', true
from auth.users
where email = 'doctor@example.com'
on conflict (id) do update set active = true;
```

To revoke access, run `update public.clinicians set active = false where email = '…';`. It
takes effect immediately in RLS, even for existing sessions.

## Connect the real Bolna agent

Do this only after migrations are applied and the mock flow works.

1. **Agent prompt:** paste [bolna/agent-prompt.md](bolna/agent-prompt.md) into agent
   `55104447-5665-4a7d-9581-d341f90aaf11` (ask the clinic owner first: it's a live agent).
2. **Extraction:** paste [bolna/extraction-prompt.md](bolna/extraction-prompt.md) into the
   agent's extraction settings. The formal shape is in
   [bolna/extraction-schema.json](bolna/extraction-schema.json).
3. **Webhook:** set the URL to `https://<prod-domain>/api/webhooks/bolna` for all statuses, and
   add the header `x-webhook-secret: <BOLNA_WEBHOOK_SECRET>`. Optionally allow-list Bolna's IPs
   with `BOLNA_WEBHOOK_IP_ALLOWLIST`.
4. **Env:** set `BOLNA_API_KEY` and `BOLNA_MODE=live` (production only).
5. In **Settings**, set the clinic name, your name, the recording notice (only if the agent
   records) and the clinic-approved emergency guidance.
6. Place one test call to a consenting staff phone, then check the call history and report.

The per-call variable mapping, endpoints, webhook handling and status table are in
[bolna/VARIABLES.md](bolna/VARIABLES.md). They were checked against Bolna's public API reference
on 2026-12-19. Re-check them, ideally through the Bolna MCP server
(`https://mcp.bolna.ai/api/mcp`, with its credential stored in your coding client's secret
settings).

## Browser test widget

`/test-agent` (signed in) loads Bolna's web widget (`bolna-ai/web-call@v3.1.0`) through
`next/script` with `strategy="afterInteractive"`, only on that page. It needs:

- `NEXT_PUBLIC_BOLNA_AGENT_ID`: the agent to talk to.
- `NEXT_PUBLIC_BOLNA_WIDGET_KEY`: a Bolna **public widget key** starting with `pk_`. It's
  safe in page HTML and can only start web calls. Never use `BOLNA_API_KEY` here.
- In Bolna, add every domain that serves the page to the key's **allowed domains**:
  `localhost:3000`, the production domain, and any preview domain you test from.

The widget is independent of outbound calling. Without a key the page shows a setup message,
and phone calls keep working. Widget conversations are never linked to patients, and the page
asks testers to use synthetic details.

## Deploy to Vercel

1. Import the repository in Vercel (framework preset: Next.js).
2. **Environment variables, scoped per environment:**

| Variable | Production | Preview | Development |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://<prod-domain>` | (leave unset; `VERCEL_URL` is trusted) | `http://localhost:3000` |
| `NEXT_PUBLIC_SUPABASE_URL` / `_PUBLISHABLE_KEY` | prod project | **separate synthetic-data project** | dev project |
| `SUPABASE_SECRET_KEY` | prod | preview project | dev |
| `BOLNA_MODE` | `live` | `mock` (forced anyway) | `mock` |
| `BOLNA_API_KEY` | ✓ | — | — |
| `BOLNA_AGENT_ID`, `NEXT_PUBLIC_BOLNA_AGENT_ID` | agent id | agent id | agent id |
| `NEXT_PUBLIC_BOLNA_WIDGET_KEY` | `pk_…` | optional | optional |
| `BOLNA_WEBHOOK_SECRET` | ✓ | — | — |

3. Apply migrations to the production database **before** setting `BOLNA_MODE=live`:
   `npx supabase db push --linked`.
4. Deploy, then set the Bolna webhook to the stable production URL (never a per-deployment
   URL).
5. Verify on the deployed URL: Google sign-in → no-access page → provision → dashboard → add a
   patient → mock call (temporarily `BOLNA_MODE=mock`) → report → review. Then do one live call
   to a consenting staff phone, and confirm a row appears in `webhook_events` with outcome
   `applied`.

Previews are forced to mock calls unless `ALLOW_LIVE_CALLS_IN_PREVIEW=true`.

## Verification

```bash
npm run lint          # ESLint (next/core-web-vitals + typescript)
npm run typecheck     # next typegen + tsc --noEmit
npm test              # unit tests: status mapping, report builder, redirects, phone, log redaction
npm run build         # production build
npm run db:test       # migrations + RLS suite on a throwaway Postgres in Docker
# full acceptance run against a running app (mock mode) + Supabase (local CLI recommended):
APP_URL=http://localhost:3000 npx tsx --env-file=.env.local scripts/e2e-mock.ts
```

`supabase/tests/rls_test.sql` checks, inside a rolled-back transaction:
- ownership is forced from the session;
- doctor B can't read or change A's patients, calls or reports (including nested ones);
- unprovisioned and deactivated users get nothing, and nobody can self-activate;
- call status and AI drafts are server-only, and the original draft is immutable;
- one active call per patient; one report per attempt; no cross-owner linkage;
- duplicate and out-of-order status events are ignored, and a shared-number sibling is untouched.

`scripts/e2e-mock.ts` drives the real HTTP routes. It covers sign-in gating, triple-click
idempotency, blocked second dials, untrusted early, duplicate and out-of-order webhooks, two
patients on one number, every outcome (no answer, busy, declined, wrong person, voicemail,
disconnected, partial, emergency), uncertain-submission reconciliation, review with
draft preservation, urgent-first queue ordering, and cross-clinician 404s.

## Security and privacy model

- **Identity vs access:** Google proves identity; the `clinicians.active` flag (admin-managed)
  grants access. RLS on every table calls `is_active_clinician()`.
- **Ownership:** an `enforce_owner` trigger sets `owner_id` from `auth.uid()`, so forms never
  carry an owner. Composite foreign keys `(id, owner_id)` stop calls or reports from being
  attached across clinicians.
- **Server-only writes:** call status, execution ids and AI drafts are written only with the
  secret key, in the webhook, reconcile and report paths. Column grants limit what users can
  update (review fields, clinic display settings).
- **Webhooks:** bodies are untrusted notifications. The authoritative state comes from Bolna's
  API, and there's an optional shared-secret header and IP allowlist.
- **Duplicates:** idempotency key per dialog, a partial unique index (one active attempt per
  patient), `submit_uncertain` reconciliation, monotonic status RPC, a report lease, and a
  unique `call_attempt_id` on reports.
- **Data minimisation:** Bolna receives the name, clinic, doctor, date, language, questions,
  notices and an opaque ref. Clinician notes never leave the dashboard. Transcripts aren't
  stored; reports keep short excerpts. Recording URLs aren't stored unless
  `RETAIN_RECORDINGS=true`.
- **Logs:** `src/lib/log.ts` logs only ids and states, redacts sensitive keys and masks
  phone-number-like strings. Webhook receipts store the execution id, the reported status and
  the outcome, never the payload.
- **Clinical safety:** the agent never diagnoses, prescribes or confirms appointments.
  Emergencies interrupt the intake with clinic-approved guidance and are flagged urgent. A
  keyword screen in the report builder catches red flags the agent missed, and quotes the agent
  supplies but the transcript doesn't contain are marked "not matched in transcript".

## Project layout

```
bolna/                     agent prompt, extraction prompt + JSON schema, API/variable contract
supabase/migrations/       schema, RLS, grants, server-only RPCs
supabase/seed.sql          synthetic demo data
supabase/tests/rls_test.sql RLS + integrity suite
scripts/db/                plain-Postgres harness for the RLS suite
scripts/e2e-mock.ts        end-to-end acceptance run
src/proxy.ts               session refresh + anonymous redirect (Next 16 "proxy")
src/lib/bolna/             live + mock clients, status mapping, extraction reader, fixtures
src/lib/calls/             start (idempotent submit) and sync (webhook/poll/report pipeline)
src/lib/report/            deterministic report builder
src/app/(auth)/            sign-in, no-access
src/app/(app)/             dashboard, patients, test-agent, settings
src/app/api/               webhook, call refresh, start-call JSON route
```
