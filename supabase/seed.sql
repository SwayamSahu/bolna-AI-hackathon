-- Synthetic demo data. Every name and number here is fictional.
-- Seeds each ACTIVE clinician that has no patients yet, so it is safe to re-run.
-- Provision a clinician first (see README "Provision the first clinician"), then:
--   psql "$DATABASE_URL" -f supabase/seed.sql
-- It also runs (as a no-op without clinicians) on `supabase db reset`.

do $$
declare
  c record;
  v_set uuid;
  v_p1 uuid;
  v_p2 uuid;
  v_p3 uuid;
  v_attempt uuid;
  v_default jsonb := '[
    {"id":"reason","text":"What is the main reason for your upcoming appointment?"},
    {"id":"onset","text":"When did this start, and how long has it been going on?"},
    {"id":"severity","text":"How severe is it, and how is it affecting your daily life, sleep or work?"},
    {"id":"history","text":"Have you had this before, or do you have any related medical conditions or past surgeries?"},
    {"id":"allergies","text":"Do you have any allergies to medicines, foods or anything else?"},
    {"id":"medications","text":"What medicines or supplements are you currently taking, and at what dose?"},
    {"id":"tried","text":"What have you already tried for this, and did it help?"}
  ]';
begin
  for c in
    select cl.id from public.clinicians cl
    where cl.active and not exists (select 1 from public.patients p where p.owner_id = cl.id)
  loop
    insert into public.question_sets (owner_id, name, questions, is_default)
    values (c.id, 'Default intake', v_default, true);

    insert into public.question_sets (owner_id, name, questions)
    values (c.id, 'Headache follow-up', v_default || '[
      {"id":"headache_triggers","text":"Have you noticed anything that triggers the headaches, like screens, food or stress?"},
      {"id":"headache_vision","text":"Do you get any changes in vision, numbness or weakness with the headaches?"}
    ]'::jsonb)
    returning id into v_set;

    insert into public.clinical_protocols (owner_id, name, kind, trigger_keywords, suggestion) values
      (c.id, 'Headache baseline', 'test', array['headache','migraine'], 'Consider blood pressure check and fundoscopy at the visit.'),
      (c.id, 'Beta-lactam allergy', 'medication_review', array['penicillin','amoxicillin'], 'Review any planned antibiotics for beta-lactam allergy.'),
      (c.id, 'Fever workup', 'test', array['fever','bukhar'], 'Consider CBC if fever persists beyond 5 days.');

    insert into public.patients (owner_id, full_name, phone_e164, age, preferred_language, appointment_date, visit_reason, clinician_notes, question_set_id, questions)
    values (c.id, 'Demo Patient Meera Iyer', '+919800000101', 34, 'en', current_date + 2, 'Recurring headaches',
            'SYNTHETIC. Discuss screen time; previous BP 138/88.', v_set, v_default)
    returning id into v_p1;

    -- Two synthetic patients sharing one family phone number.
    insert into public.patients (owner_id, full_name, phone_e164, age, preferred_language, appointment_date, visit_reason, questions)
    values (c.id, 'Demo Patient Ravi Kumar', '+919800000202', 61, 'hi', current_date + 1, 'Cough and fever', v_default)
    returning id into v_p2;
    insert into public.patients (owner_id, full_name, phone_e164, age, preferred_language, appointment_date, visit_reason, questions)
    values (c.id, 'Demo Patient Sunita Kumar', '+919800000202', 58, 'hi', current_date + 1, 'Knee pain', v_default)
    returning id into v_p3;

    -- A finished (mock) call with a report waiting for review.
    insert into public.call_attempts (owner_id, patient_id, attempt_number, idempotency_key, status, status_rank,
      phone_e164, language, questions_snapshot, consent_confirmed_at, mock_scenario, bolna_execution_id, bolna_status,
      submitted_at, started_at, ended_at, duration_seconds, termination_reason, report_state)
    values (c.id, v_p1, 1, gen_random_uuid(), 'completed', 10, '+919800000101', 'en', v_default, now() - interval '1 hour',
      'completed', 'mock_completed_' || (extract(epoch from now() - interval '1 hour') * 1000)::bigint || '_seed' || substr(md5(c.id::text), 1, 6),
      'completed', now() - interval '1 hour', now() - interval '59 minutes', now() - interval '55 minutes', 212, 'call_completed', 'done')
    returning id into v_attempt;

    insert into public.intake_reports (owner_id, patient_id, call_attempt_id, priority, is_partial, ai_draft, edited_summary)
    values (c.id, v_p1, v_attempt, 'routine', false, jsonb_build_object(
      'version', 1,
      'label', 'AI-generated draft · Needs clinician review',
      'generated_at', now(),
      'partial', false, 'partial_reason', null, 'language', 'en',
      'reason', jsonb_build_object('value', 'Right-sided headache for about two weeks', 'source', 'generated',
                 'excerpt', jsonb_build_object('text', 'I''ve had a headache on the right side for about two weeks now', 'verified', true)),
      'summary', jsonb_build_object('value', 'SYNTHETIC: Two-week history of right-sided evening headaches, 6/10, affecting work. Occasional migraines, mild hypertension. Penicillin allergy. Amlodipine 5 mg daily; paracetamol as needed.', 'source', 'generated'),
      'symptom_timeline', jsonb_build_object('value', 'Started two weeks ago; evenings; lasts a few hours', 'source', 'generated'),
      'severity_patient_words', jsonb_build_object('value', 'six out of ten, it makes it hard to focus at work', 'source', 'patient'),
      'relevant_history', jsonb_build_object('value', 'Occasional migraines; mild high blood pressure', 'source', 'generated'),
      'allergies', jsonb_build_object('value', 'Penicillin (rash)', 'source', 'generated'),
      'medications', jsonb_build_array(
        jsonb_build_object('name', 'Amlodipine', 'dose', '5 mg', 'frequency', 'once a day'),
        jsonb_build_object('name', 'Paracetamol', 'dose', '500 mg', 'frequency', 'as needed')),
      'question_answers', (select jsonb_agg(jsonb_build_object('question_id', q->>'id', 'question', q->>'text',
                             'answer', case when q->>'id' = 'tried' then null else 'See summary' end,
                             'status', case when q->>'id' = 'tried' then 'not_asked' else 'answered' end))
                           from jsonb_array_elements(v_default) q),
      'priority_flags', '[]'::jsonb,
      'contradictions', '[]'::jsonb,
      'clarify_questions', jsonb_build_array('Any visual changes or nausea with the headaches?'),
      'protocol_items', jsonb_build_array(jsonb_build_object('id', 'seed:headache', 'protocol_id', 'seed', 'protocol_name', 'Headache baseline',
          'kind', 'test', 'suggestion', 'Consider blood pressure check and fundoscopy at the visit.',
          'trigger_keyword', 'headache', 'trigger_excerpt', 'I''ve had a headache on the right side for about two weeks now')),
      'call', jsonb_build_object('duration_seconds', 212, 'termination_reason', 'call_completed')
    ), 'SYNTHETIC: Two-week history of right-sided evening headaches, 6/10, affecting work. Occasional migraines, mild hypertension. Penicillin allergy. Amlodipine 5 mg daily; paracetamol as needed.');
  end loop;
end $$;
