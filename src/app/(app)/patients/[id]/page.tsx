import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MarkNotPlacedButton, RetryReportButton } from "@/components/attempt-actions";
import { ActiveCallsRefresher } from "@/components/call-poller";
import { ReportReview, type ReportRow } from "@/components/report-review";
import { StartCallDialog } from "@/components/start-call-dialog";
import { Alert, Badge, Card, CardHeader, cx, EmptyState, LinkButton, PageSkeleton } from "@/components/ui";
import { requireClinician } from "@/lib/auth";
import { MOCK_SCENARIOS } from "@/lib/bolna/fixtures";
import { displayStatus, formatDate, formatDateTime, formatDuration } from "@/lib/display";
import { bolnaMode } from "@/lib/env";
import { formatPhone } from "@/lib/phone";
import { sanitizeQuestions } from "@/lib/questions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Patient" };

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "calls", label: "Call history" },
  { id: "reports", label: "Reports" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function PatientPage(props: PageProps<"/patients/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PatientDetail params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

type Attempt = {
  id: string;
  attempt_number: number;
  status: string;
  status_detail: string | null;
  report_state: string;
  report_error: string | null;
  phone_e164: string;
  questions_snapshot: unknown;
  created_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  mock_scenario: string | null;
  submit_error: string | null;
};

async function PatientDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireClinician();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tab: TabId = TABS.some((t) => t.id === sp.tab) ? (sp.tab as TabId) : "overview";

  const supabase = await createClient();
  const [patientRes, attemptsRes, reportsRes] = await Promise.all([
    supabase
      .from("patients")
      .select("id, full_name, phone_e164, age, preferred_language, appointment_date, visit_reason, clinician_notes, questions, created_at")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("call_attempts")
      .select("id, attempt_number, status, status_detail, report_state, report_error, phone_e164, questions_snapshot, created_at, ended_at, duration_seconds, mock_scenario, submit_error")
      .eq("patient_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("intake_reports")
      .select("id, call_attempt_id, status, priority, is_partial, ai_draft, edited_summary, flag_reviews, protocol_reviews, clinician_decisions, clinician_plan, reviewed_at, created_at")
      .eq("patient_id", id)
      .order("created_at", { ascending: false }),
  ]);

  const patient = patientRes.data;
  if (!patient) notFound();
  if (attemptsRes.error || reportsRes.error) {
    return <Alert tone="danger">Couldn&apos;t load this patient&apos;s calls or reports. Refresh to try again.</Alert>;
  }

  const attempts = (attemptsRes.data ?? []) as Attempt[];
  const reportsByAttempt = new Map((reportsRes.data ?? []).map((r) => [r.call_attempt_id, r]));
  const attemptNumber = new Map(attempts.map((a) => [a.id, a.attempt_number]));
  const reports: ReportRow[] = (reportsRes.data ?? []).map((r) => ({ ...r, attempt_number: attemptNumber.get(r.call_attempt_id) ?? null }) as ReportRow);
  const questions = sanitizeQuestions(patient.questions);
  const latest = attempts[0];
  const latestStatus = latest ? displayStatus(latest, reportsByAttempt.get(latest.id)) : null;
  const activeIds = attempts.filter((a) => displayStatus(a, reportsByAttempt.get(a.id)).active).map((a) => a.id);
  const pendingReviews = reports.filter((r) => r.status === "draft").length;
  const mockMode = bolnaMode() === "mock";

  return (
    <div className="space-y-5">
      {sp.saved ? <Alert tone="success">Patient saved. Start the intake call when you&apos;re ready.</Alert> : null}
      {sp.call === "started" ? <Alert tone="success">Patient saved and the intake call is being placed. Status updates below; the report appears when the call ends.</Alert> : null}
      {typeof sp.call_error === "string" ? (
        <Alert tone="danger">Patient saved, but the call couldn&apos;t start: {sp.call_error.slice(0, 300)}</Alert>
      ) : null}
      {activeIds.length ? <ActiveCallsRefresher attemptIds={activeIds} /> : null}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/dashboard" className="text-xs text-slate-500 hover:underline">
            ← Dashboard
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-slate-900">{patient.full_name}</h1>
          <p className="mt-0.5 text-sm text-slate-600">
            <span className="font-mono">{formatPhone(patient.phone_e164)}</span>
            {patient.age != null ? ` · ${patient.age} yrs` : ""} · {patient.preferred_language === "hi" ? "Hindi" : "English"} · Appt {formatDate(patient.appointment_date)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {latestStatus ? (
            <Badge tone={latestStatus.tone} pulse={latestStatus.active}>
              {latestStatus.label}
            </Badge>
          ) : null}
          <LinkButton variant="secondary" href={`/patients/${patient.id}/edit`}>
            Edit
          </LinkButton>
        </div>
      </div>

      <nav className="flex gap-1 border-b border-slate-200" aria-label="Patient sections">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/patients/${patient.id}?tab=${t.id}`}
            aria-current={tab === t.id ? "page" : undefined}
            className={cx("-mb-px border-b-2 px-3 py-2 text-sm", tab === t.id ? "border-teal-700 font-medium text-slate-900" : "border-transparent text-slate-600 hover:text-slate-900")}
          >
            {t.label}
            {t.id === "calls" && attempts.length ? <span className="ml-1 text-xs text-slate-400">{attempts.length}</span> : null}
            {t.id === "reports" && pendingReviews ? <span className="ml-1 rounded-full bg-teal-700 px-1.5 text-xs text-white">{pendingReviews}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "overview" ? (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <Card>
              <CardHeader title="Intake call" subtitle={latest ? `Last attempt ${formatDateTime(latest.created_at)}` : "No calls yet"} />
              <div className="space-y-3 p-4">
                {latest && latestStatus ? <LatestCallSummary attempt={latest} label={latestStatus.label} hasReport={reportsByAttempt.has(latest.id)} patientId={patient.id} /> : null}
                <StartCallDialog
                  patientId={patient.id}
                  patientName={patient.full_name}
                  phoneDisplay={formatPhone(patient.phone_e164)}
                  questions={questions}
                  mockMode={mockMode}
                  scenarios={MOCK_SCENARIOS}
                  label={latest ? "Retry intake call" : "Start intake call"}
                  disabledReason={
                    activeIds.length ? "A call is in progress or awaiting confirmation." : questions.length === 0 ? "Add at least one question first." : null
                  }
                />
              </div>
            </Card>
            <Card>
              <CardHeader title={`Questions for this patient (${questions.length})`} action={<Link href={`/patients/${patient.id}/edit`} className="text-xs font-medium text-teal-700 hover:underline">Edit</Link>} />
              {questions.length ? (
                <ol className="list-decimal space-y-1.5 py-3 pl-9 pr-4 text-sm text-slate-800">
                  {questions.map((q) => (
                    <li key={q.id}>{q.text}</li>
                  ))}
                </ol>
              ) : (
                <EmptyState title="No questions">Edit the patient to add intake questions.</EmptyState>
              )}
            </Card>
          </div>
          <div className="space-y-5">
            <Card>
              <CardHeader title="Details" />
              <dl className="space-y-2 p-4 text-sm">
                <Detail label="Reason for visit" value={patient.visit_reason} />
                <Detail label="Appointment" value={patient.appointment_date ? formatDate(patient.appointment_date) : null} />
                <Detail label="Added" value={formatDateTime(patient.created_at)} />
              </dl>
            </Card>
            <Card>
              <CardHeader title="Private clinician notes" subtitle="Never shared with the voice agent or patient" />
              <p className="whitespace-pre-wrap p-4 text-sm text-slate-800">{patient.clinician_notes || <span className="italic text-slate-400">None</span>}</p>
            </Card>
          </div>
        </div>
      ) : null}

      {tab === "calls" ? (
        <Card>
          <CardHeader title="Call history" subtitle="Every attempt keeps the questions it was started with" />
          {attempts.length === 0 ? (
            <EmptyState title="No calls yet" action={<LinkButton href={`/patients/${patient.id}`}>Go to overview</LinkButton>}>
              Start an intake call from the Overview tab.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {attempts.map((a) => (
                <AttemptRowView key={a.id} attempt={a} report={reportsByAttempt.get(a.id)} patientId={patient.id} />
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {tab === "reports" ? (
        reports.length === 0 ? (
          <Card>
            <EmptyState title="No reports yet">Reports appear here after a completed or partial intake call. No report is created for no-answer, voicemail or declined calls.</EmptyState>
          </Card>
        ) : (
          <div className="space-y-5">
            {reports
              .sort((a, b) => (a.status === b.status ? 0 : a.status === "draft" ? -1 : 1))
              .map((r) => (
                <ReportReview key={r.id} report={r} />
              ))}
          </div>
        )
      ) : null}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-slate-900">{value || <span className="italic text-slate-400">Not provided</span>}</dd>
    </div>
  );
}

function LatestCallSummary({ attempt, label, hasReport, patientId }: { attempt: Attempt; label: string; hasReport: boolean; patientId: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 text-sm">
      <p className="font-medium text-slate-900">
        Attempt {attempt.attempt_number}: {label}
      </p>
      {attempt.status_detail ? <p className="mt-0.5 text-slate-600">{attempt.status_detail}</p> : null}
      {hasReport ? (
        <Link href={`/patients/${patientId}?tab=reports`} className="mt-1 inline-block font-medium text-teal-700 hover:underline">
          Open report →
        </Link>
      ) : null}
    </div>
  );
}

function AttemptRowView({ attempt, report, patientId }: { attempt: Attempt; report?: { id: string; status: string }; patientId: string }) {
  const s = displayStatus(attempt, report);
  const snapshot = sanitizeQuestions(attempt.questions_snapshot);
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-slate-900">Attempt {attempt.attempt_number}</span>
        <Badge tone={s.tone} pulse={s.active}>
          {s.label}
        </Badge>
        {attempt.mock_scenario ? <Badge tone="muted">mock</Badge> : null}
        <span className="ml-auto text-xs text-slate-500">
          {formatDateTime(attempt.created_at)} · {formatDuration(attempt.duration_seconds)}
        </span>
      </div>
      {attempt.status_detail ? <p className="text-sm text-slate-600">{attempt.status_detail}</p> : null}
      {attempt.status === "failed" && attempt.submit_error ? <p className="text-xs text-red-700">{attempt.submit_error}</p> : null}
      {attempt.status === "submit_uncertain" ? (
        <div className="space-y-2">
          <Alert tone="warning">
            We couldn&apos;t confirm whether Bolna placed this call. New calls are blocked until it&apos;s resolved so the patient isn&apos;t called twice. This usually resolves on its own within a few minutes.
          </Alert>
          <MarkNotPlacedButton attemptId={attempt.id} />
        </div>
      ) : null}
      {attempt.report_state === "failed" && !report ? (
        <div className="space-y-2">
          <Alert tone="danger">Report generation was interrupted{attempt.report_error ? `: ${attempt.report_error}` : "."}</Alert>
          <RetryReportButton attemptId={attempt.id} />
        </div>
      ) : null}
      {report ? (
        <Link href={`/patients/${patientId}?tab=reports#report-${report.id}`} className="text-sm font-medium text-teal-700 hover:underline">
          View report →
        </Link>
      ) : null}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-slate-500">
          Questions asked ({snapshot.length}) · to <span className="font-mono">{formatPhone(attempt.phone_e164)}</span>
        </summary>
        <ol className="mt-1 list-decimal space-y-0.5 pl-6 text-slate-700">
          {snapshot.map((q) => (
            <li key={q.id}>{q.text}</li>
          ))}
        </ol>
      </details>
    </li>
  );
}
