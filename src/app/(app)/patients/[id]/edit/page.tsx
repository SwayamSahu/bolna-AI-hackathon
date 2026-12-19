import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PatientForm } from "@/components/patient-form";
import { PageSkeleton } from "@/components/ui";
import { requireClinician } from "@/lib/auth";
import { sanitizeQuestions } from "@/lib/questions";
import { createClient } from "@/lib/supabase/server";
import { updatePatient } from "../../actions";
import { loadQuestionSets } from "../../data";

export const metadata: Metadata = { title: "Edit patient" };

export default function EditPatientPage(props: PageProps<"/patients/[id]/edit">) {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold text-slate-900">Edit patient</h1>
      <Suspense fallback={<PageSkeleton />}>
        <Form params={props.params} />
      </Suspense>
    </div>
  );
}

async function Form({ params }: { params: Promise<{ id: string }> }) {
  await requireClinician();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: patient }, sets] = await Promise.all([
    supabase
      .from("patients")
      .select("id, full_name, phone_e164, age, preferred_language, appointment_date, visit_reason, clinician_notes, question_set_id, questions")
      .eq("id", id)
      .maybeSingle(),
    loadQuestionSets(),
  ]);
  if (!patient) notFound();
  return (
    <PatientForm
      action={updatePatient.bind(null, patient.id)}
      initial={{ ...patient, questions: sanitizeQuestions(patient.questions) }}
      sets={sets}
      cancelHref={`/patients/${patient.id}`}
    />
  );
}
