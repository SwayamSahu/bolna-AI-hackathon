import assert from "node:assert/strict";
import { test } from "node:test";
import { FIXTURES } from "../src/lib/bolna/fixtures";
import { mockExecutionAt } from "../src/lib/bolna/mock";
import { mapExecution } from "../src/lib/bolna/status";

const exec = (status: string, extra: Record<string, unknown> = {}) => ({ id: "x", status, ...extra });

test("maps Bolna lifecycle statuses to monotonic app states", () => {
  assert.deepEqual(
    ["scheduled", "queued", "rescheduled", "initiated", "ringing", "in-progress", "call-disconnected"].map((s) => [mapExecution(exec(s)).status, mapExecution(exec(s)).rank]),
    [["queued", 1], ["queued", 1], ["queued", 1], ["ringing", 2], ["ringing", 2], ["in_progress", 3], ["ending", 4]],
  );
});

test("maps terminal failures without a report", () => {
  for (const [s, expected] of [
    ["no-answer", "no_answer"],
    ["busy", "no_answer"],
    ["canceled", "failed"],
    ["stopped", "failed"],
    ["failed", "failed"],
    ["error", "failed"],
    ["balance-low", "failed"],
  ] as const) {
    const m = mapExecution(exec(s));
    assert.equal(m.status, expected, s);
    assert.equal(m.rank, 10);
    assert.equal(m.reportState, "not_applicable");
  }
});

test("fixture outcomes map to the right display states", () => {
  const expectations: Record<string, [string, string]> = {
    completed: ["completed", "pending"],
    completed_hindi: ["completed", "pending"],
    urgent: ["partial", "pending"],
    partial: ["partial", "pending"],
    no_answer: ["no_answer", "not_applicable"],
    busy: ["no_answer", "not_applicable"],
    declined: ["declined", "not_applicable"],
    wrong_person: ["wrong_person", "not_applicable"],
    voicemail: ["voicemail", "not_applicable"],
    disconnected: ["disconnected", "not_applicable"],
    failed: ["failed", "not_applicable"],
  };
  for (const [name, fixture] of Object.entries(FIXTURES)) {
    const m = mapExecution({ id: name, ...fixture });
    assert.deepEqual([m.status, m.reportState], expectations[name], name);
  }
});

test("completed call with conversation but no extraction is partial, not lost", () => {
  const m = mapExecution(exec("completed", { conversation_duration: 120, extracted_data: null }));
  assert.equal(m.status, "partial");
  assert.equal(m.reportState, "pending");
});

test("extracted values delivered as JSON strings are understood", () => {
  const m = mapExecution(exec("completed", { extracted_data: { intake: JSON.stringify({ call_outcome: "declined", consent_given: false }) } }));
  assert.equal(m.status, "declined");
});

test("mock executions progress over time and end in the fixture outcome", () => {
  const t0 = 1_766_000_000_000;
  const id = `mock_completed_${t0}_abcdef1234`;
  assert.equal(mockExecutionAt(id, t0 + 500)?.status, "queued");
  assert.equal(mockExecutionAt(id, t0 + 3000)?.status, "ringing");
  assert.equal(mockExecutionAt(id, t0 + 5000)?.status, "in-progress");
  assert.equal(mockExecutionAt(id, t0 + 9500)?.status, "call-disconnected");
  assert.equal(mockExecutionAt(id, t0 + 12000)?.status, "completed");
  assert.equal(mockExecutionAt(`mock_no_answer_${t0}_abcdef1234`, t0 + 8000)?.status, "no-answer");
  assert.equal(mockExecutionAt("not-a-mock", t0), null);
});
