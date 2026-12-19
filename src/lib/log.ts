// Structured logger that never prints patient data. Log ids and states only.
// Values under sensitive keys are dropped, and phone-number-like strings are masked.

const SENSITIVE_KEYS = /name|phone|number|transcript|summary|notes|answer|text|email|extracted|recording|user_data|context|question|quote/i;
const PHONE_LIKE = /\+?\d[\d\s-]{7,}\d/g;

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 3) return "[depth]";
  if (typeof value === "string") return value.replace(PHONE_LIKE, "[redacted-number]").slice(0, 300);
  if (Array.isArray(value)) return `[array:${value.length}]`;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEYS.test(k) ? "[redacted]" : scrub(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function redact(fields: Record<string, unknown>): Record<string, unknown> {
  return scrub(fields) as Record<string, unknown>;
}

function emit(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ level, event, ...redact(fields), at: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const log = {
  info: (event: string, fields?: Record<string, unknown>) => emit("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => emit("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => emit("error", event, fields),
};

/** Error message safe for logs: strips anything that looks like a phone number. */
export function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(PHONE_LIKE, "[redacted-number]").slice(0, 300);
}
