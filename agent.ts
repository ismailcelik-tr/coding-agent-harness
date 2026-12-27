import Anthropic from "@anthropic-ai/sdk";
import { compact, type Conversation, needsCompaction } from "./context.ts";
import type { AgentEvent, Emit } from "./events.ts";
import { countTokens, createBudget, type Gate } from "./guardrails.ts";
import { type Domain, runTools } from "./tools.ts";
import type { Recorder } from "./transcript.ts";

const MODEL = process.env.MODEL ?? "gemma4:12b";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:11434";
const MAX_OUTPUT_TOKENS = 16_000;
const MAX_SUMMARY_TOKENS = 1_000;

const SUMMARIZE = `Stop here. Do not call a tool and do not continue the task.
Summarize this conversation in at most 10 short lines, for someone who cannot see it.
First list every fact and preference the user stated, even if unrelated to the task.
Then list what was done, which files matter, facts found, and what is left to do.`;

// Ollama ignores the key, but the SDK requires one.
const client = new Anthropic({ baseURL: BASE_URL, apiKey: "ollama" });

// How an agent reaches the person: permission in, events out, history on disk.
export type Frontend = {
  gate: Gate;
  emit: Emit;
  record: Recorder;
};

export type Agent = Domain & Frontend;

function textOf(content: Anthropic.ContentBlock[]) {
  return content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

function usageEvent(usage: Anthropic.Usage, startedAt: number): AgentEvent {
  const cached = usage.cache_read_input_tokens ?? 0;
  const seconds = Number(((Date.now() - startedAt) / 1000).toFixed(1));
  return { type: "usage", prompt: usage.input_tokens + cached, cached, output: usage.output_tokens, seconds };
}

// Works on the task until it is done or the budget is spent. Returns the final text.
export async function runAgent(agent: Agent, conversation: Conversation, task: string) {
  // The parts every request starts with. Keep them identical, so the server can
  // reuse its work on them.
  const prefix = {
    model: MODEL,
    system: agent.system,
    tools: agent.registry.map(({ definition }) => definition),
  };
  const budget = createBudget();

  async function summarize(older: Anthropic.MessageParam[]) {
    const response = await client.messages.create({
      ...prefix,
      max_tokens: MAX_SUMMARY_TOKENS,
      thinking: { type: "disabled" },
      messages: [...older, { role: "user", content: SUMMARIZE }],
    });
    budget.add(response.usage);

    const summary = textOf(response.content);
    agent.emit({ type: "compact", summary });
    agent.record({ role: "summary", content: summary });
    return summary;
  }

  function add(message: Anthropic.MessageParam) {
    conversation.messages.push(message);
    agent.record(message);
  }

  add({ role: "user", content: task });

  while (true) {
    if (needsCompaction(conversation)) {
      await compact(conversation, task, summarize);
    }

    const startedAt = Date.now();
    const stream = client.messages.stream({
      ...prefix,
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: conversation.messages,
    });

    for await (const event of stream) {
      if (event.type !== "content_block_delta") {
        continue;
      }

      if (event.delta.type === "thinking_delta") {
        agent.emit({ type: "thinking", text: event.delta.thinking });
      }

      if (event.delta.type === "text_delta") {
        agent.emit({ type: "text", text: event.delta.text });
      }
    }

    const response = await stream.finalMessage();
    budget.add(response.usage);
    conversation.tokens = countTokens(response.usage);
    agent.emit(usageEvent(response.usage, startedAt));

    // Keep every block, not just the text: later calls need the full history.
    add({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      return textOf(response.content);
    }

    // Every tool_use needs its tool_result, all in one user message.
    const results = await runTools(agent.registry, response.content, async (call) => {
      agent.emit({ type: "tool", name: call.name, input: call.input });
      await agent.gate(call);
    });
    add({ role: "user", content: results });

    const spent = budget.spent();
    if (spent) {
      agent.emit({ type: "stopped", reason: spent });
      return `Stopped before the task was done: ${spent} used.`;
    }
  }
}
