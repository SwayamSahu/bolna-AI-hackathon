"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { markAttemptNotPlaced, retryReport } from "@/app/(app)/patients/[id]/actions";
import { Button } from "./ui";

export function RetryReportButton({ attemptId }: { attemptId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await retryReport(attemptId);
            if (!res.ok) setError(res.error ?? "Failed");
            router.refresh();
          })
        }
      >
        {pending ? "Generating…" : "Retry report generation"}
      </Button>
      <p className="mt-1 text-xs text-slate-500">Rebuilds the report from the finished call. The patient is not called again.</p>
      {error ? <p className="mt-1 text-xs text-red-700">{error}</p> : null}
    </div>
  );
}

export function MarkNotPlacedButton({ attemptId }: { attemptId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      disabled={pending}
      onClick={() => {
        if (!window.confirm("Only continue if you checked the Bolna dashboard and no call was placed. This allows a new call.")) return;
        start(async () => {
          await markAttemptNotPlaced(attemptId);
          router.refresh();
        });
      }}
    >
      I&apos;ve confirmed no call was placed
    </Button>
  );
}
