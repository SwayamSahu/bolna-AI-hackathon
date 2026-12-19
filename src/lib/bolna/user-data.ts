import { questionsForAgent, type Question } from "@/lib/questions";
import type { BolnaUserData } from "./types";

type Input = {
  attemptId: string;
  patientName: string;
  language: string;
  appointmentDate: string | null;
  questions: Question[];
  clinic: { clinic_name: string; full_name: string | null; recording_notice: string; emergency_guidance: string };
};

/**
 * The ONLY patient context sent to Bolna. Deliberately excludes clinician notes,
 * age, visit reason typed by the doctor and any prior reports.
 * See bolna/VARIABLES.md for the mapping to the agent prompt.
 */
export function buildUserData(i: Input): BolnaUserData {
  return {
    patient_name: i.patientName,
    clinic_name: i.clinic.clinic_name,
    doctor_name: i.clinic.full_name ?? "your doctor",
    appointment_date: i.appointmentDate ? formatDate(i.appointmentDate) : "your upcoming appointment",
    preferred_language: i.language === "hi" ? "Hindi" : "English",
    intake_questions: questionsForAgent(i.questions),
    recording_notice: i.clinic.recording_notice || "",
    emergency_guidance: i.clinic.emergency_guidance,
    intake_ref: i.attemptId,
    timezone: "Asia/Kolkata",
  };
}

function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "your upcoming appointment";
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
}

/** Deep-searches an opaque context object for our intake_ref (shape is undocumented). */
export function findIntakeRef(context: unknown, depth = 0): string | null {
  if (depth > 4 || context == null) return null;
  if (typeof context === "string") {
    try {
      return findIntakeRef(JSON.parse(context), depth + 1);
    } catch {
      return null;
    }
  }
  if (typeof context !== "object") return null;
  for (const [k, v] of Object.entries(context as Record<string, unknown>)) {
    if (k === "intake_ref" && typeof v === "string") return v;
    const nested = findIntakeRef(v, depth + 1);
    if (nested) return nested;
  }
  return null;
}
