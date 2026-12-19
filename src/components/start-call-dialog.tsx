"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { startCallAction } from "@/app/(app)/patients/actions";
import type { Question } from "@/lib/questions";
import { Alert, Button, inputClass } from "./ui";

type Props = {
  patientId: string;
  patientName: string;
  phoneDisplay: string;
  questions: Question[];
  mockMode: boolean;
  scenarios: Record<string, string>;
  label: string;
  disabledReason?: string | null;
};

export function StartCallDialog({ patientId, patientName, phoneDisplay, questions, mockMode, scenarios, label, disabledReason }: Props) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [consent, setConsent] = useState(false);
  const [scenario, setScenario] = useState("completed");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // One key per opened dialog: double-clicks and retries of the same submit are idempotent.
  const [idempotencyKey, setIdempotencyKey] = useState<string>("");

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    const onClose = () => setError(null);
    d.addEventListener("close", onClose);
    return () => d.removeEventListener("close", onClose);
  }, []);

  function open() {
    setConsent(false);
    setError(null);
    setIdempotencyKey(crypto.randomUUID());
    dialogRef.current?.showModal();
  }

  function confirm() {
    if (!consent || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await startCallAction({ patientId, idempotencyKey, consentConfirmed: true, mockScenario: mockMode ? scenario : undefined });
        if (!res.ok) {
          setError(res.error);
          router.refresh();
          return;
        }
        dialogRef.current?.close();
        router.push(`/patients/${patientId}?tab=calls`);
        router.refresh();
      } catch {
        // Network failure between browser and server: the same key can be resent safely.
        setError("We couldn't confirm the request reached the server. Pressing Start again is safe: it won't place a second call.");
      }
    });
  }

  return (
    <>
      <Button onClick={open} disabled={Boolean(disabledReason) || questions.length === 0} title={disabledReason ?? undefined}>
        {label}
      </Button>
      {disabledReason ? <p className="mt-1 text-xs text-slate-500">{disabledReason}</p> : null}
      <dialog
        ref={dialogRef}
        aria-labelledby="start-call-title"
        className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-xl border border-slate-200 p-0 shadow-xl backdrop:bg-slate-900/40"
      >
        <div className="space-y-4 p-5">
          <div>
            <h2 id="start-call-title" className="text-base font-semibold text-slate-900">
              Start intake call
            </h2>
            <p className="mt-1 text-sm text-slate-600">The AI intake assistant will call the patient and ask the questions below.</p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-3 text-sm">
            <dt className="text-slate-500">Patient</dt>
            <dd className="font-medium text-slate-900">{patientName}</dd>
            <dt className="text-slate-500">Calling</dt>
            <dd className="font-mono font-medium text-slate-900">{phoneDisplay}</dd>
          </dl>
          <div>
            <p className="mb-1 text-sm font-medium text-slate-800">Questions ({questions.length})</p>
            <ol className="max-h-48 list-decimal space-y-1 overflow-y-auto rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-sm text-slate-700">
              {questions.map((q) => (
                <li key={q.id}>{q.text}</li>
              ))}
            </ol>
            <p className="mt-1 text-xs text-slate-500">These questions are saved with this attempt. Later edits won&apos;t change it.</p>
          </div>
          {mockMode ? (
            <div>
              <label htmlFor="mock-scenario" className="mb-1 block text-sm font-medium text-slate-800">
                Mock scenario <span className="font-normal text-amber-700">(no real call is placed)</span>
              </label>
              <select id="mock-scenario" value={scenario} onChange={(e) => setScenario(e.target.value)} className={inputClass}>
                {Object.entries(scenarios).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-4 rounded border-slate-300" />
            <span>I confirm the patient agreed to receive an automated intake call at this number.</span>
          </label>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => dialogRef.current?.close()} disabled={pending}>
              Cancel
            </Button>
            <Button type="button" onClick={confirm} disabled={!consent || pending}>
              {pending ? "Starting…" : "Start call"}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
