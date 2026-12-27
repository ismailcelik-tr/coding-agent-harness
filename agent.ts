import Anthropic from "@anthropic-ai/sdk";
import { codingTools } from "./coding.ts";
import { compact, type Conversation, needsCompaction } from "./context.ts";
import { countTokens, createBudget, type Gate } from "./guardrails.ts";
import { printCompaction, printEvent, printStop, printToolCall, printUsage } from "./print.ts";
import { runTools } from "./tools.ts";

const MODEL = process.env.MODEL ?? "gemma4:12b";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:11434";
const MAX_OUTPUT_TOKENS = 16_000;
const MAX_SUMMARY_TOKENS = 1_000;

const SYSTEM = `You are a coding agent working in one project folder.
Look at the files before you answer. Do not guess what they contain.
Do what the user asked and nothing more, then stop and answer briefly.
If no tool can do what the user asked, say so.
Long tool results are cut. To see another part, use bash with grep or sed -n.`;

const SUMMARIZE = `Stop here. Do not call a tool and do not continue the task.
Summarize this conversation in at most 10 short lines, for someone who cannot see it.
First list every fact and preference the user stated, even if unrelated to the task.
Then list what was done, which files matter, facts found, and what is left to do.`;

// Ollama ignores the key, but the SDK requires one.
const client = new Anthropic({ baseURL: BASE_URL, apiKey: "ollama" });

// The parts every request starts with. Keep them identical, so the server can
// reuse its work on them.
const prefix = {
  model: MODEL,
  system: SYSTEM,
  tools: codingTools.map(({ definition }) => definition),
};

export async function runAgent(conversation: Conversation, task: string, gate: Gate) {
  const budget = createBudget();

  async function summarize(older: Anthropic.MessageParam[]) {
    const response = await client.messages.create({
      ...prefix,
      max_tokens: MAX_SUMMARY_TOKENS,
      thinking: { type: "disabled" },
      messages: [...older, { role: "user", content: SUMMARIZE }],
    });
    budget.add(response.usage);

    const summary = response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    printCompaction(summary);
    return summary;
  }

  conversation.messages.push({ role: "user", content: task });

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
      printEvent(event);
    }

    const response = await stream.finalMessage();
    budget.add(response.usage);
    conversation.tokens = countTokens(response.usage);
    printUsage(response.usage, startedAt);

    // Keep every block, not just the text: later calls need the full history.
    conversation.messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      return;
    }

    // Every tool_use needs its tool_result, all in one user message.
    const results = await runTools(codingTools, response.content, async (call) => {
      printToolCall(call);
      await gate(call);
    });
    conversation.messages.push({ role: "user", content: results });

    const spent = budget.spent();
    if (spent) {
      printStop(spent);
      return;
    }
  }
}
