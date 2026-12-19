import "server-only";
import type { QuestionSetOption } from "@/components/question-editor";
import { sanitizeQuestions } from "@/lib/questions";
import { createClient } from "@/lib/supabase/server";

export async function loadQuestionSets(): Promise<QuestionSetOption[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("question_sets").select("id, name, questions").order("name");
  return (data ?? []).map((s) => ({ id: s.id, name: s.name, questions: sanitizeQuestions(s.questions) }));
}
