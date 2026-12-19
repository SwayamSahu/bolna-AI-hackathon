import assert from "node:assert/strict";
import { test } from "node:test";
import { FIXTURES } from "../src/lib/bolna/fixtures";
import { buildDraft, draftPriority, matchProtocols } from "../src/lib/report/build";
import { DEFAULT_QUESTIONS } from "../src/lib/questions";

const protocols = [
  { id: "p1", name: "Headache workup", kind: "test" as const, trigger_keywords: ["headache"], suggestion: "Consider BP check" },
  { id: "p2", name: "Penicillin check", kind: "medication_review" as const, trigger_keywords: ["penicillin"], suggestion: "Avoid beta-lactams" },
  { id: "p3", name: "Diabetes", kind: "test" as const, trigger_keywords: ["diabetes", "sugar"], suggestion: "HbA1c" },
];

function draftFor(name: keyof typeof FIXTURES, partial = false) {
  const f = FIXTURES[name];
  return buildDraft({
    extractedData: f.extracted_data,
    transcript: f.transcript,
    questions: DEFAULT_QUESTIONS,
    partial,
    partialReason: partial ? "Interview ended early" : null,
    protocols,
    durationSeconds: 100,
    terminationReason: null,
    now: new Date("2026-12-19T10:00:00Z"),
  });
}

test("completed intake: labelled draft, verified excerpts, answers matched by question id", () => {
  const d = draftFor("completed");
  assert.equal(d.label, "AI-generated draft · Needs clinician review");
  assert.equal(d.partial, false);
  assert.equal(d.reason.value, "Right-sided headache for about two weeks");
  assert.equal(d.reason.excerpt?.verified, true);
  assert.equal(d.summary.source, "generated");
  assert.equal(d.severity_patient_words.source, "patient");
  assert.equal(d.medications.length, 2);
  assert.equal(d.question_answers.length, DEFAULT_QUESTIONS.length);
  assert.ok(d.question_answers.every((a) => a.status === "answered"));
  assert.equal(draftPriority(d), "routine");
});

test("protocol items show the triggering patient detail and only when they apply", () => {
  const d = draftFor("completed");
  const ids = d.protocol_items.map((p) => p.protocol_id).sort();
  assert.deepEqual(ids, ["p1", "p2"]);
  const pen = d.protocol_items.find((p) => p.protocol_id === "p2")!;
  assert.match(pen.trigger_excerpt.toLowerCase(), /penicillin/);
  assert.deepEqual(matchProtocols(protocols, ["knee pain after jogging"]), []);
});

test("missing information is Not reported (null) and skipped answers are marked", () => {
  const d = draftFor("completed_hindi");
  assert.equal(d.severity_patient_words.value, null);
  assert.equal(d.relevant_history.value, null);
  const sev = d.question_answers.find((a) => a.question_id === "severity")!;
  assert.equal(sev.status, "skipped");
  const tried = d.question_answers.find((a) => a.question_id === "tried")!;
  assert.equal(tried.status, "not_asked");
  assert.equal(d.medications[0].dose, null);
});

test("emergency is flagged urgent and sorts to the top of the queue", () => {
  const d = draftFor("urgent", true);
  assert.equal(d.partial, true);
  assert.ok(d.priority_flags.some((f) => f.level === "urgent"));
  assert.equal(draftPriority(d), "urgent");
});

test("contradictions are surfaced and partial interviews are marked", () => {
  const d = draftFor("partial", true);
  assert.equal(d.partial, true);
  assert.equal(d.contradictions.length, 1);
  assert.equal(d.contradictions[0].excerpt?.verified, true);
});

test("keyword screen catches red flags the agent missed", () => {
  const d = buildDraft({
    extractedData: { call_outcome: "completed", visit_reason: "Follow-up" },
    transcript: "assistant: Anything else?\nuser: Sometimes I can't breathe when I climb stairs.",
    questions: DEFAULT_QUESTIONS,
    partial: false,
    partialReason: null,
    protocols: [],
    durationSeconds: 60,
    terminationReason: null,
  });
  assert.ok(d.priority_flags.some((f) => f.origin === "keyword_screen" && /breathing/.test(f.text)));
  assert.equal(draftPriority(d), "urgent");
});

test("fabricated quotes are marked as not matched in the transcript", () => {
  const d = buildDraft({
    extractedData: { call_outcome: "completed", allergies: "Sulfa", allergies_quote: "I am allergic to sulfa drugs" },
    transcript: "user: No allergies that I know of.",
    questions: [],
    partial: false,
    partialReason: null,
    protocols: [],
    durationSeconds: 30,
    terminationReason: null,
  });
  assert.equal(d.allergies.excerpt?.verified, false);
});

test("answers without ids are matched to paraphrased questions", () => {
  const d = buildDraft({
    extractedData: { call_outcome: "completed", question_answers: [{ question: "Any allergies to medicines or foods?", answer: "Dust", status: "answered" }] },
    transcript: "user: Only dust.",
    questions: DEFAULT_QUESTIONS,
    partial: false,
    partialReason: null,
    protocols: [],
    durationSeconds: 30,
    terminationReason: null,
  });
  assert.equal(d.question_answers.find((a) => a.question_id === "allergies")?.answer, "Dust");
  assert.equal(d.question_answers.find((a) => a.question_id === "reason")?.status, "not_asked");
});
