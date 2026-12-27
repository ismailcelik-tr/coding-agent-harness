import Anthropic from "@anthropic-ai/sdk";
import { codingTools } from "./coding.ts";
import { printEvent, printToolCall } from "./print.ts";
import { runTools } from "./tools.ts";

const MODEL = process.env.MODEL ?? "gemma4:12b";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:11434";
const MAX_OUTPUT_TOKENS = 16_000;

// Ollama ignores the key, but the SDK requires one.
const client = new Anthropic({ baseURL: BASE_URL, apiKey: "ollama" });

export async function runAgent(messages: Anthropic.MessageParam[]) {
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

    // Keep every block, not just the text: later calls need the full history.
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      return;
    }

    for (const block of response.content) {
      if (block.type === "tool_use") {
        printToolCall(block);
      }
    }

    // Every tool_use needs its tool_result, all in one user message.
    messages.push({ role: "user", content: await runTools(codingTools, response.content) });
  }
}
