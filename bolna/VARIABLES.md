# Bolna integration contract

Checked against Bolna's public API reference on 2026-12-19. Re-check before go-live:
the docs are at <https://www.bolna.ai/docs>. The Bolna MCP server (`https://mcp.bolna.ai/api/mcp`) can
inspect the live agent from a coding client.

## Outbound call: `POST https://api.bolna.ai/call`

`Authorization: Bearer $BOLNA_API_KEY` (server only). Body built in `src/lib/calls/start.ts`:

```json
{
  "agent_id": "55104447-5665-4a7d-9581-d341f90aaf11",
  "recipient_phone_number": "+919800000101",
  "from_phone_number": "(optional, BOLNA_FROM_NUMBER)",
  "user_data": { "...": "see table" }
}
```

Response `{ "message": "done", "status": "queued", "execution_id": "<uuid>" }`. The
`execution_id` is stored on the call attempt and is the only key used to match callbacks.

### `user_data` variables (`{name}` in the prompt)

| Variable | Source | Notes |
| --- | --- | --- |
| `patient_name` | patients.full_name | Used only to confirm identity |
| `clinic_name` | clinicians.clinic_name | Settings page |
| `doctor_name` | clinicians.full_name | Falls back to "your doctor" |
| `appointment_date` | patients.appointment_date | Formatted, e.g. "Monday, 21 December" |
| `preferred_language` | patients.preferred_language | "English" or "Hindi" |
| `intake_questions` | attempt questions snapshot | Numbered lines: `1. [onset] When did…` |
| `recording_notice` | clinicians.recording_notice | Empty means don't say anything |
| `emergency_guidance` | clinicians.emergency_guidance | Spoken verbatim in an emergency |
| `intake_ref` | call_attempts.id | Not used by the agent; reconciles uncertain submissions |
| `timezone` | constant `Asia/Kolkata` | Bolna uses it for `{current_date}` / `{current_time}` |

**Never sent:** private clinician notes, age, the visit reason typed by the doctor, previous
reports, other patients. Change this only in `src/lib/bolna/user-data.ts`.

## Reading results

* `GET https://api.bolna.ai/executions/{execution_id}`: the authoritative state. Used for every
  webhook and every dashboard refresh.
* `GET https://api.bolna.ai/v2/agent/{agent_id}/executions?from&to&page_number&page_size`
  (max range 7 days, page size ≤ 50): only to reconcile a submission whose response was lost.
  The app searches `context_details` for our `intake_ref` (Bolna does not document the exact
  shape for API calls, so the search is deep). It never matches by phone number, because
  family members can share a number.

## Webhook: `POST /api/webhooks/bolna`

Bolna sends the execution payload (same shape as Get Execution) on status changes. Bolna does
**not** document a signature, so:

1. Optional shared secret: configure header `x-webhook-secret` in Bolna (Add headers), and set
   `BOLNA_WEBHOOK_SECRET`. Requests without it get 401.
2. Optional source allowlist: `BOLNA_WEBHOOK_IP_ALLOWLIST=13.203.39.153,13.126.9.249,13.202.133.53`
   (Bolna's published webhook IPs; confirm the current list).
3. The body is only a notification. The app reads the `id`, fetches the execution from Bolna with
   the API key, and applies that.
4. Status application is monotonic (`apply_call_status`), so duplicate, late and out-of-order
   events are no-ops. Report generation is leased (`claim_report_job`) and unique per attempt.
5. On an internal error the route returns 503 so Bolna can redeliver. The dashboard poller also
   reconciles active calls.

## Status mapping (`src/lib/bolna/status.ts`)

| Bolna `status` | App state | Report |
| --- | --- | --- |
| scheduled, queued, rescheduled | Queued | — |
| initiated, ringing | Ringing | — |
| in-progress | In progress | — |
| call-disconnected | Finishing call (data not final yet) | — |
| no-answer | No answer | none |
| busy | No answer ("Line was busy") | none |
| canceled, stopped | Failed (cancelled) | none |
| failed, error | Failed | none |
| balance-low | Failed ("balance low") | none |
| completed + voicemail (`answered_by_voice_mail` / `voicemail_reached`) | Voicemail | none |
| completed + `call_outcome=wrong_person` or `identity_confirmed=false` | Wrong person | none |
| completed + `call_outcome=declined` or `consent_given=false` | Declined | none |
| completed + `call_outcome=completed` | Processing report → Ready for review → Reviewed | full |
| completed + clinical content but ended early / interrupted | Partial → Ready for review | partial |
| completed + no clinical content | Disconnected | none |
| completed, no extraction but conversation > 20 s | Partial (review carefully) | partial |

Local-only states: **Requested** (attempt row created, before Bolna answers) and **Confirming
with Bolna** (`submit_uncertain`: timeout, network error or 5xx on submit). Both block a new dial
for that patient until they're reconciled.
