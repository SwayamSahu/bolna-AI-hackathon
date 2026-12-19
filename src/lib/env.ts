// Central, typed access to configuration. Server-only values are read lazily so that
// importing this module in a client bundle never exposes them.

export const DEFAULT_AGENT_ID = "55104447-5665-4a7d-9581-d341f90aaf11";

export function publicEnv() {
  return {
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
    supabaseUrl: required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabaseKey: required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ),
  };
}

export type BolnaMode = "mock" | "live";

/** Previews always use mock calls unless explicitly overridden. */
export function bolnaMode(): BolnaMode {
  // Tolerate pasted values such as "live ", "Live" or "\"live\"".
  const raw = (process.env.BOLNA_MODE ?? "").trim().replace(/^["']|["']$/g, "").toLowerCase();
  const configured = raw === "live" ? "live" : "mock";
  if (process.env.VERCEL_ENV === "preview" && process.env.ALLOW_LIVE_CALLS_IN_PREVIEW !== "true") {
    return "mock";
  }
  return configured;
}

export function serverEnv() {
  return {
    supabaseSecretKey: required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY),
    bolnaApiKey: process.env.BOLNA_API_KEY ?? "",
    bolnaAgentId: process.env.BOLNA_AGENT_ID || DEFAULT_AGENT_ID,
    bolnaApiBase: process.env.BOLNA_API_BASE || "https://api.bolna.ai",
    bolnaFromNumber: process.env.BOLNA_FROM_NUMBER || undefined,
    bolnaWebhookSecret: process.env.BOLNA_WEBHOOK_SECRET || "",
    retainRecordings: process.env.RETAIN_RECORDINGS === "true",
  };
}

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return value;
}

/**
 * Origins the app may redirect to after OAuth. Built from server configuration only,
 * never from request input.
 */
export function trustedOrigins(): string[] {
  const origins = new Set<string>();
  const add = (u?: string) => {
    if (!u) return;
    try {
      origins.add(new URL(u).origin);
    } catch {
      /* ignore malformed */
    }
  };
  add(process.env.NEXT_PUBLIC_SITE_URL);
  if (process.env.NODE_ENV !== "production") add("http://localhost:3000");
  if (process.env.VERCEL_URL) add(`https://${process.env.VERCEL_URL}`);
  if (process.env.VERCEL_BRANCH_URL) add(`https://${process.env.VERCEL_BRANCH_URL}`);
  for (const extra of (process.env.ADDITIONAL_TRUSTED_ORIGINS ?? "").split(",")) add(extra.trim());
  return [...origins];
}
