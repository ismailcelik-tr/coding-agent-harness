import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import type { runAgent } from "./agent.ts";
import type { AgentEvent } from "./events.ts";
import { answer, createSession, findSession, record, runTask } from "./session.ts";

type Run = typeof runAgent;

const reply = (text: string): Run => async (agent, conversation, task) => {
  conversation.messages.push({ role: "user", content: task }, { role: "assistant", content: text });
  agent.emit({ type: "text", text });
  return text;
};

const types = (events: AgentEvent[]) => events.map((event) => event.type);

beforeEach(async () => {
  process.chdir(await mkdtemp(join(tmpdir(), "harness-")));
});

test("record joins streamed pieces of the same kind", () => {
  const events: AgentEvent[] = [];
  const pieces: AgentEvent[] = [
    { type: "thinking", text: "a" },
    { type: "thinking", text: "b" },
    { type: "text", text: "c" },
    { type: "phase", state: "started" },
    { type: "phase", state: "finished" },
  ];

  for (const piece of pieces) {
    record(events, piece);
  }

  assert.deepEqual(events, [
    { type: "thinking", text: "ab" },
    { type: "text", text: "c" },
    { type: "phase", state: "started" },
    { type: "phase", state: "finished" },
  ]);
  assert.deepEqual(pieces[0], { type: "thinking", text: "a" });
});

test("a session survives a restart", async () => {
  const session = createSession();
  const seen: AgentEvent[] = [];
  await runTask(session, "Hi", (event) => seen.push(event), reply("Hello"));

  const restored = await findSession(session.id, new Map());

  assert.deepEqual(types(seen), ["task", "text", "done"]);
  assert.deepEqual(restored?.events, session.events);
  assert.deepEqual(restored?.conversation, session.conversation);
  assert.equal(restored?.running, false);
});

test("an unknown or unsafe id finds nothing", async () => {
  assert.equal(await findSession(crypto.randomUUID(), new Map()), undefined);
  assert.equal(await findSession("../package", new Map()), undefined);
});

test("a question waits for its answer", async () => {
  const session = createSession();
  let ran = false;
  const run: Run = async (agent) => {
    await agent.gate({ type: "tool_use", id: "a", name: "bash", input: { command: "ls" } } as Parameters<typeof agent.gate>[0]);
    ran = true;
    return "";
  };

  assert.equal(answer(session, "y"), false);

  const task = runTask(session, "List files", () => {}, run);
  assert.equal(session.running, true);
  assert.equal(ran, false);
  assert.deepEqual(types(session.events), ["task", "question"]);

  assert.equal(answer(session, "y"), true);
  await task;

  assert.equal(ran, true);
  assert.equal(session.running, false);
  assert.deepEqual(types(session.events), ["task", "question", "answer", "done"]);
});

test("the transcript is on disk before the task ends", async () => {
  const session = createSession();
  let written = "";
  await runTask(session, "Hi", () => {}, async (agent) => {
    agent.record({ role: "user", content: "Hi" });
    written = await readFile(`.sessions/${session.id}.jsonl`, "utf8").catch(() => "");
    return "";
  });

  assert.match(written, /"content":"Hi"/);
});

test("a failure ends the task and is saved", async () => {
  const session = createSession();
  await runTask(session, "Hi", () => {}, async () => {
    throw new Error("model is offline");
  });

  assert.deepEqual(session.events.slice(1), [{ type: "error", message: "model is offline" }, { type: "done" }]);
  assert.equal(session.running, false);
  assert.deepEqual(await readdir(".sessions"), [`${session.id}.json`]);
});
