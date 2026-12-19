/**
 * Returns a same-site relative path, or the fallback. Rejects absolute URLs,
 * protocol-relative URLs ("//evil"), backslash tricks and control characters.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  // Control characters (incl. tab/newline) can turn "/\t/evil.com" into a protocol-relative URL.
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    const parsed = new URL(next, "http://internal.invalid");
    if (parsed.origin !== "http://internal.invalid") return fallback;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return fallback;
  }
}

/** Picks the request origin only when it is in the trusted list. */
export function pickTrustedOrigin(requestOrigin: string, trusted: string[], fallback: string): string {
  return trusted.includes(requestOrigin) ? requestOrigin : fallback;
}
