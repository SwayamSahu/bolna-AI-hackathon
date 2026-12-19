// Synthetic mock call fixtures. Every name, number and symptom here is invented.
// Each fixture is the terminal Bolna execution payload for one scenario.

import type { BolnaExecution } from "./types";

export const MOCK_SCENARIOS = {
  completed: "Completed intake",
  urgent: "Completed · emergency symptoms",
  completed_hindi: "Completed intake (Hindi)",
  partial: "Partial · patient hung up midway",
  no_answer: "No answer",
  busy: "Line busy",
  declined: "Patient declined",
  wrong_person: "Someone else answered",
  voicemail: "Voicemail",
  disconnected: "Disconnected before intake",
  failed: "Bolna failure",
  submit_timeout: "Uncertain submission (timeout)",
} as const;
export type MockScenario = keyof typeof MOCK_SCENARIOS;

export function isMockScenario(v: unknown): v is MockScenario {
  return typeof v === "string" && v in MOCK_SCENARIOS;
}

type Fixture = Omit<BolnaExecution, "id" | "created_at" | "updated_at">;

const completedTranscript = `assistant: Hello, this is the AI intake assistant calling from the clinic. Am I speaking with the patient?
user: Yes, speaking.
assistant: Thank you. I'm calling to ask a few questions before your appointment so the doctor can prepare. Is now a good time to continue?
user: Yes, go ahead.
assistant: What is the main reason for your upcoming appointment?
user: I've had a headache on the right side for about two weeks now.
assistant: When did this start, and how long has it been going on?
user: It started about two weeks ago, mostly in the evenings, it lasts a few hours.
assistant: How severe is it, and how is it affecting your daily life?
user: I'd say six out of ten, it makes it hard to focus at work.
assistant: Have you had this before, or any related medical conditions?
user: I get migraines sometimes, maybe twice a year. I also have mild high blood pressure.
assistant: Do you have any allergies?
user: I'm allergic to penicillin, I get a rash.
assistant: What medicines are you currently taking?
user: Amlodipine 5 mg once a day, and paracetamol 500 when the headache is bad.
assistant: What have you already tried?
user: Paracetamol helps a bit. Sleeping in a dark room helps too.
assistant: Earlier you mentioned the headache is in the evenings. Does it ever wake you at night?
user: No, never at night.
assistant: Thank you. I've noted everything for the doctor, who will review it before your appointment.`;

const completedExtraction = {
  call_outcome: "completed",
  identity_confirmed: true,
  consent_given: true,
  language: "en",
  visit_reason: "Right-sided headache for about two weeks",
  visit_reason_quote: "I've had a headache on the right side for about two weeks now",
  summary:
    "Patient reports a two-week history of right-sided evening headaches lasting a few hours, rated 6/10, affecting concentration at work. History of occasional migraines and mild hypertension. Penicillin allergy (rash). Taking amlodipine and as-needed paracetamol with partial relief.",
  symptom_timeline: "Started about two weeks ago; mostly evenings; lasts a few hours; does not wake patient at night",
  symptom_timeline_quote: "It started about two weeks ago, mostly in the evenings, it lasts a few hours",
  severity_patient_words: "six out of ten, it makes it hard to focus at work",
  relevant_history: "Occasional migraines (about twice a year); mild high blood pressure",
  relevant_history_quote: "I get migraines sometimes, maybe twice a year. I also have mild high blood pressure",
  allergies: "Penicillin (rash)",
  allergies_quote: "I'm allergic to penicillin, I get a rash",
  medications: [
    { name: "Amlodipine", dose: "5 mg", frequency: "once a day", quote: "Amlodipine 5 mg once a day" },
    { name: "Paracetamol", dose: "500 mg", frequency: "as needed", quote: "paracetamol 500 when the headache is bad" },
  ],
  question_answers: [
    { question_id: "reason", answer: "Right-sided headache for two weeks", patient_quote: "I've had a headache on the right side for about two weeks now", status: "answered" },
    { question_id: "onset", answer: "Two weeks ago, evenings, lasts a few hours", patient_quote: "It started about two weeks ago, mostly in the evenings", status: "answered" },
    { question_id: "severity", answer: "6/10, hard to focus at work", patient_quote: "six out of ten, it makes it hard to focus at work", status: "answered" },
    { question_id: "history", answer: "Occasional migraines; mild hypertension", patient_quote: "I get migraines sometimes, maybe twice a year", status: "answered" },
    { question_id: "allergies", answer: "Penicillin (rash)", patient_quote: "I'm allergic to penicillin, I get a rash", status: "answered" },
    { question_id: "medications", answer: "Amlodipine 5 mg daily; paracetamol 500 mg as needed", patient_quote: "Amlodipine 5 mg once a day, and paracetamol 500 when the headache is bad", status: "answered" },
    { question_id: "tried", answer: "Paracetamol helps a bit; dark room helps", patient_quote: "Paracetamol helps a bit. Sleeping in a dark room helps too", status: "answered" },
  ],
  emergency_flag: false,
  priority_flags: [],
  contradictions: [],
  clarify_questions: ["Exact paracetamol frequency per week", "Any visual changes or nausea with the headaches"],
  interrupted: false,
};

export const FIXTURES: Record<Exclude<MockScenario, "submit_timeout">, Fixture> = {
  completed: {
    status: "completed",
    termination_reason: "call_completed",
    answered_by_voice_mail: false,
    conversation_duration: 212,
    transcript: completedTranscript,
    extracted_data: completedExtraction,
    telephony_data: { duration: "215", hangup_by: "agent", call_type: "outbound", recording_url: "https://example.invalid/recording.mp3" },
  },
  urgent: {
    status: "completed",
    termination_reason: "call_completed",
    answered_by_voice_mail: false,
    conversation_duration: 95,
    transcript: `assistant: Hello, this is the AI intake assistant calling from the clinic. Am I speaking with the patient?
user: Yes.
assistant: Is now a good time to answer a few questions before your appointment?
user: Okay.
assistant: What is the main reason for your upcoming appointment?
user: I've had chest pain since this morning, it's spreading to my left arm and I'm sweating a lot.
assistant: This sounds like it may need urgent attention. Please call 112 or go to the nearest emergency department now. I will flag this for the doctor immediately.
user: Okay, my son will take me.`,
    extracted_data: {
      call_outcome: "partial",
      identity_confirmed: true,
      consent_given: true,
      language: "en",
      visit_reason: "Chest pain since this morning radiating to left arm with sweating",
      visit_reason_quote: "I've had chest pain since this morning, it's spreading to my left arm and I'm sweating a lot",
      summary: "Routine intake interrupted: patient described chest pain radiating to the left arm with sweating since this morning. Emergency guidance given; patient said a family member will take them.",
      symptom_timeline: "Since this morning",
      emergency_flag: true,
      emergency_details: "Chest pain radiating to left arm with sweating",
      emergency_quote: "chest pain since this morning, it's spreading to my left arm and I'm sweating a lot",
      priority_flags: [{ text: "Possible cardiac chest pain; emergency guidance given", level: "urgent" }],
      question_answers: [
        { question_id: "reason", answer: "Chest pain radiating to left arm", patient_quote: "I've had chest pain since this morning", status: "answered" },
      ],
      interrupted: true,
      clarify_questions: ["Confirm patient reached emergency care"],
    },
    telephony_data: { duration: "98", hangup_by: "user", call_type: "outbound" },
  },
  completed_hindi: {
    status: "completed",
    termination_reason: "call_completed",
    answered_by_voice_mail: false,
    conversation_duration: 180,
    transcript: `assistant: नमस्ते, मैं क्लिनिक की AI इनटेक सहायक बोल रही हूँ। क्या मेरी बात मरीज़ से हो रही है?
user: हाँ, बोलिए।
assistant: क्या अभी कुछ सवाल पूछना ठीक रहेगा?
user: हाँ ठीक है।
assistant: आपकी अपॉइंटमेंट का मुख्य कारण क्या है?
user: पिछले पाँच दिन से खांसी और हल्का बुखार है।
assistant: क्या आपको किसी दवा से एलर्जी है?
user: नहीं, कोई एलर्जी नहीं।
assistant: अभी आप कौन सी दवाइयाँ ले रहे हैं?
user: बस खांसी का सिरप, दिन में दो बार।`,
    extracted_data: {
      call_outcome: "completed",
      identity_confirmed: true,
      consent_given: true,
      language: "hi",
      visit_reason: "Cough and mild fever for five days",
      visit_reason_quote: "पिछले पाँच दिन से खांसी और हल्का बुखार है",
      summary: "Patient reports cough and mild fever for five days. No known allergies. Taking a cough syrup twice daily (name not reported).",
      symptom_timeline: "Five days",
      severity_patient_words: null,
      allergies: "No known allergies",
      allergies_quote: "नहीं, कोई एलर्जी नहीं",
      medications: [{ name: "Cough syrup (name not reported)", dose: null, frequency: "twice a day", quote: "बस खांसी का सिरप, दिन में दो बार" }],
      question_answers: [
        { question_id: "reason", answer: "Cough and mild fever, 5 days", patient_quote: "पिछले पाँच दिन से खांसी और हल्का बुखार है", status: "answered" },
        { question_id: "allergies", answer: "None", patient_quote: "नहीं, कोई एलर्जी नहीं", status: "answered" },
        { question_id: "medications", answer: "Cough syrup twice daily", patient_quote: "बस खांसी का सिरप, दिन में दो बार", status: "answered" },
        { question_id: "severity", answer: null, status: "skipped" },
      ],
      emergency_flag: false,
      clarify_questions: ["Name and dose of the cough syrup", "Highest temperature recorded"],
      interrupted: false,
    },
    telephony_data: { duration: "184", hangup_by: "agent", call_type: "outbound" },
  },
  partial: {
    status: "completed",
    termination_reason: "user_hung_up",
    answered_by_voice_mail: false,
    conversation_duration: 61,
    transcript: `assistant: Hello, this is the AI intake assistant calling from the clinic. Am I speaking with the patient?
user: Yes.
assistant: Is now a good time to continue?
user: Quickly, yes.
assistant: What is the main reason for your upcoming appointment?
user: Lower back pain, about a month.
assistant: How severe is it?
user: Sometimes eight out of ten. Actually it's been more like three months, I just remembered. Sorry, I have to go.`,
    extracted_data: {
      call_outcome: "partial",
      identity_confirmed: true,
      consent_given: true,
      language: "en",
      visit_reason: "Lower back pain",
      visit_reason_quote: "Lower back pain, about a month",
      symptom_timeline: "Reported as about a month, then corrected to about three months",
      severity_patient_words: "Sometimes eight out of ten",
      contradictions: [{ text: "Duration reported as one month, then three months", quote: "Actually it's been more like three months" }],
      question_answers: [
        { question_id: "reason", answer: "Lower back pain", patient_quote: "Lower back pain, about a month", status: "answered" },
        { question_id: "severity", answer: "Up to 8/10", patient_quote: "Sometimes eight out of ten", status: "answered" },
      ],
      emergency_flag: false,
      interrupted: true,
      clarify_questions: ["Confirm duration of back pain", "Any numbness, weakness, or bladder changes"],
    },
    telephony_data: { duration: "63", hangup_by: "user", call_type: "outbound" },
  },
  no_answer: { status: "no-answer", termination_reason: "no_answer", telephony_data: { duration: "0", call_type: "outbound" } },
  busy: { status: "busy", termination_reason: "busy", telephony_data: { duration: "0", call_type: "outbound" } },
  declined: {
    status: "completed",
    termination_reason: "call_completed",
    conversation_duration: 25,
    transcript: `assistant: Hello, this is the AI intake assistant calling from the clinic. Am I speaking with the patient?
user: Yes.
assistant: Is now a good time to continue?
user: No, I don't want to do this over the phone.
assistant: That's completely fine. The clinic team will see you at your appointment. Goodbye.`,
    extracted_data: { call_outcome: "declined", identity_confirmed: true, consent_given: false },
    telephony_data: { duration: "27", hangup_by: "agent", call_type: "outbound" },
  },
  wrong_person: {
    status: "completed",
    termination_reason: "call_completed",
    conversation_duration: 18,
    transcript: `assistant: Hello, this is the AI intake assistant calling from the clinic. Am I speaking with the patient?
user: No, this is their neighbour.
assistant: Thank you. I'll ask the clinic to reach them another way. Goodbye.`,
    extracted_data: { call_outcome: "wrong_person", identity_confirmed: false, consent_given: null },
    telephony_data: { duration: "20", hangup_by: "agent", call_type: "outbound" },
  },
  voicemail: {
    status: "completed",
    termination_reason: "voicemail_reached",
    answered_by_voice_mail: true,
    conversation_duration: 8,
    extracted_data: { call_outcome: "voicemail" },
    telephony_data: { duration: "10", hangup_by: "agent", call_type: "outbound" },
  },
  disconnected: {
    status: "completed",
    termination_reason: "user_hung_up",
    conversation_duration: 6,
    transcript: "assistant: Hello, this is the AI intake assistant calling from the clinic. Am I speaking with",
    extracted_data: { call_outcome: "disconnected" },
    telephony_data: { duration: "7", hangup_by: "user", call_type: "outbound" },
  },
  failed: { status: "failed", error_message: "Synthetic telephony failure", telephony_data: { call_type: "outbound" } },
};
