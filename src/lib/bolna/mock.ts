// Stateless mock of the Bolna API. The execution id encodes the scenario and the
// creation time, so status progresses over time without storage (works on serverless).

import { FIXTURES, isMockScenario, type MockScenario } from "./fixtures";
import type { BolnaClient, BolnaExecution, MakeCallRequest, MakeCallResult } from "./types";

const ID_RE = /^mock_([a-z_]+)_(\d{13})_([a-z0-9]{6,})$/;

export function isMockExecutionId(id: string): boolean {
  return id.startsWith("mock_");
}

export function mockExecutionAt(executionId: string, now: number): BolnaExecution | null {
  const m = ID_RE.exec(executionId);
  if (!m || !isMockScenario(m[1]) || m[1] === "submit_timeout") return null;
  const scenario = m[1] as Exclude<MockScenario, "submit_timeout">;
  const created = Number(m[2]);
  const elapsed = now - created;
  const fixture = FIXTURES[scenario];
  const base = { id: executionId, agent_id: "mock-agent", created_at: new Date(created).toISOString() };
  const at = (ms: number) => new Date(created + ms).toISOString();

  // Timeline (ms): queued 0 · ringing 2000 · terminal-without-answer 7000 ·
  // in-progress 4000 · call-disconnected 9000 · completed 11000
  const neverAnswered = ["no-answer", "busy", "failed"].includes(String(fixture.status));
  if (elapsed < 2000) return { ...base, status: "queued", updated_at: at(0) };
  if (elapsed < 4000) return { ...base, status: "ringing", updated_at: at(2000) };
  if (neverAnswered) {
    if (elapsed < 7000) return { ...base, status: "ringing", updated_at: at(2000) };
    return { ...base, ...fixture, updated_at: at(7000) };
  }
  if (elapsed < 9000) return { ...base, status: "in-progress", updated_at: at(4000) };
  if (elapsed < 11000) return { ...base, status: "call-disconnected", updated_at: at(9000) };
  return { ...base, ...fixture, updated_at: at(11000) };
}

export const mockBolna: BolnaClient = {
  async makeCall(req: MakeCallRequest, opts): Promise<MakeCallResult> {
    if (!/^\+[1-9]\d{6,14}$/.test(req.recipient_phone_number)) {
      return { kind: "rejected", httpStatus: 400, message: "recipient_phone_number must be E.164" };
    }
    const scenario: MockScenario = isMockScenario(opts?.mockScenario) ? opts!.mockScenario : "completed";
    if (scenario === "submit_timeout") return { kind: "uncertain", reason: "Simulated timeout waiting for Bolna" };
    const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
    return { kind: "ok", executionId: `mock_${scenario}_${Date.now()}_${rand}` };
  },
  async getExecution(executionId) {
    return mockExecutionAt(executionId, Date.now());
  },
  async listExecutions() {
    // The mock never places a call for an uncertain submission.
    return [];
  },
};
