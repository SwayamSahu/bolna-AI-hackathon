"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveReportReview } from "@/app/(app)/patients/[id]/actions";
import type { AiDraft, Finding, FlagReview, ProtocolReview, ReportFlag } from "@/lib/report/types";
import { Alert, Badge, Button, cx, inputClass, NOT_REPORTED } from "./ui";

export type ReportRow = {
  id: string;
  status: "draft" | "reviewed";
  priority: "urgent" | "routine";
  is_partial: boolean;
  ai_draft: AiDraft;
  edited_summary: string | null;
  flag_reviews: Record<string, FlagReview>;
  protocol_reviews: Record<string, ProtocolReview>;
  clinician_decisions: string | null;
  clinician_plan: string | null;
  reviewed_at: string | null;
  created_at: string;
  attempt_number: number | null;
};

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "";
}

export function ReportReview({ report }: { report: ReportRow }) {
  const d = report.ai_draft;
  const router = useRouter();
  const [summary, setSummary] = useState(report.edited_summary ?? d.summary.value ?? "");
  const [flags, setFlags] = useState<Record<string, FlagReview>>(report.flag_reviews ?? {});
  const [protocols, setProtocols] = useState<Record<string, ProtocolReview>>(report.protocol_reviews ?? {});
  const [decisions, setDecisions] = useState(report.clinician_decisions ?? "");
  const [plan, setPlan] = useState(report.clinician_plan ?? "");
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const reviewed = report.status === "reviewed";
  const allFlags = [...d.priority_flags, ...d.contradictions];

  function save(status: "draft" | "reviewed") {
    setMessage(null);
    startTransition(async () => {
      const res = await saveReportReview({
        reportId: report.id,
        edited_summary: summary,
        clinician_decisions: decisions,
        clinician_plan: plan,
        flag_reviews: flags,
        protocol_reviews: protocols,
        status,
      });
      if (!res.ok) setMessage({ tone: "danger", text: res.error ?? "Couldn't save." });
      else {
        setMessage({ tone: "success", text: status === "reviewed" ? "Marked as reviewed." : "Saved." });
        router.refresh();
      }
    });
  }

  return (
    <article id={`report-${report.id}`} className="scroll-mt-20 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3">
        <span className="rounded bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-900">{d.label}</span>
        {report.priority === "urgent" ? <Badge tone="danger">Urgent</Badge> : null}
        {report.is_partial ? <Badge tone="warning">Partial interview</Badge> : null}
        {reviewed ? <Badge tone="success">Reviewed {fmt(report.reviewed_at)}</Badge> : <Badge tone="info">Awaiting review</Badge>}
        <span className="ml-auto text-xs text-slate-500">
          {report.attempt_number ? `Attempt ${report.attempt_number} · ` : ""}
          Generated {fmt(d.generated_at)}
          {d.language ? ` · ${d.language === "hi" ? "Hindi" : d.language === "en" ? "English" : d.language}` : ""}
        </span>
      </header>

      <div className="space-y-6 p-4 sm:p-5">
        {d.partial ? (
          <Alert tone="warning" title="Partial interview">
            {d.partial_reason ?? "The interview ended early."} Items marked “Not reported” may simply not have been asked.
          </Alert>
        ) : null}

        {allFlags.length ? (
          <section aria-labelledby={`flags-${report.id}`}>
            <h3 id={`flags-${report.id}`} className="mb-2 text-sm font-semibold text-slate-900">
              Flagged items
            </h3>
            <ul className="space-y-2">
              {[...allFlags]
                .sort((a, b) => (a.level === b.level ? 0 : a.level === "urgent" ? -1 : 1))
                .map((f) => (
                  <FlagItem key={f.id} flag={f} review={flags[f.id]} disabled={pending} onChange={(r) => setFlags({ ...flags, [f.id]: r })} />
                ))}
            </ul>
          </section>
        ) : null}

        <section>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor={`summary-${report.id}`} className="text-sm font-semibold text-slate-900">
              Summary
            </label>
            <span className="text-xs text-slate-500">AI-generated · editable</span>
          </div>
          <textarea id={`summary-${report.id}`} value={summary} onChange={(e) => setSummary(e.target.value)} rows={4} className={inputClass} placeholder="Not reported" />
        </section>

        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <FindingRow label="Reason for appointment" f={d.reason} />
          <FindingRow label="Symptom timeline" f={d.symptom_timeline} />
          <FindingRow label="Severity (patient's words)" f={d.severity_patient_words} quoteStyle />
          <FindingRow label="Relevant history" f={d.relevant_history} />
          <FindingRow label="Allergies" f={d.allergies} />
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Medications (as reported)</dt>
            <dd className="mt-1 text-sm text-slate-900">
              {d.medications.length ? (
                <ul className="space-y-1">
                  {d.medications.map((m, i) => (
                    <li key={i}>
                      <span className="font-medium">{m.name}</span>
                      {" · "}
                      {m.dose ?? <span className="italic text-slate-400">dose not reported</span>}
                      {m.frequency ? ` · ${m.frequency}` : ""}
                      <Excerpt e={m.excerpt} />
                    </li>
                  ))}
                </ul>
              ) : (
                NOT_REPORTED
              )}
            </dd>
          </div>
        </dl>

        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Answers to your questions</h3>
          <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {d.question_answers.map((qa, i) => (
              <li key={qa.question_id} className="grid gap-1 p-3 sm:grid-cols-[2fr_3fr] sm:gap-4">
                <p className="text-sm text-slate-600">
                  {i + 1}. {qa.question}
                </p>
                <div className="text-sm text-slate-900">
                  {qa.status === "skipped" ? (
                    <span className="italic text-slate-500">Patient skipped</span>
                  ) : qa.status === "not_asked" || !qa.answer ? (
                    NOT_REPORTED
                  ) : (
                    <>
                      {qa.answer}
                      {qa.status === "unclear" ? <Badge tone="warning">Unclear, confirm</Badge> : null}
                    </>
                  )}
                  <Excerpt e={qa.excerpt} />
                </div>
              </li>
            ))}
          </ol>
        </section>

        {d.clarify_questions.length ? (
          <section>
            <h3 className="mb-1 text-sm font-semibold text-slate-900">Questions to clarify</h3>
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-slate-800">
              {d.clarify_questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="rounded-lg border border-slate-200 p-3">
          <h3 className="text-sm font-semibold text-slate-900">Test considerations &amp; medication review</h3>
          <p className="mb-2 text-xs text-slate-500">From your configured protocols. Suggestions for you only: nothing is ordered, prescribed or sent to the patient.</p>
          {d.protocol_items.length === 0 ? (
            <p className="text-sm italic text-slate-400">No configured protocol applies to this intake.</p>
          ) : (
            <ul className="space-y-2">
              {d.protocol_items.map((p) => (
                <ProtocolRow key={p.id} item={p} review={protocols[p.id]} disabled={pending} onChange={(r) => setProtocols({ ...protocols, [p.id]: r })} />
              ))}
            </ul>
          )}
          <label htmlFor={`plan-${report.id}`} className="mb-1 mt-3 block text-sm font-medium text-slate-800">
            Your tests / medication plan
          </label>
          <textarea id={`plan-${report.id}`} value={plan} onChange={(e) => setPlan(e.target.value)} rows={2} className={inputClass} />
        </section>

        <section>
          <label htmlFor={`decisions-${report.id}`} className="mb-1 block text-sm font-semibold text-slate-900">
            Clinical decisions &amp; notes
          </label>
          <textarea id={`decisions-${report.id}`} value={decisions} onChange={(e) => setDecisions(e.target.value)} rows={3} className={inputClass} />
        </section>

        <details className="rounded-lg border border-slate-200 p-3 text-sm">
          <summary className="cursor-pointer font-medium text-slate-700">Original AI draft (unchanged)</summary>
          <p className="mt-2 whitespace-pre-wrap text-slate-700">{d.summary.value ?? "No summary generated."}</p>
          <p className="mt-2 text-xs text-slate-500">
            Call duration {d.call.duration_seconds ?? "—"}s{d.call.termination_reason ? ` · ended: ${d.call.termination_reason}` : ""}
          </p>
        </details>

        {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
        <div className="flex flex-wrap justify-end gap-2">
          {reviewed ? (
            <Button variant="ghost" onClick={() => save("draft")} disabled={pending}>
              Reopen
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => save(reviewed ? "reviewed" : "draft")} disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
          {!reviewed ? (
            <Button onClick={() => save("reviewed")} disabled={pending}>
              Mark reviewed
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function Excerpt({ e }: { e?: Finding["excerpt"] }) {
  if (!e) return null;
  return (
    <span className="mt-0.5 block text-xs text-slate-500">
      <span className="italic">“{e.text}”</span>
      {e.verified ? null : <span className="ml-1 text-amber-700">(not matched in transcript)</span>}
    </span>
  );
}

function FindingRow({ label, f, quoteStyle }: { label: string; f: Finding; quoteStyle?: boolean }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-500">
        {label}
        <span className="font-normal normal-case tracking-normal text-slate-400">{f.source === "patient" ? "patient's words" : "summarised"}</span>
      </dt>
      <dd className={cx("mt-1 text-sm text-slate-900", quoteStyle && f.value && "italic")}>
        {f.value ? (quoteStyle ? `“${f.value}”` : f.value) : NOT_REPORTED}
        {!quoteStyle ? <Excerpt e={f.excerpt} /> : null}
      </dd>
    </div>
  );
}

function FlagItem({ flag, review, onChange, disabled }: { flag: ReportFlag; review?: FlagReview; onChange: (r: FlagReview) => void; disabled: boolean }) {
  const status = review?.status ?? "open";
  return (
    <li className={cx("rounded-lg border p-3", flag.level === "urgent" ? "border-red-200 bg-red-50" : "border-amber-200 bg-amber-50", status === "dismissed" && "opacity-60")}>
      <div className="flex flex-wrap items-start gap-2">
        <Badge tone={flag.level === "urgent" ? "danger" : "warning"}>{flag.origin === "contradiction" ? "Contradiction" : flag.level === "urgent" ? "Urgent" : "Attention"}</Badge>
        <p className="flex-1 text-sm text-slate-900">{flag.text}</p>
        <div className="flex gap-1">
          {(["acknowledged", "dismissed"] as const).map((s) => (
            <button
              key={s}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ ...review, status: status === s ? "open" : s })}
              aria-pressed={status === s}
              className={cx("rounded-md border px-2 py-0.5 text-xs", status === s ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700")}
            >
              {s === "acknowledged" ? "Acknowledge" : "Dismiss"}
            </button>
          ))}
        </div>
      </div>
      <Excerpt e={flag.excerpt} />
    </li>
  );
}

function ProtocolRow({
  item,
  review,
  onChange,
  disabled,
}: {
  item: AiDraft["protocol_items"][number];
  review?: ProtocolReview;
  onChange: (r: ProtocolReview) => void;
  disabled: boolean;
}) {
  const status = review?.status ?? "pending";
  const [editing, setEditing] = useState(false);
  return (
    <li className={cx("rounded-md bg-slate-50 p-2.5 text-sm", status === "dismissed" && "opacity-60")}>
      <div className="flex flex-wrap items-start gap-2">
        <Badge tone="neutral">{item.kind === "test" ? "Test" : "Medication review"}</Badge>
        <div className="min-w-0 flex-1">
          <p className={cx("text-slate-900", status === "dismissed" && "line-through")}>{review?.text ?? item.suggestion}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {item.protocol_name} · triggered by “{item.trigger_keyword}”: <span className="italic">{item.trigger_excerpt}</span>
          </p>
        </div>
        <div className="flex gap-1">
          <SmallToggle active={status === "accepted"} disabled={disabled} onClick={() => onChange({ status: status === "accepted" ? "pending" : "accepted", text: review?.text })}>
            Accept
          </SmallToggle>
          <SmallToggle active={editing || status === "edited"} disabled={disabled} onClick={() => setEditing(!editing)}>
            Edit
          </SmallToggle>
          <SmallToggle active={status === "dismissed"} disabled={disabled} onClick={() => onChange({ status: status === "dismissed" ? "pending" : "dismissed", text: review?.text })}>
            Dismiss
          </SmallToggle>
        </div>
      </div>
      {editing ? (
        <input
          defaultValue={review?.text ?? item.suggestion}
          maxLength={1000}
          aria-label="Edit suggestion"
          onBlur={(e) => onChange({ status: "edited", text: e.target.value })}
          className={cx(inputClass, "mt-2")}
        />
      ) : null}
    </li>
  );
}

function SmallToggle({ active, children, ...props }: React.ComponentProps<"button"> & { active: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cx("rounded-md border px-2 py-0.5 text-xs", active ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700")}
      {...props}
    >
      {children}
    </button>
  );
}
