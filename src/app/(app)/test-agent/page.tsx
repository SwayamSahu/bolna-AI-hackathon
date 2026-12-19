import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { BolnaWidget } from "@/components/bolna-widget";
import { Alert, Card, CardHeader, Skeleton } from "@/components/ui";
import { requireClinician } from "@/lib/auth";

export const metadata: Metadata = { title: "Test voice agent" };

export default function TestAgentPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Test voice agent</h1>
        <p className="mt-1 text-sm text-slate-600">
          Talk to the intake agent from your browser. These test calls are not linked to any patient record and never create reports.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-40" />}>
        <WidgetPanel />
      </Suspense>
      <Card>
        <CardHeader title="Use synthetic details only" subtitle="Never use real patient information on this page" />
        <div className="space-y-2 p-4 text-sm text-slate-700">
          <p>Suggested test persona:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>
              Name: <strong>Test Patient Asha Demo</strong>
            </li>
            <li>Reason: mild knee pain after jogging for one week, 3 out of 10</li>
            <li>Allergies: none · Medications: none</li>
            <li>Try: skipping a question, switching to Hindi, giving a contradictory duration, or declining at the start.</li>
          </ul>
          <p className="text-xs text-slate-500">
            Per-call variables (patient name, questions) are only filled for outbound calls from the app; in the widget the agent uses its defaults.
          </p>
        </div>
      </Card>
    </div>
  );
}

async function WidgetPanel() {
  await requireClinician();
  await connection();
  const agentId = process.env.NEXT_PUBLIC_BOLNA_AGENT_ID ?? "";
  const publicKey = process.env.NEXT_PUBLIC_BOLNA_WIDGET_KEY ?? "";

  if (!agentId || !publicKey.startsWith("pk_")) {
    return (
      <Alert tone="warning" title="Browser widget not configured">
        <p>
          Set <code className="font-mono">NEXT_PUBLIC_BOLNA_AGENT_ID</code> and a Bolna widget public key beginning with <code className="font-mono">pk_</code> in{" "}
          <code className="font-mono">NEXT_PUBLIC_BOLNA_WIDGET_KEY</code>, add this site&apos;s domain to the key&apos;s allowed domains in Bolna, then redeploy.
          {publicKey && !publicKey.startsWith("pk_") ? " The configured key doesn't start with pk_. Never put your secret API key here." : null}
        </p>
        <p className="mt-1">Outbound phone calls are configured separately and keep working without the widget.</p>
      </Alert>
    );
  }
  return (
    <Card className="flex min-h-40 flex-col items-center justify-center gap-3 p-6">
      <BolnaWidget agentId={agentId} publicKey={publicKey} />
      <p className="text-xs text-slate-500">Allow microphone access when prompted.</p>
    </Card>
  );
}
