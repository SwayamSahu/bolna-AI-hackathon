import "server-only";
import { bolnaMode } from "@/lib/env";
import { liveBolna } from "./live";
import { isMockExecutionId, mockBolna } from "./mock";
import type { BolnaClient } from "./types";

/** Client for placing new calls, chosen by BOLNA_MODE (previews are forced to mock). */
export function bolnaForNewCall(): BolnaClient {
  return bolnaMode() === "live" ? liveBolna : mockBolna;
}

/** Client for reading an existing execution: mock ids never reach the live API. */
export function bolnaForExecution(executionId: string): BolnaClient {
  return isMockExecutionId(executionId) ? mockBolna : liveBolna;
}

export { isMockExecutionId };
