import Link from "next/link";
import { Suspense } from "react";
import { PageSkeleton, Skeleton } from "@/components/ui";
import { NavLinks } from "@/components/nav-links";
import { requireClinician } from "@/lib/auth";
import { bolnaMode } from "@/lib/env";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-2.5">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold text-slate-900">
            <span className="grid size-7 place-items-center rounded-md bg-teal-700 text-xs font-bold text-white" aria-hidden>
              CI
            </span>
            <span className="hidden sm:inline">Clinic Intake</span>
          </Link>
          <NavLinks />
          <div className="ml-auto flex items-center gap-3">
            <Suspense fallback={<Skeleton className="h-6 w-32" />}>
              <UserMenu />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Suspense fallback={<PageSkeleton />}>
          <Gate>{children}</Gate>
        </Suspense>
      </main>
    </div>
  );
}

/** Server-side gate: no page content renders without an active clinician record. */
async function Gate({ children }: { children: React.ReactNode }) {
  await requireClinician();
  return <>{children}</>;
}

async function UserMenu() {
  const clinician = await requireClinician();
  const mode = bolnaMode();
  return (
    <>
      {mode === "mock" ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900" title="Calls are simulated. No phone calls are placed.">
          Mock calls
        </span>
      ) : null}
      <span className="hidden max-w-48 truncate text-sm text-slate-600 md:inline">{clinician.full_name ?? clinician.email}</span>
      <form action="/auth/signout" method="post">
        <button className="rounded-md px-2 py-1 text-sm text-slate-600 hover:bg-slate-100">Sign out</button>
      </form>
    </>
  );
}
