import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { hasClinicalContent, readExtracted } from "../src/lib/bolna/extracted";

// Real output of POST /v2/agent/{id}/dispositions/test for a synthetic transcript.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/bolna-extracted-data.json", import.meta.url), "utf8"));

test("reads Bolna's nested category → extraction format", () => {
  const x = readExtracted(fixture);
  assert.equal(x.call_outcome, "completed");
  assert.equal(x.emergency_flag, false);
  assert.equal(x.identity_confirmed, true);
  assert.equal(x.consent_given, true);
  assert.equal(x.language, "en");
  assert.match(x.visit_reason ?? "", /headache/i);
  assert.match(x.allergies ?? "", /penicillin/i);
  assert.equal(x.relevant_history, null, "empty subjective means not reported");
  assert.equal(x.medications.length, 1);
  assert.match(x.medications[0].name, /paracetamol/i);
  assert.ok(x.question_answers.length >= 2);
  assert.equal(x.question_answers[0].status, "answered");
  assert.ok(x.question_answers[0].patient_quote);
  assert.ok(!x.question_answers[0].patient_quote!.endsWith(";"));
  assert.deepEqual(x.priority_flags, []);
  assert.ok(hasClinicalContent(x));
});

test("skipped extractions and emergency answers", () => {
  const r = (objective: string | null, subjective: string | null, status = "completed") => ({ objective, subjective, status });
  const x = readExtracted({
    "Clinic Intake": {
      call_outcome: r("partial", null),
      emergency_flag: r("Yes", null),
      emergency_details: r(null, "Crushing chest pain since this morning."),
      priority_flags: r(null, "Chest pain; Short of breath"),
      allergies: r(null, "never asked", "skipped"),
      question_answers: r(null, "Q: Any allergies? || A: skipped || QUOTE: \nQ: Medicines? || A: unclear"),
    },
  });
  assert.equal(x.call_outcome, "partial");
  assert.equal(x.interrupted, true);
  assert.equal(x.emergency_flag, true);
  assert.equal(x.allergies, null);
  assert.equal(x.priority_flags.length, 2);
  assert.deepEqual(x.question_answers.map((a) => a.status), ["skipped", "unclear"]);
});
