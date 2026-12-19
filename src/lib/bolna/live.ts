import "server-only";
import { serverEnv } from "@/lib/env";
import { errorMessage } from "@/lib/log";
import type { BolnaClient, BolnaExecution, MakeCallRequest, MakeCallResult } from "./types";

const SUBMIT_TIMEOUT_MS = 15_000;
const READ_TIMEOUT_MS = 10_000;

function headers() {
  const { bolnaApiKey } = serverEnv();
  if (!bolnaApiKey) throw new Error("BOLNA_API_KEY is not configured");
  return { Authorization: `Bearer ${bolnaApiKey}`, "Content-Type": "application/json" };
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

export const liveBolna: BolnaClient = {
  async makeCall(req: MakeCallRequest): Promise<MakeCallResult> {
    const { bolnaApiBase } = serverEnv();
    let res: Response;
    try {
      res = await fetchWithTimeout(`${bolnaApiBase}/call`, { method: "POST", headers: headers(), body: JSON.stringify(req) }, SUBMIT_TIMEOUT_MS);
    } catch (err) {
      // Timeout or network failure: the call may or may not have been placed.
      return { kind: "uncertain", reason: errorMessage(err) };
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      /* non-JSON */
    }
    if (res.ok) {
      const id = typeof body.execution_id === "string" ? body.execution_id : null;
      return id ? { kind: "ok", executionId: id } : { kind: "uncertain", reason: "Bolna accepted the request without an execution_id" };
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 408) {
      const message = typeof body.message === "string" ? body.message : `HTTP ${res.status}`;
      return { kind: "rejected", httpStatus: res.status, message: errorMessage(message) };
    }
    return { kind: "uncertain", reason: `Bolna responded HTTP ${res.status}` };
  },

  async getExecution(executionId: string): Promise<BolnaExecution | null> {
    const { bolnaApiBase } = serverEnv();
    const res = await fetchWithTimeout(`${bolnaApiBase}/executions/${encodeURIComponent(executionId)}`, { headers: headers() }, READ_TIMEOUT_MS);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Bolna get execution failed: HTTP ${res.status}`);
    return (await res.json()) as BolnaExecution;
  },

  async listExecutions(from: Date, to: Date): Promise<BolnaExecution[]> {
    const { bolnaApiBase, bolnaAgentId } = serverEnv();
    const out: BolnaExecution[] = [];
    for (let page = 1; page <= 5; page++) {
      const qs = new URLSearchParams({
        from: from.toISOString(),
        to: to.toISOString(),
        page_number: String(page),
        page_size: "50",
        call_type: "outbound",
      });
      const res = await fetchWithTimeout(`${bolnaApiBase}/v2/agent/${bolnaAgentId}/executions?${qs}`, { headers: headers() }, READ_TIMEOUT_MS);
      if (!res.ok) throw new Error(`Bolna list executions failed: HTTP ${res.status}`);
      const body = (await res.json()) as { data?: BolnaExecution[]; has_more?: boolean };
      out.push(...(body.data ?? []));
      if (!body.has_more) break;
    }
    return out;
  },
};
