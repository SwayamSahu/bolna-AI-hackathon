// Shapes from Bolna's documented API (Get Execution / Make Call), Dec 2026:
//   POST https://api.bolna.ai/call            -> { message, status: "queued", execution_id }
//   GET  https://api.bolna.ai/executions/{id} -> BolnaExecution
//   GET  https://api.bolna.ai/v2/agent/{agent_id}/executions?from&to&page_number&page_size

export const BOLNA_STATUSES = [
  "scheduled",
  "queued",
  "rescheduled",
  "initiated",
  "ringing",
  "in-progress",
  "call-disconnected",
  "completed",
  "balance-low",
  "busy",
  "no-answer",
  "canceled",
  "failed",
  "stopped",
  "error",
] as const;
export type BolnaStatus = (typeof BOLNA_STATUSES)[number];

export type BolnaExecution = {
  id: string;
  agent_id?: string;
  status: BolnaStatus | string;
  termination_reason?: string | null;
  error_message?: string | null;
  answered_by_voice_mail?: boolean | null;
  conversation_duration?: number | null;
  transcript?: string | null;
  summary?: string | null;
  extracted_data?: Record<string, unknown> | null;
  telephony_data?: {
    duration?: string | number | null;
    to_number?: string | null;
    from_number?: string | null;
    recording_url?: string | null;
    hangup_by?: string | null;
    hangup_reason?: string | null;
    call_type?: string | null;
  } | null;
  context_details?: unknown;
  created_at?: string | null;
  updated_at?: string | null;
};

export type MakeCallRequest = {
  agent_id: string;
  recipient_phone_number: string;
  from_phone_number?: string;
  user_data: BolnaUserData;
};

/** Per-call variables, referenced in the agent prompt as {variable_name}. */
export type BolnaUserData = {
  patient_name: string;
  clinic_name: string;
  doctor_name: string;
  appointment_date: string;
  preferred_language: string;
  intake_questions: string;
  recording_notice: string;
  emergency_guidance: string;
  intake_ref: string;
  timezone: string;
};

export type MakeCallResult =
  | { kind: "ok"; executionId: string }
  /** Bolna definitively did not place the call (4xx). Safe to retry. */
  | { kind: "rejected"; httpStatus: number; message: string }
  /** We cannot tell whether a call was placed (timeout, network, 5xx). Must reconcile. */
  | { kind: "uncertain"; reason: string };

export interface BolnaClient {
  makeCall(req: MakeCallRequest, opts?: { mockScenario?: string }): Promise<MakeCallResult>;
  /** Returns null when Bolna reports the execution does not exist. Throws on transport errors. */
  getExecution(executionId: string): Promise<BolnaExecution | null>;
  /** Executions for the agent created in [from, to] (max 7 days). */
  listExecutions(from: Date, to: Date): Promise<BolnaExecution[]>;
}
