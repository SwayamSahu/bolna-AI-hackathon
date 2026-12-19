# Bolna extraction prompt

> **Legacy.** Bolna retired the single-prompt extraction. The app now uses per-field
> Extractions defined in `dispositions.json` and created by `npm run bolna:setup`. This file
> and `extraction-schema.json` document the field meanings, and the reader still accepts the
> old format.

Paste the fenced text into the agent's **Analytics → Extraction** (extraction prompt). Bolna
returns the result as `extracted_data` on the execution. The app reads it with
`src/lib/bolna/extracted.ts`, which accepts the keys at the top level **or** nested under a
single `intake` key, and tolerates values serialised as JSON strings. The formal shape is in
`extraction-schema.json`.

```text
From the call transcript, extract the following as a single JSON object under the key "intake".
Use ONLY what the patient actually said. Never infer, diagnose or add medical knowledge.
Use null for anything the patient did not report. Keep quotes short (max 25 words), copied
verbatim from the patient's own words, in the language they spoke.

intake:
  call_outcome: one of "completed" (all questions covered or patient finished), "partial"
    (interview started but ended early, including emergency interruption), "declined"
    (patient refused to continue), "wrong_person" (someone else answered / identity not
    confirmed), "voicemail", "disconnected" (ended before the interview began)
  identity_confirmed: true / false / null
  consent_given: true / false / null (agreed to continue the intake)
  language: "en" or "hi" (main language the patient used)
  visit_reason: the main reason for the appointment, in plain English
  visit_reason_quote: patient's words supporting visit_reason
  summary: 2–4 sentence neutral clinical summary in English of what the patient reported.
    No diagnosis, no advice.
  symptom_timeline: onset, duration, frequency and course, in English
  symptom_timeline_quote: patient's words
  severity_patient_words: how the patient described severity and impact, as close to their
    words as possible (e.g. "six out of ten, hard to focus at work")
  relevant_history: related past conditions, surgeries, prior episodes
  relevant_history_quote: patient's words
  allergies: allergies and reactions, or "No known allergies" if the patient said none
  allergies_quote: patient's words
  medications: list of { name, dose, frequency, quote } as the patient reported them; dose or
    frequency null if not stated. Do not correct or complete doses.
  question_answers: one entry per doctor's question the agent asked or should have asked
    ({intake_questions} if available):
    { question_id (the id in square brackets, if known), question (the question text),
      answer (short English answer or null),
      patient_quote, status: "answered" | "skipped" | "unclear" | "not_asked" }
  emergency_flag: true if the patient described anything that sounded like an emergency
  emergency_details: what they described, in English, or null
  emergency_quote: patient's words
  priority_flags: list of { text, quote, level: "urgent" | "attention" } for anything the
    doctor should see first (worsening symptoms, red-flag symptoms, safety concerns)
  contradictions: list of { text, quote } where the patient's answers conflicted
  clarify_questions: list of short questions the doctor may want to clarify at the visit
  interrupted: true if the call ended before the interview was finished
```
