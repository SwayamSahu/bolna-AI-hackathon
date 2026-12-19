import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv, serverEnv } from "@/lib/env";

/**
 * Privileged client (bypasses RLS). Use ONLY for trusted server paths:
 * verified Bolna callbacks, call status reconciliation and report generation,
 * always after ownership has been established.
 */
export function createAdminClient() {
  const { supabaseUrl } = publicEnv();
  const { supabaseSecretKey } = serverEnv();
  return createClient(supabaseUrl, supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
