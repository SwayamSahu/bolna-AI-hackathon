import type { Metadata } from "next";
import { Suspense } from "react";
import { PatientForm } from "@/components/patient-form";
import { PageSkeleton } from "@/components/ui";
import { requireClinician } from "@/lib/auth";
import { createPatient } from "../actions";
import { loadQuestionSets } from "../data";

export const metadata: Metadata = { title: "Add patient" };

export default function NewPatientPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold text-slate-900">Add patient</h1>
      <Suspense fallback={<PageSkeleton />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  await requireClinician();
  const sets = await loadQuestionSets();
  return <PatientForm action={createPatient} sets={sets} cancelHref="/dashboard" />;
}
