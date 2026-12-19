"use client";

import { useActionState } from "react";
import { addProtocol, saveClinicSettings, type SettingsState } from "@/app/(app)/settings/actions";
import { Alert, Button, Field, inputClass } from "./ui";

export function ClinicSettingsForm({ initial }: { initial: { full_name: string | null; clinic_name: string; recording_notice: string; emergency_guidance: string } }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveClinicSettings, { ok: true });
  return (
    <form action={action} className="space-y-4 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your name (as the agent says it)" htmlFor="full_name">
          <input id="full_name" name="full_name" defaultValue={initial.full_name ?? ""} maxLength={120} className={inputClass} placeholder="Dr. Rao" />
        </Field>
        <Field label="Clinic name" htmlFor="clinic_name" required>
          <input id="clinic_name" name="clinic_name" defaultValue={initial.clinic_name} maxLength={120} required className={inputClass} />
        </Field>
      </div>
      <Field label="Recording notice" htmlFor="recording_notice" hint="Read to the patient before the interview. Leave empty if calls are not recorded.">
        <textarea id="recording_notice" name="recording_notice" rows={2} defaultValue={initial.recording_notice} maxLength={600} className={inputClass} />
      </Field>
      <Field label="Approved emergency guidance" htmlFor="emergency_guidance" required hint="What the agent says if the patient describes an apparent emergency.">
        <textarea id="emergency_guidance" name="emergency_guidance" rows={3} defaultValue={initial.emergency_guidance} maxLength={800} required className={inputClass} />
      </Field>
      {state.message ? <Alert tone={state.ok ? "success" : "danger"}>{state.message}</Alert> : null}
      <div className="flex justify-end">
        <Button disabled={pending}>{pending ? "Saving…" : "Save clinic settings"}</Button>
      </div>
    </form>
  );
}

export function AddProtocolForm() {
  const [state, action, pending] = useActionState<SettingsState, FormData>(addProtocol, { ok: true });
  return (
    <form action={action} className="space-y-3 border-t border-slate-100 p-4">
      <p className="text-sm font-medium text-slate-800">Add protocol</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor="p-name" required>
          <input id="p-name" name="name" required maxLength={120} className={inputClass} placeholder="Headache red-flag workup" />
        </Field>
        <Field label="Type" htmlFor="p-kind" required>
          <select id="p-kind" name="kind" className={inputClass}>
            <option value="test">Test consideration</option>
            <option value="medication_review">Medication review</option>
          </select>
        </Field>
      </div>
      <Field label="Trigger keywords (comma separated)" htmlFor="p-kw" required hint="Matched against what the patient reported.">
        <input id="p-kw" name="trigger_keywords" required className={inputClass} placeholder="headache, migraine" />
      </Field>
      <Field label="Suggestion for the clinician" htmlFor="p-s" required>
        <input id="p-s" name="suggestion" required maxLength={1000} className={inputClass} placeholder="Consider BP check and fundoscopy" />
      </Field>
      {state.message ? <Alert tone={state.ok ? "success" : "danger"}>{state.message}</Alert> : null}
      <div className="flex justify-end">
        <Button variant="secondary" disabled={pending}>
          {pending ? "Adding…" : "Add protocol"}
        </Button>
      </div>
    </form>
  );
}
