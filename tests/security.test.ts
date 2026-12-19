import assert from "node:assert/strict";
import { test } from "node:test";
import { findIntakeRef } from "../src/lib/bolna/user-data";
import { redact } from "../src/lib/log";
import { normalizePhone } from "../src/lib/phone";
import { sanitizeQuestions } from "../src/lib/questions";
import { pickTrustedOrigin, safeNextPath } from "../src/lib/safe-redirect";

test("safeNextPath only allows same-site relative paths", () => {
  assert.equal(safeNextPath("/patients/abc?tab=reports"), "/patients/abc?tab=reports");
  for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)", "", null, undefined]) {
    assert.equal(safeNextPath(bad as string), "/dashboard", String(bad));
  }
});

test("pickTrustedOrigin falls back for untrusted origins", () => {
  const trusted = ["https://clinic.example", "http://localhost:3000"];
  assert.equal(pickTrustedOrigin("https://clinic.example", trusted, "https://clinic.example"), "https://clinic.example");
  assert.equal(pickTrustedOrigin("https://evil.test", trusted, "https://clinic.example"), "https://clinic.example");
});

test("phone numbers normalise to E.164 with India as default", () => {
  assert.deepEqual(normalizePhone("98765 43210"), { ok: true, e164: "+919876543210" });
  assert.deepEqual(normalizePhone("+44 7911 123456", "IN"), { ok: true, e164: "+447911123456" });
  // Pasted and prefixed forms of the same Indian mobile.
  for (const v of ["+91 98765 43210", "919876543210", "09876543210", "0091 98765-43210", "98765.43210"]) {
    assert.deepEqual(normalizePhone(v), { ok: true, e164: "+919876543210" }, v);
  }
  assert.equal(normalizePhone("011 2345 6789").ok, false, "Indian landline is not a mobile");
  assert.equal(normalizePhone("98765 4321").ok, false, "9 digits");
  assert.equal(normalizePhone("98765abc10").ok, false);
  assert.deepEqual(normalizePhone("(201) 555-0123", "US"), { ok: true, e164: "+12015550123" });
  assert.equal(normalizePhone("12345").ok, false);
  assert.equal(normalizePhone("").ok, false);
});

test("logger redacts patient data and phone numbers", () => {
  const out = redact({ attemptId: "a1", patient_name: "Asha", phone_e164: "+919876543210", error: "dial +91 98765 43210 failed", transcript: "user: hi" });
  assert.equal(out.attemptId, "a1");
  assert.equal(out.patient_name, "[redacted]");
  assert.equal(out.phone_e164, "[redacted]");
  assert.equal(out.transcript, "[redacted]");
  assert.equal(out.error, "dial [redacted-number] failed");
});

test("intake_ref is found in an opaque context object (undocumented shape)", () => {
  assert.equal(findIntakeRef({ recipient_data: { intake_ref: "abc" } }), "abc");
  assert.equal(findIntakeRef({ user_data: JSON.stringify({ intake_ref: "def" }) }), "def");
  assert.equal(findIntakeRef({ other: 1 }), null);
});

test("questions from untrusted input are cleaned and capped", () => {
  const q = sanitizeQuestions([{ id: "a b<script>", text: "  Hello?  " }, { id: "a", text: "" }, { text: "x".repeat(500) }, "junk", null]);
  assert.equal(q.length, 2);
  assert.equal(q[0].id, "abscript");
  assert.equal(q[0].text, "Hello?");
  assert.equal(q[1].text.length, 300);
});
