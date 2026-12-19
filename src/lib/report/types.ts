export const REPORT_LABEL = "AI-generated draft · Needs clinician review";

/** A finding. value === null renders as "Not reported". */
export type Finding = {
  value: string | null;
  /** "patient" = the patient's own words; "generated" = AI paraphrase/summary. */
  source: "patient" | "generated";
  excerpt?: { text: string; verified: boolean } | null;
};

export type ReportFlag = {
  id: string;
  level: "urgent" | "attention";
  text: string;
  excerpt?: { text: string; verified: boolean } | null;
  origin: "agent" | "keyword_screen" | "contradiction";
};

export type ProtocolItem = {
  id: string;
  protocol_id: string;
  protocol_name: string;
  kind: "test" | "medication_review";
  suggestion: string;
  trigger_keyword: string;
  trigger_excerpt: string;
};

export type QuestionAnswer = {
  question_id: string;
  question: string;
  answer: string | null;
  status: "answered" | "skipped" | "unclear" | "not_asked";
  excerpt?: { text: string; verified: boolean } | null;
};

export type AiDraft = {
  version: 1;
  label: typeof REPORT_LABEL;
  generated_at: string;
  partial: boolean;
  partial_reason: string | null;
  language: string | null;
  reason: Finding;
  summary: Finding;
  symptom_timeline: Finding;
  severity_patient_words: Finding;
  relevant_history: Finding;
  allergies: Finding;
  medications: { name: string; dose: string | null; frequency: string | null; excerpt?: { text: string; verified: boolean } | null }[];
  question_answers: QuestionAnswer[];
  priority_flags: ReportFlag[];
  contradictions: ReportFlag[];
  clarify_questions: string[];
  protocol_items: ProtocolItem[];
  call: { duration_seconds: number | null; termination_reason: string | null };
};

export type FlagReview = { status: "open" | "acknowledged" | "dismissed"; note?: string };
export type ProtocolReview = { status: "pending" | "accepted" | "edited" | "dismissed"; text?: string };
