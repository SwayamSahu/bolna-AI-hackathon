-- RLS and integrity verification. Runs inside a transaction and rolls back.
-- Usage (local Supabase):  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
-- Any failed expectation raises an exception and aborts with a non-zero exit code.

begin;

-- Two clinicians and one signed-in user who was never provisioned.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'doctor.a@example.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'doctor.b@example.test'),
  ('00000000-0000-0000-0000-0000000000c3', 'stranger@example.test');
insert into public.clinicians (id, email, full_name, active) values
  ('00000000-0000-0000-0000-0000000000a1', 'doctor.a@example.test', 'Dr A', true),
  ('00000000-0000-0000-0000-0000000000b2', 'doctor.b@example.test', 'Dr B', true);

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
end;
$$;

create or replace function pg_temp.as_server() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

create or replace function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'RLS TEST FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end;
$$;

-- ---- Doctor A creates data -------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

-- Forged owner_id is overwritten by the session user.
insert into public.patients (id, owner_id, full_name, phone_e164)
values ('11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b2', 'Synthetic Patient One', '+919800000001');
select pg_temp.expect(
  (select owner_id from public.patients where id = '11111111-0000-0000-0000-000000000001') = '00000000-0000-0000-0000-0000000000a1',
  'owner_id comes from the session, not the form');

-- A second patient sharing the same phone number.
insert into public.patients (id, full_name, phone_e164)
values ('11111111-0000-0000-0000-000000000002', 'Synthetic Patient Two', '+919800000001');

insert into public.call_attempts (id, patient_id, idempotency_key, phone_e164, questions_snapshot, consent_confirmed_at)
values ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', gen_random_uuid(), '+919800000001', '[]', now()),
       ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002', gen_random_uuid(), '+919800000001', '[]', now());

-- Second active attempt for the same patient is blocked (double click / race).
do $$
begin
  insert into public.call_attempts (patient_id, idempotency_key, phone_e164, questions_snapshot, consent_confirmed_at)
  values ('11111111-0000-0000-0000-000000000001', gen_random_uuid(), '+919800000001', '[]', now());
  raise exception 'RLS TEST FAILED: second active attempt was allowed';
exception when unique_violation then
  raise notice 'ok - only one active call attempt per patient';
end $$;

-- Users cannot forge call status.
do $$
begin
  update public.call_attempts set status = 'completed' where id = '22222222-0000-0000-0000-000000000001';
  raise exception 'RLS TEST FAILED: user updated call status';
exception when insufficient_privilege then
  raise notice 'ok - call status is server-only';
end $$;

-- Users cannot insert AI drafts.
do $$
begin
  insert into public.intake_reports (owner_id, patient_id, call_attempt_id, ai_draft)
  values ('00000000-0000-0000-0000-0000000000a1', '11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', '{}');
  raise exception 'RLS TEST FAILED: user inserted a report';
exception when insufficient_privilege then
  raise notice 'ok - report drafts are server-only';
end $$;

-- Users cannot grant themselves access.
do $$
begin
  update public.clinicians set active = true where id = '00000000-0000-0000-0000-0000000000a1';
  raise exception 'RLS TEST FAILED: clinician changed own active flag';
exception when insufficient_privilege then
  raise notice 'ok - active flag is not self-editable';
end $$;

select pg_temp.as_server();

-- ---- Server (service role) applies Bolna results ----------------------------
update public.call_attempts set bolna_execution_id = 'exec-one', status = 'queued', status_rank = 1
  where id = '22222222-0000-0000-0000-000000000001';
update public.call_attempts set bolna_execution_id = 'exec-two', status = 'queued', status_rank = 1
  where id = '22222222-0000-0000-0000-000000000002';

-- Out-of-order: 'completed' (rank 10) then a late 'in_progress' (rank 3).
select pg_temp.expect(public.apply_call_status('22222222-0000-0000-0000-000000000001', 'completed', 10, 'completed',
  now(), null, null, now(), 60, 'user_hung_up', false, null, 'pending'), 'terminal status applied');
select pg_temp.expect(not public.apply_call_status('22222222-0000-0000-0000-000000000001', 'in_progress', 3, 'in-progress',
  now() - interval '1 minute', null, null, null, null, null, null, null, null), 'late in-progress event ignored');
select pg_temp.expect(not public.apply_call_status('22222222-0000-0000-0000-000000000001', 'completed', 10, 'completed',
  now(), null, null, now(), 60, null, false, null, 'pending'), 'duplicate terminal event ignored');
select pg_temp.expect((select status from public.call_attempts where id = '22222222-0000-0000-0000-000000000001') = 'completed',
  'status stays completed');
select pg_temp.expect((select status from public.call_attempts where id = '22222222-0000-0000-0000-000000000002') = 'queued',
  'shared-number sibling attempt untouched');

-- Report lease: claimable once.
select pg_temp.expect(public.claim_report_job('22222222-0000-0000-0000-000000000001', 120), 'report job claimed');
select pg_temp.expect(not public.claim_report_job('22222222-0000-0000-0000-000000000001', 120), 'concurrent claim rejected');

insert into public.intake_reports (owner_id, patient_id, call_attempt_id, ai_draft)
values ('00000000-0000-0000-0000-0000000000a1', '11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', '{"summary":"draft"}');
insert into public.intake_reports (owner_id, patient_id, call_attempt_id, ai_draft)
values ('00000000-0000-0000-0000-0000000000a1', '11111111-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', '{"summary":"dup"}')
on conflict (call_attempt_id) do nothing;
select pg_temp.expect((select count(*) from public.intake_reports where call_attempt_id = '22222222-0000-0000-0000-000000000001') = 1,
  'at most one report per call attempt');

-- A report cannot be attached to another clinician's attempt (composite FK).
do $$
begin
  insert into public.intake_reports (owner_id, patient_id, call_attempt_id, ai_draft)
  values ('00000000-0000-0000-0000-0000000000b2', '11111111-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000002', '{}');
  raise exception 'RLS TEST FAILED: cross-owner report linkage allowed';
exception when foreign_key_violation then
  raise notice 'ok - cross-owner linkage rejected';
end $$;

-- ---- Doctor A reviews ---------------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
update public.intake_reports set edited_summary = 'Edited', status = 'reviewed'
  where call_attempt_id = '22222222-0000-0000-0000-000000000001';
select pg_temp.expect((select reviewed_at is not null and reviewed_by = '00000000-0000-0000-0000-0000000000a1'
  from public.intake_reports where call_attempt_id = '22222222-0000-0000-0000-000000000001'), 'review timestamp recorded');
do $$
begin
  update public.intake_reports set ai_draft = '{"summary":"tampered"}'
    where call_attempt_id = '22222222-0000-0000-0000-000000000001';
  raise exception 'RLS TEST FAILED: ai_draft was modified';
exception when insufficient_privilege then
  raise notice 'ok - original AI draft preserved';
end $$;
select pg_temp.as_server();

-- ---- Doctor B sees and changes nothing of A's --------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect((select count(*) from public.patients) = 0, 'doctor B cannot read A''s patients');
select pg_temp.expect((select count(*) from public.call_attempts) = 0, 'doctor B cannot read A''s calls');
select pg_temp.expect((select count(*) from public.intake_reports) = 0, 'doctor B cannot read A''s reports');
update public.patients set full_name = 'Hijacked' where id = '11111111-0000-0000-0000-000000000001';
update public.intake_reports set edited_summary = 'Hijacked';
do $$
begin
  insert into public.call_attempts (patient_id, idempotency_key, phone_e164, questions_snapshot, consent_confirmed_at)
  values ('11111111-0000-0000-0000-000000000002', gen_random_uuid(), '+919800000001', '[]', now());
  raise exception 'RLS TEST FAILED: doctor B dialled doctor A''s patient';
exception when foreign_key_violation or check_violation or insufficient_privilege then
  raise notice 'ok - doctor B cannot start a call for A''s patient';
end $$;
select pg_temp.as_server();
select pg_temp.expect((select full_name from public.patients where id = '11111111-0000-0000-0000-000000000001') = 'Synthetic Patient One',
  'doctor B update had no effect on patient');
select pg_temp.expect((select edited_summary from public.intake_reports where call_attempt_id = '22222222-0000-0000-0000-000000000001') = 'Edited',
  'doctor B update had no effect on report');

-- ---- Signed-in but unprovisioned user gets nothing --------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect(not public.is_active_clinician(), 'unprovisioned user is not an active clinician');
do $$
begin
  insert into public.patients (full_name, phone_e164) values ('X', '+919800000009');
  raise exception 'RLS TEST FAILED: unprovisioned user created a patient';
exception when insufficient_privilege or foreign_key_violation then
  raise notice 'ok - unprovisioned user cannot write';
end $$;
select pg_temp.as_server();

-- ---- Deactivated clinician loses access immediately -------------------------
update public.clinicians set active = false where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect((select count(*) from public.patients) = 0, 'deactivated clinician cannot read patients');
select pg_temp.as_server();

rollback;
