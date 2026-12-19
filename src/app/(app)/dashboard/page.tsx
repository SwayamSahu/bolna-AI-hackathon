import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActiveCallsRefresher } from "@/components/call-poller";
import { Alert, Badge, Card, CardHeader, EmptyState, inputClass, LinkButton, Skeleton } from "@/components/ui";
import { requireClinician } from "@/lib/auth";
import { displayStatus, formatDate, formatDateTime } from "@/lib/display";
import { maskPhone } from "@/lib/phone";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-slate-900">Dashboard</h1>
        <LinkButton href="/patients/new">Add patient</LinkButton>
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2 lg:order-2">
          <Suspense fallback={<ListSkeleton title="Awaiting review" />}>
            <ReviewQueue />
          </Suspense>
          <Suspense fallback={<ListSkeleton title="Recent calls" />}>
            <RecentCalls />
          </Suspense>
        </div>
        <div className="lg:col-span-3 lg:order-1">
          <Suspense fallback={<ListSkeleton title="Patients" />}>
            <Patients searchParams={props.searchParams} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

function ListSkeleton({ title }: { title: string }) {
  return (
    <Card>
      <CardHeader title={title} />
      <div className="space-y-3 p-4" aria-busy="true">
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    </Card>
  );
}

async function ReviewQueue() {
  await requireClinician();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("intake_reports")
    .select("id, priority, is_partial, created_at, patient_id, patients(full_name, appointment_date)")
    .eq("status", "draft")
    .order("priority", { ascending: false }) // 'urgent' > 'routine'
    .order("created_at", { ascending: true })
    .limit(25);

  return (
    <Card>
      <CardHeader title="Awaiting review" subtitle="Urgent first, then oldest" action={data?.length ? <Badge>{data.length}</Badge> : null} />
      {error ? (
        <div className="p-4">
          <Alert tone="danger">Couldn&apos;t load the review queue. Refresh to try again.</Alert>
        </div>
      ) : !data?.length ? (
        <EmptyState title="Nothing to review">New intake reports will appear here.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100">
          {data.map((r) => {
            const p = one(r.patients);
            return (
              <li key={r.id}>
                <Link href={`/patients/${r.patient_id}?tab=reports#report-${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  {r.priority === "urgent" ? <Badge tone="danger">Urgent</Badge> : null}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{p?.full_name ?? "Patient"}</p>
                    <p className="text-xs text-slate-500">
                      Appt {formatDate(p?.appointment_date)} · received {formatDateTime(r.created_at)}
                    </p>
                  </div>
                  {r.is_partial ? <Badge tone="warning">Partial</Badge> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

async function RecentCalls() {
  await requireClinician();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("call_attempts")
    .select("id, status, report_state, created_at, patient_id, attempt_number, patients(full_name), intake_reports(status)")
    .order("created_at", { ascending: false })
    .limit(10);
  const anyActive = (data ?? []).some((c) => displayStatus(c, one(c.intake_reports)).active);

  return (
    <Card>
      <CardHeader title="Recent calls" />
      {anyActive ? <ActiveCallsRefresher attemptIds={(data ?? []).filter((c) => displayStatus(c, one(c.intake_reports)).active).map((c) => c.id)} /> : null}
      {error ? (
        <div className="p-4">
          <Alert tone="danger">Couldn&apos;t load recent calls.</Alert>
        </div>
      ) : !data?.length ? (
        <EmptyState title="No calls yet">Start an intake call from a patient record.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100">
          {data.map((c) => {
            const s = displayStatus(c, one(c.intake_reports));
            return (
              <li key={c.id}>
                <Link href={`/patients/${c.patient_id}?tab=calls`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-slate-900">{one(c.patients)?.full_name ?? "Patient"}</p>
                    <p className="text-xs text-slate-500">
                      Attempt {c.attempt_number} · {formatDateTime(c.created_at)}
                    </p>
                  </div>
                  <Badge tone={s.tone} pulse={s.active}>
                    {s.label}
                  </Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

async function Patients({ searchParams }: { searchParams: PageProps<"/dashboard">["searchParams"] }) {
  await requireClinician();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const supabase = await createClient();
  let query = supabase
    .from("patients")
    .select("id, full_name, phone_e164, appointment_date, visit_reason, updated_at, call_attempts(status, report_state, created_at, intake_reports(status))")
    .order("updated_at", { ascending: false })
    .order("created_at", { referencedTable: "call_attempts", ascending: false })
    .limit(1, { referencedTable: "call_attempts" })
    .limit(50);
  if (q) {
    // Drop PostgREST filter / LIKE metacharacters from user input.
    const safe = q.replace(/[%_\\,()*":.]/g, " ").trim();
    const digits = q.replace(/\D/g, "");
    query = digits.length >= 4 ? query.or(`full_name.ilike.%${safe}%,phone_e164.ilike.%${digits}%`) : query.ilike("full_name", `%${safe}%`);
  }
  const { data, error } = await query;

  return (
    <Card>
      <CardHeader title="Patients" />
      <form className="border-b border-slate-100 p-3" role="search">
        <label htmlFor="q" className="sr-only">
          Search patients
        </label>
        <input id="q" name="q" defaultValue={q} placeholder="Search by name or mobile number" className={inputClass} type="search" />
      </form>
      {error ? (
        <div className="p-4">
          <Alert tone="danger">Couldn&apos;t load patients. Refresh to try again.</Alert>
        </div>
      ) : !data?.length ? (
        q ? (
          <EmptyState title={`No patients match “${q}”`} />
        ) : (
          <EmptyState title="No patients yet" action={<LinkButton href="/patients/new">Add your first patient</LinkButton>}>
            Add a patient, choose intake questions, then start an intake call.
          </EmptyState>
        )
      ) : (
        <ul className="divide-y divide-slate-100">
          {data.map((p) => {
            const last = p.call_attempts?.[0];
            const s = last ? displayStatus(last, one(last.intake_reports)) : null;
            return (
              <li key={p.id}>
                <Link href={`/patients/${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{p.full_name}</p>
                    <p className="truncate text-xs text-slate-500">
                      {maskPhone(p.phone_e164)} · Appt {formatDate(p.appointment_date)}
                      {p.visit_reason ? ` · ${p.visit_reason}` : ""}
                    </p>
                  </div>
                  {s ? (
                    <Badge tone={s.tone} pulse={s.active}>
                      {s.label}
                    </Badge>
                  ) : (
                    <Badge tone="muted">Not called</Badge>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** PostgREST returns to-one embeds as an object, but types may widen to arrays. */
function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}
