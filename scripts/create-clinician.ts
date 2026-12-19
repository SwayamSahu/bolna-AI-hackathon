/**
 * Create (or re-activate) a clinician account. Runs server-side with the Supabase secret key;
 * there is no public sign-up in the app.
 *
 *   npm run clinician:create -- doctor@example.com "a-strong-password" "Dr. Priya Rao" "Rao Family Clinic"
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY from .env.local.
 */
import { createClient } from "@supabase/supabase-js";

async function main() {
  const [email, password, fullName = null, clinicName = "Our clinic"] = process.argv.slice(2);
  if (!email || !password) {
    console.error('Usage: npm run clinician:create -- <email> <password> ["Full name"] ["Clinic name"]');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Use a password of at least 8 characters.");
    process.exit(1);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set (see .env.local).");
    process.exit(1);
  }
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

  let userId: string | null = null;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.data.user) {
    userId = created.data.user.id;
  } else {
    // Already registered: find the user and reset the password.
    for (let page = 1; !userId && page <= 50; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw error;
      userId = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())?.id ?? null;
      if (data.users.length < 200) break;
    }
    if (!userId) throw created.error ?? new Error("Could not create or find the user.");
    const upd = await admin.auth.admin.updateUserById(userId, { password, email_confirm: true });
    if (upd.error) throw upd.error;
  }

  const { error } = await admin
    .from("clinicians")
    .upsert({ id: userId, email, full_name: fullName, clinic_name: clinicName, active: true }, { onConflict: "id" });
  if (error) throw error;
  console.log(`Clinician ready: ${email}. Sign in at /login.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
