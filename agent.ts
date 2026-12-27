import Anthropic from "@anthropic-ai/sdk";
import { codingTools } from "./coding.ts";
import { createBudget, type Gate } from "./guardrails.ts";
import { printEvent, printStop, printToolCall } from "./print.ts";
import { runTools } from "./tools.ts";

const MODEL = process.env.MODEL ?? "gemma4:12b";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:11434";
const MAX_OUTPUT_TOKENS = 16_000;

// Ollama ignores the key, but the SDK requires one.
const client = new Anthropic({ baseURL: BASE_URL, apiKey: "ollama" });

export async function runAgent(messages: Anthropic.MessageParam[], gate: Gate) {
  const budget = createBudget();

  while (true) {
    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      tools: codingTools.map(({ definition }) => definition),
      messages,
    });

    for await (const event of stream) {
      printEvent(event);
    }

    const response = await stream.finalMessage();
    budget.add(response.usage);

    // Keep every block, not just the text: later calls need the full history.
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      return;
    }

    // Every tool_use needs its tool_result, all in one user message.
    const results = await runTools(codingTools, response.content, async (call) => {
      printToolCall(call);
      await gate(call);
    });
    messages.push({ role: "user", content: results });

    const spent = budget.spent();
    if (spent) {
      printStop(spent);
      return;
    }
  }
}
