import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runAgent } from "./agent.ts";
import { createCoding } from "./coding.ts";
import type { Conversation } from "./context.ts";
import type { AgentEvent, Emit } from "./events.ts";
import { createGate } from "./guardrails.ts";
import { createLead } from "./phases.ts";
import { createTranscript, FOLDER } from "./transcript.ts";

const coding = await createCoding();

const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type Saved = {
  id: string;
  conversation: Conversation;
  events: AgentEvent[];
};

export type Session = Saved & {
  running: boolean;
  resolveAnswer?: (text: string) => void;
};

const fileOf = (id: string) => join(FOLDER, `${id}.json`);

export function createSession(): Session {
  return { id: crypto.randomUUID(), conversation: { messages: [], tokens: 0 }, events: [], running: false };
}

export async function findSession(id: string, open: Map<string, Session>) {
  if (open.has(id) || !SESSION_ID.test(id)) {
    return open.get(id);
  }

  try {
    const saved = JSON.parse(await readFile(fileOf(id), "utf8")) as Saved;
    // Another request may have opened it while this one was reading.
    const session = open.get(id) ?? { ...saved, running: false };
    open.set(id, session);
    return session;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

async function save({ id, conversation, events }: Session) {
  await mkdir(FOLDER, { recursive: true });
  const draft = `${fileOf(id)}.tmp`;
  await writeFile(draft, JSON.stringify({ id, conversation, events } satisfies Saved));
  await rename(draft, fileOf(id));
}

export function record(events: AgentEvent[], event: AgentEvent) {
  const last = events.at(-1);
  if ((event.type === "thinking" || event.type === "text") && last?.type === event.type) {
    last.text += event.text;
    return;
  }

  events.push({ ...event });
}

export function answer(session: Session, text: string) {
  if (!session.resolveAnswer) {
    return false;
  }

  session.resolveAnswer(text);
  session.resolveAnswer = undefined;
  return true;
}

export async function runTask(session: Session, task: string, watch: Emit, run = runAgent) {
  const emit: Emit = (event) => {
    record(session.events, event);
    watch(event);
  };

  const ask = (question: string) =>
    new Promise<string>((resolve) => {
      session.resolveAnswer = (text) => {
        emit({ type: "answer", text });
        resolve(text);
      };
      emit({ type: "question", text: question.trim() });
    });

  session.running = true;
  emit({ type: "task", text: task });

  try {
    await run(createLead(coding, { gate: createGate(ask), emit, record: createTranscript(session.id) }), session.conversation, task);
  } catch (error) {
    emit({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }

  record(session.events, { type: "done" });
  try {
    await save(session);
  } finally {
    session.running = false;
    watch({ type: "done" });
  }
}
