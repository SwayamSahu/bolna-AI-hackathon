import { NextResponse, type NextRequest } from "next/server";
import { publicEnv, trustedOrigins } from "@/lib/env";
import { pickTrustedOrigin, safeNextPath } from "@/lib/safe-redirect";
import { createClient } from "@/lib/supabase/server";

/** PKCE code exchange. Redirects only to a relative path on a trusted app origin. */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const origin = pickTrustedOrigin(request.nextUrl.origin, trustedOrigins(), new URL(publicEnv().siteUrl).origin);
  const next = safeNextPath(searchParams.get("next"));
  const code = searchParams.get("code");

  if (!code) return NextResponse.redirect(`${origin}/login?error=missing_code`);

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(`${origin}/login?error=auth`);

  return NextResponse.redirect(`${origin}${next}`);
}
