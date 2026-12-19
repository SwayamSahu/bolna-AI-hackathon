import { hasClinicalContent, readExtracted } from "./extracted";
import type { BolnaExecution } from "./types";

export type CallStatus =
  | "requested"
  | "submit_uncertain"
  | "queued"
  | "ringing"
  | "in_progress"
  | "ending"
  | "completed"
  | "partial"
  | "no_answer"
  | "declined"
  | "voicemail"
  | "wrong_person"
  | "disconnected"
  | "failed";

export const ACTIVE_STATUSES: CallStatus[] = ["requested", "submit_uncertain", "queued", "ringing", "in_progress", "ending"];
export const TERMINAL_RANK = 10;

export type MappedStatus = {
  status: CallStatus;
  rank: number;
  detail: string | null;
  /** For terminal states: whether a clinical report should be generated. */
  reportState: "pending" | "not_applicable" | null;
};

/**
 * Maps an authoritative Bolna execution to an app call state.
 * Bolna lifecycle: scheduled → queued → initiated/ringing → in-progress →
 * call-disconnected (line dropped, data not final) → completed, or a terminal
 * failure: busy, no-answer, canceled, stopped, failed, error, balance-low.
 */
export function mapExecution(exec: BolnaExecution): MappedStatus {
  const s = String(exec.status ?? "").toLowerCase();
  switch (s) {
    case "scheduled":
    case "queued":
    case "rescheduled":
      return { status: "queued", rank: 1, detail: null, reportState: null };
    case "initiated":
    case "ringing":
      return { status: "ringing", rank: 2, detail: null, reportState: null };
    case "in-progress":
      return { status: "in_progress", rank: 3, detail: null, reportState: null };
    case "call-disconnected":
      return { status: "ending", rank: 4, detail: "Call ended, waiting for final data", reportState: null };
    case "no-answer":
      return terminal("no_answer", "Patient did not answer");
    case "busy":
      return terminal("no_answer", "Line was busy");
    case "canceled":
    case "stopped":
      return terminal("failed", "Call was cancelled before it connected");
    case "balance-low":
      return terminal("failed", "Bolna account balance is low");
    case "failed":
    case "error":
      return terminal("failed", "Bolna could not place the call");
    case "completed":
      return mapCompleted(exec);
    default:
      // Unknown status: do not regress anything, treat as in progress at lowest rank.
      return { status: "queued", rank: 1, detail: `Unrecognised Bolna status`, reportState: null };
  }
}

function terminal(status: CallStatus, detail: string | null, reportState: MappedStatus["reportState"] = "not_applicable"): MappedStatus {
  return { status, rank: TERMINAL_RANK, detail, reportState };
}

function mapCompleted(exec: BolnaExecution): MappedStatus {
  const term = String(exec.termination_reason ?? "").toLowerCase();
  if (exec.answered_by_voice_mail || term.includes("voicemail")) {
    return terminal("voicemail", "Voicemail answered; no medical details were shared");
  }
  const x = readExtracted(exec.extracted_data);
  if (x.call_outcome === "voicemail") return terminal("voicemail", "Voicemail answered; no medical details were shared");
  if (x.call_outcome === "wrong_person" || x.identity_confirmed === false) {
    return terminal("wrong_person", "Someone other than the patient answered; no medical details were shared");
  }
  if (x.call_outcome === "declined" || x.consent_given === false) {
    return terminal("declined", "Patient declined the intake call");
  }
  if (!exec.extracted_data && Number(exec.conversation_duration ?? 0) > 20) {
    // Conversation happened but the agent returned no extraction (misconfiguration or delay).
    return terminal("partial", "No structured extraction was returned; review carefully", "pending");
  }
  const clinical = hasClinicalContent(x);
  if (x.call_outcome === "completed" && !x.interrupted) {
    return terminal("completed", null, "pending");
  }
  if (clinical) {
    return terminal("partial", "Interview ended before all questions were covered", "pending");
  }
  return terminal("disconnected", "Call disconnected before the intake began");
}
