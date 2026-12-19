import "server-only";
import { trustedOrigins } from "@/lib/env";

/**
 * Rejects cross-site state-changing requests to cookie-authenticated JSON routes.
 * (Server Actions get the equivalent check from Next.js.)
 */
export function sameOriginRequest(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  const self = new URL(req.url).origin;
  return origin === self || trustedOrigins().includes(origin);
}
