import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import type { Agent } from "./agent.ts";
import { coding } from "./coding.ts";
import type { Conversation } from "./context.ts";
import { createLead } from "./phases.ts";
import { runTools } from "./tools.ts";

const gate: Agent["gate"] = async () => {};
const frontend = { gate, emit: () => {}, record: () => {} };

function phaseCall(id: string, brief: string) {
  return { type: "tool_use", id, name: "run_phase", input: { brief } } as Anthropic.ToolUseBlock;
}

test("each phase starts empty, with only its brief", async () => {
  const runs: { conversation: Conversation; task: string }[] = [];
  const lead = createLead(coding, frontend, async (_agent, conversation, task) => {
    runs.push({ conversation: structuredClone(conversation), task });
    conversation.messages.push({ role: "user", content: task });
    return `did ${task}`;
  });

  const results = await runTools(lead.registry, [phaseCall("a", "one"), phaseCall("b", "two")]);

  assert.deepEqual(runs, [
    { conversation: { messages: [], tokens: 0 }, task: "one" },
    { conversation: { messages: [], tokens: 0 }, task: "two" },
  ]);
  assert.deepEqual(results.map((result) => result.content), ["did one", "did two"]);
});

test("a phase has the working tools and the same gate, but cannot start phases", async () => {
  let worker: Agent | undefined;
  const lead = createLead(coding, frontend, async (agent) => {
    worker = agent;
    return "done";
  });

  await runTools(lead.registry, [phaseCall("a", "one")]);

  const names = (agent?: Agent) => agent?.registry.map(({ definition }) => definition.name);
  assert.deepEqual(names(worker), ["list_files", "search", "read_file", "write_file", "edit_file", "bash"]);
  assert.deepEqual(names(lead), [...(names(worker) ?? []), "run_phase"]);
  assert.equal(worker?.gate, gate);
  assert.ok(worker?.system.startsWith(coding.system));
  assert.ok(lead.system.startsWith(coding.system));
});

test("the transcript tells a phase from the lead", async () => {
  const authors: (string | undefined)[] = [];
  const record: Agent["record"] = (_entry, by) => authors.push(by);
  const lead = createLead(coding, { ...frontend, record }, async (agent) => {
    agent.record({ role: "user", content: "one" });
    return "done";
  });

  await runTools(lead.registry, [phaseCall("a", "one")]);

  assert.deepEqual(authors, ["phase"]);
});

test("a phase without a note says so", async () => {
  const lead = createLead(coding, frontend, async () => "");
  const [result] = await runTools(lead.registry, [phaseCall("a", "one")]);

  assert.match(String(result?.content), /no note/);
});
