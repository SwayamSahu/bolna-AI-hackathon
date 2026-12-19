// Tolerant reader for the agent's extraction output.
// Current Bolna format (bolna/dispositions.json): extracted_data is nested
//   { "<Category>": { "<extraction name>": { objective, subjective, status, ... } } }
// and is flattened here into one object. The legacy flat format (bolna/extraction-schema.json,
// optionally under an "intake" key, values possibly JSON strings) is still accepted.

export type ExtractedMedication = { name: string; dose?: string | null; frequency?: string | null; quote?: string | null };
export type ExtractedAnswer = {
  question_id?: string | null;
  question?: string | null;
  answer?: string | null;
  patient_quote?: string | null;
  status?: "answered" | "skipped" | "unclear" | "not_asked" | string | null;
};
export type ExtractedFlag = { text: string; quote?: string | null; level?: string | null };

export type CallOutcome =
  | "completed"
  | "partial"
  | "declined"
  | "wrong_person"
  | "voicemail"
  | "disconnected"
  | "unknown";

export type ExtractedIntake = {
  call_outcome: CallOutcome;
  identity_confirmed: boolean | null;
  consent_given: boolean | null;
  language: string | null;
  visit_reason: string | null;
  visit_reason_quote: string | null;
  summary: string | null;
  symptom_timeline: string | null;
  symptom_timeline_quote: string | null;
  severity_patient_words: string | null;
  relevant_history: string | null;
  relevant_history_quote: string | null;
  allergies: string | null;
  allergies_quote: string | null;
  medications: ExtractedMedication[];
  question_answers: ExtractedAnswer[];
  emergency_flag: boolean;
  emergency_details: string | null;
  emergency_quote: string | null;
  priority_flags: ExtractedFlag[];
  contradictions: ExtractedFlag[];
  clarify_questions: string[];
  interrupted: boolean;
};

const NOT_REPORTED = /^(n\/?a|none reported|not reported|unknown|null|undefined|-|)$/i;

function maybeJson(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    try {
      return JSON.parse(t);
    } catch {
      return v;
    }
  }
  return v;
}

function str(v: unknown): string | null {
  v = maybeJson(v);
  if (v == null) return null;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return NOT_REPORTED.test(t) ? null : t.slice(0, 2000);
}

function bool(v: unknown): boolean | null {
  v = maybeJson(v);
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const t = v.trim().toLowerCase();
    if (["true", "yes", "y", "1"].includes(t)) return true;
    if (["false", "no", "n", "0"].includes(t)) return false;
  }
  return null;
}

function arr(v: unknown): unknown[] {
  v = maybeJson(v);
  return Array.isArray(v) ? v : [];
}

function strList(v: unknown): string[] {
  return arr(v)
    .map((x) => (typeof x === "string" ? str(x) : str((x as { text?: unknown })?.text)))
    .filter((x): x is string => Boolean(x))
    .slice(0, 30);
}

function flags(v: unknown): ExtractedFlag[] {
  return arr(v)
    .map((x): ExtractedFlag | null => {
      if (typeof x === "string") return str(x) ? { text: str(x)! } : null;
      const o = x as Record<string, unknown>;
      const text = str(o?.text ?? o?.flag ?? o?.description);
      return text ? { text, quote: str(o.quote ?? o.patient_quote), level: str(o.level) } : null;
    })
    .filter((x): x is ExtractedFlag => Boolean(x))
    .slice(0, 30);
}

const OUTCOMES: CallOutcome[] = ["completed", "partial", "declined", "wrong_person", "voicemail", "disconnected"];

function isResult(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v) && ("objective" in (v as object) || "subjective" in (v as object));
}

/** Flattens Bolna's category → extraction → result shape. Returns null for other shapes. */
function flattenDispositions(raw: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let found = false;
  for (const category of Object.values(raw)) {
    if (!category || typeof category !== "object" || Array.isArray(category)) continue;
    for (const [name, result] of Object.entries(category as Record<string, unknown>)) {
      if (!isResult(result)) continue;
      found = true;
      if (result.status === "skipped") continue;
      const value = str(result.objective) ?? str(result.subjective);
      if (value != null && out[name] == null) out[name] = value;
    }
  }
  return found ? out : null;
}

const splitList = (v: unknown): string[] =>
  (str(v) ?? "")
    .split(/\s*(?:;|\n)\s*/)
    .map((x) => x.replace(/^[-•*\d.)\s]+/, "").trim())
    .filter((x) => x && !NOT_REPORTED.test(x));

/** Parses "Q: … || A: … || QUOTE: …" entries (separated by newlines or "; Q:"). */
function parseAnswers(v: unknown): ExtractedAnswer[] {
  const text = str(v);
  if (!text) return [];
  return text
    .split(/(?:^|\n|;\s*)(?=Q:)/)
    .map((chunk) => {
      const part = (key: string) => chunk.match(new RegExp(`${key}:\\s*([\\s\\S]*?)\\s*(?:\\|\\||$)`))?.[1]?.trim().replace(/;$/, "").trim().replace(/^"|"$/g, "") || null;
      const question = part("Q");
      if (!question) return null;
      const answer = part("A");
      const low = (answer ?? "").toLowerCase();
      const status = !answer ? "not_asked" : low.startsWith("skipped") ? "skipped" : low.startsWith("unclear") ? "unclear" : "answered";
      return { question, answer: status === "answered" ? answer : null, patient_quote: part("QUOTE"), status };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
}

/** Maps flattened dispositions onto the legacy field names the report builder reads. */
function fromDispositions(f: Record<string, unknown>): Record<string, unknown> {
  const outcome = str(f.call_outcome);
  return {
    ...f,
    medications: splitList(f.medications_text).map((name) => ({ name })),
    question_answers: parseAnswers(f.question_answers),
    priority_flags: splitList(f.priority_flags).map((text) => ({ text, level: "attention" })),
    contradictions: splitList(f.contradictions).map((text) => ({ text })),
    clarify_questions: splitList(f.clarify_questions),
    interrupted: outcome === "partial",
  };
}

export function readExtracted(raw: Record<string, unknown> | null | undefined): ExtractedIntake {
  let src: Record<string, unknown> = {};
  const flat = raw && typeof raw === "object" ? flattenDispositions(raw) : null;
  if (flat) {
    src = fromDispositions(flat);
  } else if (raw && typeof raw === "object") {
    const nested = maybeJson(raw.intake ?? raw.clinic_intake);
    src = nested && typeof nested === "object" && !Array.isArray(nested) ? (nested as Record<string, unknown>) : raw;
  }
  const outcomeRaw = (str(src.call_outcome) ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  const call_outcome = (OUTCOMES as string[]).includes(outcomeRaw) ? (outcomeRaw as CallOutcome) : "unknown";

  const medications = arr(src.medications)
    .map((m): ExtractedMedication | null => {
      if (typeof m === "string") return str(m) ? { name: str(m)! } : null;
      const o = m as Record<string, unknown>;
      const name = str(o?.name ?? o?.medication);
      return name ? { name, dose: str(o.dose), frequency: str(o.frequency), quote: str(o.quote ?? o.patient_quote) } : null;
    })
    .filter((m): m is ExtractedMedication => Boolean(m))
    .slice(0, 30);

  const question_answers = arr(src.question_answers)
    .map((a) => {
      const o = (a ?? {}) as Record<string, unknown>;
      return {
        question_id: str(o.question_id ?? o.id),
        question: str(o.question),
        answer: str(o.answer),
        patient_quote: str(o.patient_quote ?? o.quote),
        status: str(o.status),
      };
    })
    .slice(0, 40);

  return {
    call_outcome,
    identity_confirmed: bool(src.identity_confirmed),
    consent_given: bool(src.consent_given),
    language: str(src.language),
    visit_reason: str(src.visit_reason),
    visit_reason_quote: str(src.visit_reason_quote),
    summary: str(src.summary),
    symptom_timeline: str(src.symptom_timeline),
    symptom_timeline_quote: str(src.symptom_timeline_quote),
    severity_patient_words: str(src.severity_patient_words),
    relevant_history: str(src.relevant_history),
    relevant_history_quote: str(src.relevant_history_quote),
    allergies: str(src.allergies),
    allergies_quote: str(src.allergies_quote),
    medications,
    question_answers,
    emergency_flag: bool(src.emergency_flag) ?? false,
    emergency_details: str(src.emergency_details),
    emergency_quote: str(src.emergency_quote),
    priority_flags: flags(src.priority_flags),
    contradictions: flags(src.contradictions),
    clarify_questions: strList(src.clarify_questions),
    interrupted: bool(src.interrupted) ?? false,
  };
}

/** True when the patient gave at least some clinical information. */
export function hasClinicalContent(x: ExtractedIntake): boolean {
  return Boolean(
    x.visit_reason ||
      x.symptom_timeline ||
      x.severity_patient_words ||
      x.relevant_history ||
      x.allergies ||
      x.medications.length ||
      x.question_answers.some((a) => a.answer && a.status !== "skipped"),
  );
}
