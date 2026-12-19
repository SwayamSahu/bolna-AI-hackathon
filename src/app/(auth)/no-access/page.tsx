import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { getClinician } from "@/lib/auth";

export const metadata: Metadata = { title: "Access pending" };

export default function NoAccessPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">Your account isn&apos;t activated yet</h1>
        <Suspense fallback={<Skeleton className="mt-3 h-16 w-full" />}>
          <Details />
        </Suspense>
        <form action="/auth/signout" method="post" className="mt-6">
          <button className="text-sm font-medium text-teal-700 hover:underline">Sign out and use another account</button>
        </form>
      </div>
    </main>
  );
}

async function Details() {
  const result = await getClinician();
  if (result.kind === "anonymous") redirect("/login");
  if (result.kind === "ok") redirect("/dashboard");
  return (
    <p className="mt-3 text-sm leading-relaxed text-slate-600">
      You&apos;re signed in{result.email ? <> as <strong>{result.email}</strong></> : null}, but no active clinician record exists for this account. Ask your clinic administrator to provision you. Access can&apos;t be requested or granted from inside the app.
    </p>
  );
}
