export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "muted";

export type DisplayStatus = { label: string; tone: Tone; active: boolean };

/** Single place that turns call + report state into what the doctor sees. */
export function displayStatus(
  attempt: { status: string; report_state: string },
  report?: { status: string } | null,
): DisplayStatus {
  switch (attempt.status) {
    case "requested":
      return { label: "Requested", tone: "info", active: true };
    case "submit_uncertain":
      return { label: "Confirming with Bolna", tone: "warning", active: true };
    case "queued":
      return { label: "Queued", tone: "info", active: true };
    case "ringing":
      return { label: "Ringing", tone: "info", active: true };
    case "in_progress":
      return { label: "In progress", tone: "info", active: true };
    case "ending":
      return { label: "Finishing call", tone: "info", active: true };
    case "no_answer":
      return { label: "No answer", tone: "warning", active: false };
    case "declined":
      return { label: "Declined", tone: "muted", active: false };
    case "voicemail":
      return { label: "Voicemail", tone: "warning", active: false };
    case "wrong_person":
      return { label: "Wrong person", tone: "warning", active: false };
    case "disconnected":
      return { label: "Disconnected", tone: "warning", active: false };
    case "failed":
      return { label: "Failed", tone: "danger", active: false };
    case "completed":
    case "partial": {
      const partial = attempt.status === "partial" ? " (partial)" : "";
      if (report?.status === "reviewed") return { label: `Reviewed${partial}`, tone: "success", active: false };
      if (report) return { label: `Ready for review${partial}`, tone: "success", active: false };
      if (attempt.report_state === "failed") return { label: "Report failed", tone: "danger", active: false };
      return { label: `Processing report${partial}`, tone: "info", active: true };
    }
    default:
      return { label: attempt.status, tone: "neutral", active: false };
  }
}

export function canRetry(status: string): boolean {
  return ["no_answer", "declined", "voicemail", "wrong_person", "disconnected", "failed", "partial", "completed"].includes(status);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m}m ${s}s` : `${s}s`;
}
