"use client";

import { useId, useState } from "react";
import { DEFAULT_QUESTIONS, MAX_QUESTION_LENGTH, MAX_QUESTIONS, type Question } from "@/lib/questions";
import { Button, cx, inputClass } from "./ui";

export type QuestionSetOption = { id: string; name: string; questions: Question[] };

let counter = 0;
const newId = () => `custom_${Date.now().toString(36)}${(counter++).toString(36)}`;

export function QuestionEditor({
  initialQuestions,
  initialSetId,
  sets,
  error,
}: {
  initialQuestions: Question[];
  initialSetId: string | null;
  sets: QuestionSetOption[];
  error?: string;
}) {
  const [questions, setQuestions] = useState<Question[]>(initialQuestions.length ? initialQuestions : DEFAULT_QUESTIONS);
  const [setId, setSetId] = useState<string>(initialSetId ?? "default");
  const [draft, setDraft] = useState("");
  const [saveAs, setSaveAs] = useState(false);
  const base = useId();

  function applyTemplate(value: string) {
    const template = value === "default" ? DEFAULT_QUESTIONS : sets.find((s) => s.id === value)?.questions;
    if (!template) return;
    const changed = JSON.stringify(questions) !== JSON.stringify(template);
    if (changed && questions.length && !window.confirm("Replace the current questions with this questionnaire?")) return;
    setSetId(value);
    setQuestions(template.map((q) => ({ ...q })));
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= questions.length) return;
    const next = [...questions];
    [next[i], next[j]] = [next[j], next[i]];
    setQuestions(next);
  }

  function add() {
    const text = draft.trim();
    if (!text || questions.length >= MAX_QUESTIONS) return;
    setQuestions([...questions, { id: newId(), text: text.slice(0, MAX_QUESTION_LENGTH) }]);
    setDraft("");
  }

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-slate-900">Intake questionnaire</legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor={`${base}-set`} className="mb-1 block text-sm text-slate-700">
            Start from a reusable questionnaire
          </label>
          <select id={`${base}-set`} value={setId} onChange={(e) => applyTemplate(e.target.value)} className={inputClass}>
            <option value="default">Default intake ({DEFAULT_QUESTIONS.length} questions)</option>
            {sets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.questions.length})
              </option>
            ))}
          </select>
        </div>
      </div>
      <input type="hidden" name="question_set_id" value={setId === "default" ? "" : setId} />
      <input type="hidden" name="questions" value={JSON.stringify(questions)} />

      <ol className={cx("space-y-2", error && "rounded-lg ring-2 ring-red-300")}>
        {questions.map((q, i) => (
          <li key={q.id} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2">
            <span className="mt-2 w-5 shrink-0 text-right text-xs font-medium text-slate-400">{i + 1}.</span>
            <label className="sr-only" htmlFor={`${base}-q-${q.id}`}>
              Question {i + 1}
            </label>
            <textarea
              id={`${base}-q-${q.id}`}
              value={q.text}
              rows={1}
              maxLength={MAX_QUESTION_LENGTH}
              onChange={(e) => setQuestions(questions.map((x) => (x.id === q.id ? { ...x, text: e.target.value } : x)))}
              className={cx(inputClass, "min-h-9 resize-y")}
            />
            <div className="flex shrink-0 gap-0.5">
              <IconButton label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </IconButton>
              <IconButton label={`Move question ${i + 1} down`} disabled={i === questions.length - 1} onClick={() => move(i, 1)}>
                ↓
              </IconButton>
              <IconButton label={`Remove question ${i + 1}`} onClick={() => setQuestions(questions.filter((x) => x.id !== q.id))}>
                ×
              </IconButton>
            </div>
          </li>
        ))}
      </ol>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}

      <div className="flex gap-2">
        <label htmlFor={`${base}-new`} className="sr-only">
          New question
        </label>
        <input
          id={`${base}-new`}
          value={draft}
          maxLength={MAX_QUESTION_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={questions.length >= MAX_QUESTIONS ? `Maximum ${MAX_QUESTIONS} questions` : "Add a question for this patient"}
          className={inputClass}
          disabled={questions.length >= MAX_QUESTIONS}
        />
        <Button type="button" variant="secondary" onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </div>

      <div className="rounded-lg border border-dashed border-slate-300 p-3">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={saveAs} onChange={(e) => setSaveAs(e.target.checked)} className="size-4 rounded border-slate-300" />
          Also save these questions as a reusable questionnaire
        </label>
        {saveAs ? (
          <input name="save_as_set_name" placeholder="Questionnaire name, e.g. Headache follow-up" maxLength={120} required className={cx(inputClass, "mt-2")} />
        ) : null}
      </div>
    </fieldset>
  );
}

function IconButton({ label, children, ...props }: React.ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="grid size-8 place-items-center rounded-md text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-30"
      {...props}
    >
      {children}
    </button>
  );
}
