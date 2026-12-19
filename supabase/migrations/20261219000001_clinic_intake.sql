-- Clinic Intake: core schema, ownership enforcement and Row Level Security.
-- Every application table is owned by a clinician (auth.users.id) and protected by RLS.
-- Writes that only the server may perform (call status, AI drafts) are restricted with
-- column-level grants so a signed-in user cannot forge them through the Data API.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Clinicians (server-managed access list)
-- ---------------------------------------------------------------------------
create table public.clinicians (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  clinic_name text not null default 'Our clinic',
  -- Spoken before the interview when the call is recorded. Leave empty if not recording.
  recording_notice text not null default '',
  -- Clinic-approved wording for apparent emergencies.
  emergency_guidance text not null default
    'This sounds like it may need urgent attention. Please call 112 or go to the nearest emergency department now. I will flag this for the doctor immediately.',
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.is_active_clinician()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.clinicians c
    where c.id = (select auth.uid()) and c.active
  );
$$;

revoke all on function public.is_active_clinician() from public, anon;
grant execute on function public.is_active_clinician() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Shared trigger helpers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Ownership always comes from the session, never from a form value.
create or replace function public.enforce_owner()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if (select auth.uid()) is not null then
      new.owner_id := (select auth.uid());
    end if;
  elsif new.owner_id is distinct from old.owner_id then
    raise exception 'owner_id cannot be changed';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Question sets (reusable intake questionnaires)
-- questions: [{ "id": "onset", "text": "When did it start?" }, ...]
-- ---------------------------------------------------------------------------
create table public.question_sets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.clinicians (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index question_sets_owner_idx on public.question_sets (owner_id);

-- ---------------------------------------------------------------------------
-- Patients
-- ---------------------------------------------------------------------------
create table public.patients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.clinicians (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 200),
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  age integer check (age between 0 and 130),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi')),
  appointment_date date,
  visit_reason text check (char_length(visit_reason) <= 1000),
  -- Private: never sent to Bolna or the patient.
  clinician_notes text check (char_length(clinician_notes) <= 5000),
  question_set_id uuid references public.question_sets (id) on delete set null,
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index patients_owner_idx on public.patients (owner_id, updated_at desc);
create index patients_phone_idx on public.patients (owner_id, phone_e164);

-- ---------------------------------------------------------------------------
-- Call attempts (one row per dial; questions snapshotted per attempt)
-- ---------------------------------------------------------------------------
create table public.call_attempts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  patient_id uuid not null,
  attempt_number integer not null,
  -- Client-generated per "Start call" dialog: repeated submits return the same attempt.
  idempotency_key uuid not null unique,
  status text not null default 'requested' check (status in (
    'requested', 'submit_uncertain', 'queued', 'ringing', 'in_progress', 'ending',
    'completed', 'partial', 'no_answer', 'declined', 'voicemail', 'wrong_person',
    'disconnected', 'failed'
  )),
  -- 0 requested · 1 queued · 2 ringing · 3 in progress · 4 ending · 10 terminal
  status_rank integer not null default 0,
  status_detail text,
  phone_e164 text not null,
  language text not null default 'en',
  questions_snapshot jsonb not null check (jsonb_typeof(questions_snapshot) = 'array'),
  consent_confirmed_at timestamptz not null,
  mock_scenario text,
  bolna_execution_id text unique,
  bolna_status text,
  bolna_updated_at timestamptz,
  submitted_at timestamptz,
  submit_error text,
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  termination_reason text,
  answered_by_voicemail boolean,
  recording_url text, -- only populated when RETAIN_RECORDINGS=true
  -- Report pipeline: none | pending | processing | done | failed | not_applicable
  report_state text not null default 'none' check (report_state in (
    'none', 'pending', 'processing', 'done', 'failed', 'not_applicable'
  )),
  report_attempts integer not null default 0,
  report_locked_until timestamptz,
  report_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (patient_id, owner_id) references public.patients (id, owner_id) on delete cascade,
  unique (patient_id, attempt_number),
  unique (id, owner_id)
);
create index call_attempts_owner_idx on public.call_attempts (owner_id, created_at desc);
create index call_attempts_patient_idx on public.call_attempts (patient_id, created_at desc);
-- At most one live (or unreconciled) dial per patient: blocks double-clicks and races.
create unique index call_attempts_one_active_per_patient
  on public.call_attempts (patient_id)
  where status in ('requested', 'submit_uncertain', 'queued', 'ringing', 'in_progress', 'ending');

create or replace function public.set_attempt_number()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.patients p where p.id = new.patient_id and p.owner_id = new.owner_id
  ) then
    raise exception 'patient not found for this clinician' using errcode = '42501';
  end if;
  select coalesce(max(attempt_number), 0) + 1 into new.attempt_number
  from public.call_attempts where patient_id = new.patient_id;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Intake reports (at most one per call attempt)
-- ---------------------------------------------------------------------------
create table public.intake_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  patient_id uuid not null,
  call_attempt_id uuid not null unique,
  priority text not null default 'routine' check (priority in ('urgent', 'routine')),
  is_partial boolean not null default false,
  -- Original AI draft. Immutable after insert.
  ai_draft jsonb not null,
  -- Clinician review layer
  edited_summary text,
  flag_reviews jsonb not null default '{}'::jsonb,
  protocol_reviews jsonb not null default '{}'::jsonb,
  clinician_decisions text,
  clinician_plan text,
  status text not null default 'draft' check (status in ('draft', 'reviewed')),
  reviewed_at timestamptz,
  reviewed_by uuid references public.clinicians (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (call_attempt_id, owner_id) references public.call_attempts (id, owner_id) on delete cascade,
  foreign key (patient_id, owner_id) references public.patients (id, owner_id) on delete cascade
);
create index intake_reports_queue_idx on public.intake_reports (owner_id, status, priority, created_at desc);
create index intake_reports_patient_idx on public.intake_reports (patient_id, created_at desc);

create or replace function public.guard_report_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.ai_draft is distinct from old.ai_draft then
    raise exception 'ai_draft is immutable';
  end if;
  if new.call_attempt_id is distinct from old.call_attempt_id
     or new.patient_id is distinct from old.patient_id then
    raise exception 'report linkage is immutable';
  end if;
  if new.status = 'reviewed' and old.status is distinct from 'reviewed' then
    new.reviewed_at := now();
    new.reviewed_by := coalesce((select auth.uid()), old.owner_id);
  elsif new.status = 'draft' then
    new.reviewed_at := null;
    new.reviewed_by := null;
  else
    new.reviewed_at := old.reviewed_at;
    new.reviewed_by := old.reviewed_by;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clinician-configured protocols (optional test / medication review prompts)
-- ---------------------------------------------------------------------------
create table public.clinical_protocols (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.clinicians (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  kind text not null check (kind in ('test', 'medication_review')),
  trigger_keywords text[] not null check (cardinality(trigger_keywords) between 1 and 30),
  suggestion text not null check (char_length(suggestion) between 1 and 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clinical_protocols_owner_idx on public.clinical_protocols (owner_id);

-- ---------------------------------------------------------------------------
-- Webhook receipts (no payload stored: it contains transcripts and phone numbers)
-- ---------------------------------------------------------------------------
create table public.webhook_events (
  id bigint generated always as identity primary key,
  execution_id text,
  reported_status text,
  outcome text not null,
  received_at timestamptz not null default now()
);
create index webhook_events_execution_idx on public.webhook_events (execution_id, received_at desc);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create trigger clinicians_touch before update on public.clinicians
  for each row execute function public.touch_updated_at();

create trigger question_sets_owner before insert or update on public.question_sets
  for each row execute function public.enforce_owner();
create trigger question_sets_touch before update on public.question_sets
  for each row execute function public.touch_updated_at();

create trigger patients_owner before insert or update on public.patients
  for each row execute function public.enforce_owner();
create trigger patients_touch before update on public.patients
  for each row execute function public.touch_updated_at();

-- Trigger names are ordered on purpose: owner (a_) runs before numbering (b_).
create trigger call_attempts_a_owner before insert or update on public.call_attempts
  for each row execute function public.enforce_owner();
create trigger call_attempts_b_number before insert on public.call_attempts
  for each row execute function public.set_attempt_number();
create trigger call_attempts_touch before update on public.call_attempts
  for each row execute function public.touch_updated_at();

create trigger intake_reports_owner before insert or update on public.intake_reports
  for each row execute function public.enforce_owner();
create trigger intake_reports_guard before update on public.intake_reports
  for each row execute function public.guard_report_update();
create trigger intake_reports_touch before update on public.intake_reports
  for each row execute function public.touch_updated_at();

create trigger clinical_protocols_owner before insert or update on public.clinical_protocols
  for each row execute function public.enforce_owner();
create trigger clinical_protocols_touch before update on public.clinical_protocols
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.clinicians enable row level security;
alter table public.question_sets enable row level security;
alter table public.patients enable row level security;
alter table public.call_attempts enable row level security;
alter table public.intake_reports enable row level security;
alter table public.clinical_protocols enable row level security;
alter table public.webhook_events enable row level security;

-- Nothing is readable anonymously.
revoke all on all tables in schema public from anon;

-- clinicians: read own row (even if inactive, so the app can explain "no access").
create policy clinicians_select_own on public.clinicians
  for select to authenticated using (id = (select auth.uid()));
create policy clinicians_update_own_settings on public.clinicians
  for update to authenticated
  using (id = (select auth.uid()) and (select public.is_active_clinician()))
  with check (id = (select auth.uid()));
revoke insert, update, delete on public.clinicians from authenticated;
-- Only clinic display settings are self-editable; never id, email or active.
grant update (full_name, clinic_name, recording_notice, emergency_guidance) on public.clinicians to authenticated;

-- question_sets / patients / clinical_protocols: full owner CRUD.
create policy question_sets_owner_all on public.question_sets
  for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()))
  with check (owner_id = (select auth.uid()) and (select public.is_active_clinician()));

create policy patients_owner_select on public.patients
  for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()));
create policy patients_owner_insert on public.patients
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and (select public.is_active_clinician()));
create policy patients_owner_update on public.patients
  for update to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()))
  with check (owner_id = (select auth.uid()));
revoke delete on public.patients from authenticated;

create policy clinical_protocols_owner_all on public.clinical_protocols
  for all to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()))
  with check (owner_id = (select auth.uid()) and (select public.is_active_clinician()));

-- call_attempts: owners read; owners may only create a fresh 'requested' attempt for
-- their own patient (composite FK). Status changes are server-only (service role).
create policy call_attempts_owner_select on public.call_attempts
  for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()));
create policy call_attempts_owner_insert on public.call_attempts
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and (select public.is_active_clinician())
    and status = 'requested'
    and status_rank = 0
    and bolna_execution_id is null
    and report_state = 'none'
  );
revoke update, delete on public.call_attempts from authenticated;

-- intake_reports: owners read and review; drafts are inserted by the server only.
create policy intake_reports_owner_select on public.intake_reports
  for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()));
create policy intake_reports_owner_review on public.intake_reports
  for update to authenticated
  using (owner_id = (select auth.uid()) and (select public.is_active_clinician()))
  with check (owner_id = (select auth.uid()));
revoke insert, update, delete on public.intake_reports from authenticated;
grant update (edited_summary, flag_reviews, protocol_reviews, clinician_decisions, clinician_plan, status)
  on public.intake_reports to authenticated;

-- webhook_events: service role only (no policies).
revoke all on public.webhook_events from authenticated;

-- ---------------------------------------------------------------------------
-- Server-only functions (service role)
-- ---------------------------------------------------------------------------

-- Monotonic status apply: never moves backwards, never rewrites a terminal outcome.
create or replace function public.apply_call_status(
  p_attempt_id uuid,
  p_status text,
  p_rank integer,
  p_bolna_status text,
  p_bolna_updated_at timestamptz,
  p_detail text,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_duration_seconds integer,
  p_termination_reason text,
  p_answered_by_voicemail boolean,
  p_recording_url text,
  p_report_state text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  update public.call_attempts a set
    status = p_status,
    status_rank = p_rank,
    bolna_status = p_bolna_status,
    bolna_updated_at = coalesce(p_bolna_updated_at, a.bolna_updated_at),
    status_detail = coalesce(p_detail, a.status_detail),
    started_at = coalesce(a.started_at, p_started_at),
    ended_at = coalesce(p_ended_at, a.ended_at),
    duration_seconds = coalesce(p_duration_seconds, a.duration_seconds),
    termination_reason = coalesce(p_termination_reason, a.termination_reason),
    answered_by_voicemail = coalesce(p_answered_by_voicemail, a.answered_by_voicemail),
    recording_url = coalesce(p_recording_url, a.recording_url),
    report_state = case when a.report_state = 'none' then coalesce(p_report_state, a.report_state) else a.report_state end
  where a.id = p_attempt_id
    and a.status_rank < 10
    and (
      a.status_rank < p_rank
      or (a.status_rank = p_rank and (a.bolna_updated_at is null or p_bolna_updated_at is null
                                      or a.bolna_updated_at <= p_bolna_updated_at))
    );
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

-- Lease-based claim so concurrent webhooks generate the report once, and a crashed
-- run can be retried after the lease expires (without redialling).
create or replace function public.claim_report_job(p_attempt_id uuid, p_lease_seconds integer default 120)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  update public.call_attempts a set
    report_state = 'processing',
    report_locked_until = now() + make_interval(secs => p_lease_seconds),
    report_attempts = a.report_attempts + 1,
    report_error = null
  where a.id = p_attempt_id
    and a.status in ('completed', 'partial')
    and (
      a.report_state = 'pending'
      or a.report_state = 'failed'
      or (a.report_state = 'processing' and a.report_locked_until < now())
    );
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.apply_call_status(uuid, text, integer, text, timestamptz, text, timestamptz, timestamptz, integer, text, boolean, text, text) from public, anon, authenticated;
revoke all on function public.claim_report_job(uuid, integer) from public, anon, authenticated;
grant execute on function public.apply_call_status(uuid, text, integer, text, timestamptz, text, timestamptz, timestamptz, integer, text, boolean, text, text) to service_role;
grant execute on function public.claim_report_job(uuid, integer) to service_role;
