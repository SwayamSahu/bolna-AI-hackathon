export type Question = { id: string; text: string };

export const DEFAULT_QUESTIONS: Question[] = [
  { id: "reason", text: "What is the main reason for your upcoming appointment?" },
  { id: "onset", text: "When did this start, and how long has it been going on?" },
  { id: "severity", text: "How severe is it, and how is it affecting your daily life, sleep or work?" },
  { id: "history", text: "Have you had this before, or do you have any related medical conditions or past surgeries?" },
  { id: "allergies", text: "Do you have any allergies to medicines, foods or anything else?" },
  { id: "medications", text: "What medicines or supplements are you currently taking, and at what dose?" },
  { id: "tried", text: "What have you already tried for this, and did it help?" },
];

export const MAX_QUESTIONS = 20;
export const MAX_QUESTION_LENGTH = 300;

/** Validates and cleans a questions array from untrusted input. */
export function sanitizeQuestions(input: unknown): Question[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: Question[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const rawText = (item as { text?: unknown }).text;
    const text = typeof rawText === "string" ? rawText.trim().slice(0, MAX_QUESTION_LENGTH) : "";
    if (!text) continue;
    let id = typeof (item as { id?: unknown }).id === "string" ? (item as { id: string }).id : "";
    id = id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || `q${out.length + 1}`;
    while (seen.has(id)) id = `${id}_${out.length + 1}`;
    seen.add(id);
    out.push({ id, text });
    if (out.length >= MAX_QUESTIONS) break;
  }
  return out;
}

/** Plain-text list for the voice agent prompt variable. */
export function questionsForAgent(questions: Question[]): string {
  return questions.map((q, i) => `${i + 1}. [${q.id}] ${q.text}`).join("\n");
}
