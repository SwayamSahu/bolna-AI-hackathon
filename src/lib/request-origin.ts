import "server-only";
import { headers } from "next/headers";
import { publicEnv, trustedOrigins } from "@/lib/env";
import { pickTrustedOrigin } from "@/lib/safe-redirect";

/** The current request's origin if it is a trusted app URL, else the configured site URL. */
export async function trustedRequestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const fallback = new URL(publicEnv().siteUrl).origin;
  return pickTrustedOrigin(`${proto}://${host}`, trustedOrigins(), fallback);
}
