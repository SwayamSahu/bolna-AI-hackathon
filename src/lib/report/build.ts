// Deterministic report assembly from the agent's structured extraction and transcript.
// No new clinical claims are invented here: we organise what the patient said, verify
// quoted excerpts against the transcript, and surface gaps as "Not reported".

import { readExtracted, type ExtractedIntake } from "../bolna/extracted";
import type { Question } from "../questions";
import { REPORT_LABEL, type AiDraft, type Finding, type ProtocolItem, type QuestionAnswer, type ReportFlag } from "./types";

export type Protocol = {
  id: string;
  name: string;
  kind: "test" | "medication_review";
  trigger_keywords: string[];
  suggestion: string;
};

export type BuildInput = {
  extractedData: Record<string, unknown> | null | undefined;
  transcript: string | null | undefined;
  questions: Question[];
  partial: boolean;
  partialReason: string | null;
  protocols: Protocol[];
  durationSeconds: number | null;
  terminationReason: string | null;
  now?: Date;
};

// Safety net: phrases that should always be surfaced for priority review even if the
// agent did not flag them. English and common Hindi/Hinglish phrasing.
const RED_FLAG_TERMS: { term: RegExp; label: string }[] = [
  { term: /chest pain|chest tightness|seene (me|mein) dard|सीने में दर्द/i, label: "chest pain" },
  { term: /can'?t breathe|cannot breathe|short(ness)? of breath|breathless|saans (nahi|lene)|सांस/i, label: "breathing difficulty" },
  { term: /unconscious|fainted|passed out|behosh|बेहोश/i, label: "loss of consciousness" },
  { term: /suicid|kill myself|end my life|self[- ]harm|आत्महत्या/i, label: "self-harm risk" },
  { term: /severe bleeding|bleeding heavily|vomiting blood|blood in (vomit|stool)|khoon/i, label: "bleeding" },
  { term: /face droop|slurred speech|can'?t move (my )?(arm|leg)|sudden weakness|lakwa|लकवा/i, label: "stroke-like symptoms" },
  { term: /seizure|fits|daura|दौरा/i, label: "seizure" },
  { term: /worst headache of my life|thunderclap/i, label: "sudden severe headache" },
];

export function patientLines(transcript: string | null | undefined): string[] {
  if (!transcript) return [];
  return transcript
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(user|patient|customer)\s*:/i.test(l))
    .map((l) => l.replace(/^(user|patient|customer)\s*:\s*/i, ""));
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Keeps excerpts short and marks whether they appear verbatim in what the patient said. */
export function excerpt(quote: string | null | undefined, patientText: string): Finding["excerpt"] {
  if (!quote) return null;
  const text = quote.length > 200 ? `${quote.slice(0, 197)}…` : quote;
  const verified = patientText.length > 0 && norm(patientText).includes(norm(quote).slice(0, 120));
  return { text, verified };
}

function finding(value: string | null, quote: string | null, patientText: string, source: Finding["source"] = "generated"): Finding {
  return { value, source, excerpt: value ? excerpt(quote, patientText) : null };
}

function sentenceAround(text: string, index: number): string {
  const start = Math.max(0, text.lastIndexOf(".", index) + 1);
  const endDot = text.indexOf(".", index);
  const end = endDot === -1 ? Math.min(text.length, index + 160) : endDot + 1;
  return text.slice(start, end).trim().slice(0, 220);
}

export function matchProtocols(protocols: Protocol[], reportedTexts: string[]): ProtocolItem[] {
  const items: ProtocolItem[] = [];
  for (const p of protocols) {
    let matched: ProtocolItem | null = null;
    for (const kw of p.trigger_keywords) {
      const k = kw.trim();
      if (!k) continue;
      const re = new RegExp(`(^|[^\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu");
      for (const t of reportedTexts) {
        const m = re.exec(t);
        if (m) {
          matched = {
            id: `${p.id}:${k.toLowerCase()}`,
            protocol_id: p.id,
            protocol_name: p.name,
            kind: p.kind,
            suggestion: p.suggestion,
            trigger_keyword: k,
            trigger_excerpt: sentenceAround(t, m.index + m[1].length),
          };
          break;
        }
      }
      if (matched) break;
    }
    if (matched) items.push(matched);
  }
  return items;
}

/** Token-overlap similarity for matching paraphrased question text. */
function similarity(a: string, b: string): number {
  const ta = new Set(norm(a).split(" ").filter((w) => w.length > 2));
  const tb = new Set(norm(b).split(" ").filter((w) => w.length > 2));
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared / Math.min(ta.size, tb.size);
}

function answersFor(questions: Question[], x: ExtractedIntake, patientText: string): QuestionAnswer[] {
  const bestByText = (text: string) => {
    let best: (typeof x.question_answers)[number] | undefined;
    let score = 0.6;
    for (const qa of x.question_answers) {
      if (!qa.question || qa.question_id) continue;
      const s = similarity(qa.question, text);
      if (s >= score) [best, score] = [qa, s];
    }
    return best;
  };
  return questions.map((q, index) => {
    const a =
      x.question_answers.find((qa) => qa.question_id && qa.question_id === q.id) ??
      bestByText(q.text) ??
      (x.question_answers.every((qa) => !qa.question_id && !qa.question) ? x.question_answers[index] : undefined);
    const raw = (a?.status ?? "").toLowerCase();
    const status: QuestionAnswer["status"] =
      raw === "skipped" ? "skipped" : raw === "unclear" ? "unclear" : a?.answer ? "answered" : "not_asked";
    return {
      question_id: q.id,
      question: q.text,
      answer: status === "answered" || status === "unclear" ? a?.answer ?? null : null,
      status,
      excerpt: a?.answer ? excerpt(a.patient_quote, patientText) : null,
    };
  });
}

export function buildDraft(input: BuildInput): AiDraft {
  const x = readExtracted(input.extractedData);
  const lines = patientLines(input.transcript);
  const patientText = lines.join(" \n ");

  const flags: ReportFlag[] = [];
  if (x.emergency_flag) {
    flags.push({
      id: "emergency",
      level: "urgent",
      text: x.emergency_details ? `Apparent emergency: ${x.emergency_details}` : "Apparent emergency reported during the call",
      excerpt: excerpt(x.emergency_quote, patientText),
      origin: "agent",
    });
  }
  x.priority_flags.forEach((f, i) => {
    if (x.emergency_flag && i === 0 && /emergenc|urgent|cardiac/i.test(f.text) && flags.length) return;
    flags.push({
      id: `agent_${i}`,
      level: f.level === "urgent" ? "urgent" : "attention",
      text: f.text,
      excerpt: excerpt(f.quote, patientText),
      origin: "agent",
    });
  });
  for (const { term, label } of RED_FLAG_TERMS) {
    const line = lines.find((l) => term.test(l));
    if (line && !flags.some((f) => f.text.toLowerCase().includes(label))) {
      flags.push({
        id: `screen_${label.replace(/\W+/g, "_")}`,
        level: "attention",
        text: `Patient mentioned possible red-flag symptom: ${label}`,
        excerpt: { text: line.slice(0, 200), verified: true },
        origin: "keyword_screen",
      });
    }
  }

  const contradictions: ReportFlag[] = x.contradictions.map((c, i) => ({
    id: `contradiction_${i}`,
    level: "attention",
    text: c.text,
    excerpt: excerpt(c.quote, patientText),
    origin: "contradiction",
  }));

  const questionAnswers = answersFor(input.questions, x, patientText);
  const reportedTexts = [
    x.visit_reason,
    x.symptom_timeline,
    x.severity_patient_words,
    x.relevant_history,
    x.allergies,
    ...x.medications.map((m) => [m.name, m.dose, m.frequency].filter(Boolean).join(" ")),
    ...questionAnswers.map((a) => a.answer),
    ...lines,
  ].filter((t): t is string => Boolean(t));

  const partial = input.partial || x.interrupted;
  return {
    version: 1,
    label: REPORT_LABEL,
    generated_at: (input.now ?? new Date()).toISOString(),
    partial,
    partial_reason: partial ? input.partialReason ?? "The interview ended before all questions were covered" : null,
    language: x.language,
    reason: finding(x.visit_reason, x.visit_reason_quote, patientText),
    summary: { value: x.summary, source: "generated", excerpt: null },
    symptom_timeline: finding(x.symptom_timeline, x.symptom_timeline_quote, patientText),
    severity_patient_words: finding(x.severity_patient_words, x.severity_patient_words, patientText, "patient"),
    relevant_history: finding(x.relevant_history, x.relevant_history_quote, patientText),
    allergies: finding(x.allergies, x.allergies_quote, patientText),
    medications: x.medications.map((m) => ({
      name: m.name,
      dose: m.dose ?? null,
      frequency: m.frequency ?? null,
      excerpt: excerpt(m.quote, patientText),
    })),
    question_answers: questionAnswers,
    priority_flags: flags,
    contradictions,
    clarify_questions: x.clarify_questions,
    protocol_items: matchProtocols(input.protocols, reportedTexts),
    call: { duration_seconds: input.durationSeconds, termination_reason: input.terminationReason },
  };
}

export function draftPriority(d: AiDraft): "urgent" | "routine" {
  // Red-flag terms found by the keyword screen also go to the top of the queue.
  return d.priority_flags.some((f) => f.level === "urgent" || f.origin === "keyword_screen") ? "urgent" : "routine";
}
