/**
 * Creates (or updates) the Bolna voice agent this app calls with, plus its extractions.
 *
 *   npm run bolna:setup                  # create a new "Clinic Intake" agent, print its id
 *   npm run bolna:setup -- --update      # update the agent in BOLNA_AGENT_ID (prompt, welcome, webhook)
 *   npm run bolna:setup -- --update --extractions-only   # only sync bolna/dispositions.json
 *   npm run bolna:setup -- --test        # run the agent's extractions on a sample transcript (no call)
 *
 * Voice, transcriber and telephony settings are copied from BOLNA_TEMPLATE_AGENT_ID (an agent
 * you already tuned in the Bolna dashboard), so the new agent sounds the same. The template is
 * only read, never changed.
 *
 * Reads BOLNA_API_KEY, BOLNA_AGENT_ID, BOLNA_TEMPLATE_AGENT_ID and optional BOLNA_WEBHOOK_URL /
 * BOLNA_WEBHOOK_SECRET from .env.local.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const API = "https://api.bolna.ai";
const ROOT = path.resolve(import.meta.dirname, "..");

type Json = Record<string, unknown>;

async function bolna(method: string, url: string, body?: unknown): Promise<Json> {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.BOLNA_API_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} → HTTP ${res.status}: ${text.slice(0, 800)}`);
  return text ? (JSON.parse(text) as Json) : {};
}

function promptFromMarkdown(): { prompt: string; welcome: string } {
  const md = readFileSync(path.join(ROOT, "bolna/agent-prompt.md"), "utf8");
  const prompt = md.match(/```text\n([\s\S]*?)\n```/)?.[1];
  const welcome = md.match(/^> (Hello[^\n]+)$/m)?.[1];
  if (!prompt || !welcome) throw new Error("Couldn't find the prompt or welcome message in bolna/agent-prompt.md");
  return { prompt, welcome };
}

const HANGUP_PROMPT =
  "End the call when any of these is true: the agent has given the closing line after the interview; " +
  "the person said they are not the patient and the patient is unavailable; the call reached voicemail " +
  "and the short message was left; the patient declined or said it is not a good time and the agent said goodbye; " +
  "the agent gave emergency guidance and closed. Otherwise keep the call going.";

async function buildTask(): Promise<Json> {
  const templateId = process.env.BOLNA_TEMPLATE_AGENT_ID;
  if (!templateId) throw new Error("Set BOLNA_TEMPLATE_AGENT_ID to an agent whose voice and telephony settings should be copied.");
  const template = await bolna("GET", `/v2/agent/${templateId}`);
  const tasks = (template.tasks as Json[] | undefined) ?? [];
  const conv = tasks.find((t) => t.task_type === "conversation");
  if (!conv) throw new Error("The template agent has no conversation task.");
  const task = structuredClone(conv) as Json & { tools_config: Json; task_config: Json };

  const tools = task.tools_config;
  // The template's multilingual block carries phrases written for its own prompt; this app's
  // prompt handles English/Hindi itself, and the transcriber runs in Hinglish mode.
  tools.multilingual_config = null;
  const transcriber = tools.transcriber as Json | undefined;
  if (transcriber) {
    transcriber.language = "hi";
    transcriber.hinglish_mode = true;
  }

  task.task_config = {
    ...task.task_config,
    call_terminate: 480,
    hangup_after_silence: 15,
    hangup_after_LLMCall: true,
    call_cancellation_prompt: HANGUP_PROMPT,
    voicemail: true,
    check_user_online_message: { en: "Hello, are you still on the line?", hi: "Hello, क्या आप अभी भी लाइन पर हैं?" },
  };
  return task;
}

function agentConfig(task: Json, welcome: string): Json {
  const webhook = process.env.BOLNA_WEBHOOK_URL || null;
  const cfg: Json = {
    agent_name: "Clinic Intake",
    agent_type: "other",
    agent_welcome_message: welcome,
    webhook_url: webhook,
    tasks: [task],
    call_summary_enabled: false,
  };
  if (webhook && process.env.BOLNA_WEBHOOK_SECRET) cfg.webhook_headers = { "x-webhook-secret": process.env.BOLNA_WEBHOOK_SECRET };
  return cfg;
}

async function createDispositions(agentId: string) {
  const spec = JSON.parse(readFileSync(path.join(ROOT, "bolna/dispositions.json"), "utf8")) as {
    category: string;
    model: string;
    dispositions: Json[];
  };
  const existing = await bolna("GET", `/dispositions/?agent_id=${agentId}`);
  const list = ((existing.agent_dispositions as Json[] | undefined) ?? []).filter((d) => d.category === spec.category);
  const wanted = new Set(spec.dispositions.map((d) => String(d.name)));
  // Remove extractions in our category that are no longer in bolna/dispositions.json.
  for (const d of list.filter((d) => !wanted.has(String(d.name)))) {
    await bolna("DELETE", `/dispositions/${d.id}`);
    console.log(`Removed extraction ${String(d.name)}.`);
  }
  const have = new Set(list.map((d) => String(d.name)));
  const missing = spec.dispositions.filter((d) => !have.has(String(d.name)));
  if (missing.length === 0) {
    console.log("Extractions already present.");
    return;
  }
  await bolna("POST", "/dispositions/bulk", {
    agent_id: agentId,
    dispositions: missing.map((d) => ({ category: spec.category, model: spec.model, ...d })),
  });
  console.log(`Created ${missing.length} extraction(s) in category "${spec.category}".`);
}

const SAMPLE_TRANSCRIPT = `assistant: Hello, this is the AI intake assistant calling from Mehta Family Clinic. May I speak with Asha?
user: Yes, this is Asha.
assistant: I'm calling to ask a few questions before your appointment so Dr. Ananya Mehta can prepare. Is now a good time?
user: Yes, go ahead.
assistant: What is the main reason for your visit?
user: I've had a headache on the left side for about two weeks.
assistant: How bad is it, from 0 to 10?
user: Around six out of ten, it's hard to focus at work.
assistant: Any allergies?
user: Penicillin gives me a rash.
assistant: Which medicines are you taking?
user: Paracetamol 500 milligrams, twice a day.
assistant: Thank you. I've noted everything for Dr. Ananya Mehta. Goodbye.`;

async function main() {
  if (!process.env.BOLNA_API_KEY) throw new Error("BOLNA_API_KEY is not set.");
  const args = new Set(process.argv.slice(2));

  if (args.has("--test")) {
    const id = process.env.BOLNA_AGENT_ID;
    const out = await bolna("POST", `/v2/agent/${id}/dispositions/test`, { transcript: SAMPLE_TRANSCRIPT });
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const { prompt, welcome } = promptFromMarkdown();
  const task = await buildTask();
  const body = { agent_config: agentConfig(task, welcome), agent_prompts: { task_1: { system_prompt: prompt } } };

  if (args.has("--update")) {
    const id = process.env.BOLNA_AGENT_ID;
    if (!id) throw new Error("BOLNA_AGENT_ID is not set.");
    if (id === process.env.BOLNA_TEMPLATE_AGENT_ID) throw new Error("Refusing to overwrite the template agent.");
    if (!args.has("--extractions-only")) await bolna("PUT", `/v2/agent/${id}`, body);
    await createDispositions(id);
    console.log(`Updated agent ${id}.`);
    return;
  }

  const created = await bolna("POST", "/v2/agent", body);
  const id = String(created.agent_id);
  await createDispositions(id);
  console.log(`Created agent ${id}.\nSet BOLNA_AGENT_ID and NEXT_PUBLIC_BOLNA_AGENT_ID to this id.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
