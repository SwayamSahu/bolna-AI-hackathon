import type { Metadata } from "next";
import { Suspense } from "react";
import { AddProtocolForm, ClinicSettingsForm } from "@/components/settings-forms";
import { Badge, Card, CardHeader, EmptyState, PageSkeleton } from "@/components/ui";
import { requireClinician } from "@/lib/auth";
import { bolnaMode } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { deleteProtocol, deleteQuestionSet, toggleProtocol } from "./actions";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-semibold text-slate-900">Settings</h1>
      <Suspense fallback={<PageSkeleton />}>
        <SettingsContent />
      </Suspense>
    </div>
  );
}

async function SettingsContent() {
  const me = await requireClinician();
  const supabase = await createClient();
  const [{ data: protocols }, { data: sets }] = await Promise.all([
    supabase.from("clinical_protocols").select("id, name, kind, trigger_keywords, suggestion, active").order("created_at"),
    supabase.from("question_sets").select("id, name, questions").order("name"),
  ]);

  return (
    <>
      <Card>
        <CardHeader title="Clinic & voice agent" subtitle={`Calls are currently ${bolnaMode() === "mock" ? "simulated (BOLNA_MODE=mock)" : "live"}`} />
        <ClinicSettingsForm initial={me} />
      </Card>

      <Card>
        <CardHeader title="Clinical protocols" subtitle="Optional prompts for test considerations and medication review in reports" />
        {protocols?.length ? (
          <ul className="divide-y divide-slate-100">
            {protocols.map((p) => (
              <li key={p.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">
                    {p.name} <Badge tone="neutral">{p.kind === "test" ? "Test" : "Medication review"}</Badge> {p.active ? null : <Badge tone="muted">Off</Badge>}
                  </p>
                  <p className="text-sm text-slate-700">{p.suggestion}</p>
                  <p className="text-xs text-slate-500">Keywords: {p.trigger_keywords.join(", ")}</p>
                </div>
                <form action={toggleProtocol.bind(null, p.id, !p.active)}>
                  <button className="text-xs font-medium text-teal-700 hover:underline">{p.active ? "Turn off" : "Turn on"}</button>
                </form>
                <form action={deleteProtocol.bind(null, p.id)}>
                  <button className="text-xs font-medium text-red-700 hover:underline">Delete</button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No protocols">Reports leave the test and medication review section empty unless a protocol applies.</EmptyState>
        )}
        <AddProtocolForm />
      </Card>

      <Card>
        <CardHeader title="Reusable questionnaires" subtitle="Create them from the patient form with “Also save as reusable questionnaire”" />
        {sets?.length ? (
          <ul className="divide-y divide-slate-100">
            {sets.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                <p className="flex-1 text-sm text-slate-900">
                  {s.name} <span className="text-xs text-slate-500">· {Array.isArray(s.questions) ? s.questions.length : 0} questions</span>
                </p>
                <form action={deleteQuestionSet.bind(null, s.id)}>
                  <button className="text-xs font-medium text-red-700 hover:underline">Delete</button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No saved questionnaires">The default intake questionnaire is always available.</EmptyState>
        )}
      </Card>
    </>
  );
}
