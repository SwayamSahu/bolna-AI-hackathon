"use client";

import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/mobile";
import Link from "next/link";
import { useActionState } from "react";
import type { PatientFormState } from "@/app/(app)/patients/actions";
import type { Question } from "@/lib/questions";
import { PhoneField } from "./phone-field";
import { QuestionEditor, type QuestionSetOption } from "./question-editor";
import { Alert, Button, buttonClass, Card, Field, inputClass } from "./ui";

export type PatientInitial = {
  full_name: string;
  phone_e164: string;
  age: number | null;
  preferred_language: string;
  appointment_date: string | null;
  visit_reason: string | null;
  clinician_notes: string | null;
  question_set_id: string | null;
  questions: Question[];
};

type Action = (prev: PatientFormState, formData: FormData) => Promise<PatientFormState>;

export function PatientForm({ action, initial, sets, cancelHref }: { action: Action; initial?: PatientInitial; sets: QuestionSetOption[]; cancelHref: string }) {
  const [state, formAction, pending] = useActionState(action, { ok: true });
  const e = state.errors ?? {};
  // After a failed save React resets the form; re-fill it with what was submitted.
  const v = state.values;
  const parsed = v ? { country: (v.country || "IN") as CountryCode, national: v.phone ?? "" } : splitPhone(initial?.phone_e164);

  return (
    <form action={formAction} className="space-y-6" noValidate>
      {state.message && !state.ok ? <Alert tone="danger">{state.message}</Alert> : null}

      <Card className="space-y-4 p-4 sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900">Patient details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Full name" htmlFor="full_name" required error={e.full_name}>
              <input id="full_name" name="full_name" defaultValue={v?.full_name ?? initial?.full_name} required maxLength={200} autoComplete="off" className={inputClass} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Mobile number" htmlFor="phone" required>
              <PhoneField key={`${parsed.country}:${parsed.national}`} defaultCountry={parsed.country} defaultNumber={parsed.national} serverError={e.phone} />
            </Field>
          </div>
          <Field label="Age" htmlFor="age" error={e.age}>
            <input id="age" name="age" type="number" min={0} max={130} defaultValue={v?.age ?? initial?.age ?? ""} className={inputClass} />
          </Field>
          <Field label="Preferred language" htmlFor="preferred_language">
            <select id="preferred_language" name="preferred_language" defaultValue={v?.preferred_language ?? initial?.preferred_language ?? "en"} className={inputClass}>
              <option value="en">English</option>
              <option value="hi">Hindi</option>
            </select>
          </Field>
          <Field label="Appointment date" htmlFor="appointment_date" error={e.appointment_date}>
            <input id="appointment_date" name="appointment_date" type="date" defaultValue={v?.appointment_date ?? initial?.appointment_date ?? ""} className={inputClass} />
          </Field>
          <Field label="Reason for visit" htmlFor="visit_reason" error={e.visit_reason}>
            <input id="visit_reason" name="visit_reason" defaultValue={v?.visit_reason ?? initial?.visit_reason ?? ""} maxLength={1000} className={inputClass} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Private clinician notes" htmlFor="clinician_notes" hint="Only visible in this dashboard. Never sent to the voice agent or the patient." error={e.clinician_notes}>
              <textarea id="clinician_notes" name="clinician_notes" rows={3} maxLength={5000} defaultValue={v?.clinician_notes ?? initial?.clinician_notes ?? ""} className={inputClass} />
            </Field>
          </div>
        </div>
      </Card>

      <Card className="p-4 sm:p-6">
        <QuestionEditor initialQuestions={initial?.questions ?? []} initialSetId={initial?.question_set_id ?? null} sets={sets} error={e.questions} />
      </Card>

      <Card className="space-y-3 p-4 sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900">Intake call</h2>
        <label className="flex items-start gap-2 text-sm text-slate-800">
          <input
            type="checkbox"
            name="call_now"
            defaultChecked={v ? v.call_now === "on" : !initial}
            className="mt-0.5 size-4 rounded border-slate-300"
          />
          <span>
            <span className="font-medium">Call the patient now</span>
            <span className="block text-xs text-slate-500">The voice agent phones this number as soon as you save, and the report appears on the patient&apos;s page.</span>
          </span>
        </label>
        <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
          <input type="checkbox" name="call_consent" defaultChecked={v?.call_consent === "on"} className="mt-0.5 size-4 rounded border-slate-300" />
          <span>I confirm the patient agreed to receive an automated intake call at this number.</span>
        </label>
        {e.call_consent ? <p className="text-xs text-red-700">{e.call_consent}</p> : null}
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link href={cancelHref} className={buttonClass("ghost")}>
          Cancel
        </Link>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
      <p className="text-right text-xs text-slate-500">Untick “Call now” to save without calling. You can start the call later from the patient&apos;s page.</p>
    </form>
  );
}

function splitPhone(e164: string | undefined): { country: CountryCode; national: string } {
  if (!e164) return { country: "IN", national: "" };
  const p = parsePhoneNumberFromString(e164);
  return p ? { country: (p.country ?? "IN") as CountryCode, national: p.formatNational() } : { country: "IN", national: e164 };
}
