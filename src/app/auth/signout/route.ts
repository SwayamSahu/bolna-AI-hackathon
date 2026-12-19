import { NextResponse, type NextRequest } from "next/server";
import { publicEnv, trustedOrigins } from "@/lib/env";
import { pickTrustedOrigin } from "@/lib/safe-redirect";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const origin = pickTrustedOrigin(request.nextUrl.origin, trustedOrigins(), new URL(publicEnv().siteUrl).origin);
  return NextResponse.redirect(`${origin}/login`, { status: 303 });
}
