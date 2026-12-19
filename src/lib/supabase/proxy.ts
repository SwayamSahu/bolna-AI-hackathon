import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** Bolna calls these itself; they never get the demo session. */
const NO_SESSION_PATHS = ["/api/webhooks/"];
/** Old entry points that now go straight to the dashboard. */
const TO_DASHBOARD = new Set(["/", "/login", "/no-access"]);

/**
 * Demo mode: there is no login screen. A visitor without a session is signed in
 * automatically as the demo clinician (DEMO_CLINICIAN_EMAIL / DEMO_CLINICIAN_PASSWORD,
 * server-only), so RLS and per-clinician ownership still apply underneath.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });

  const path = request.nextUrl.pathname;
  if (NO_SESSION_PATHS.some((p) => path.startsWith(p))) return response;

  // getClaims() validates the JWT (signature/expiry); do not trust getSession() here.
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) {
    const email = process.env.DEMO_CLINICIAN_EMAIL;
    const password = process.env.DEMO_CLINICIAN_PASSWORD;
    const { error } = email && password ? await supabase.auth.signInWithPassword({ email, password }) : { error: true };
    if (error) {
      return new NextResponse(
        "Demo sign-in failed. Set DEMO_CLINICIAN_EMAIL and DEMO_CLINICIAN_PASSWORD and create that account with `npm run clinician:create`.",
        { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } },
      );
    }
  }

  if (TO_DASHBOARD.has(path)) {
    const dashboard = request.nextUrl.clone();
    dashboard.pathname = "/dashboard";
    dashboard.search = "";
    const redirect = NextResponse.redirect(dashboard);
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }
  return response;
}
