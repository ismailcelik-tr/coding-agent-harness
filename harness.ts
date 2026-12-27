import { createInterface } from "node:readline/promises";
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.MODEL ?? "gemma4:12b";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:11434";
const MAX_OUTPUT_TOKENS = 16_000;

// Ollama ignores the key, but the SDK requires one.
const client = new Anthropic({ baseURL: BASE_URL, apiKey: "ollama" });

const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on("close", () => process.exit(0));

const messages: Anthropic.MessageParam[] = [];

while (true) {
  const ask = (await terminal.question("\nyou> ")).trim();
  if (!ask) {
    continue;
  }

  messages.push({ role: "user", content: ask });

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    messages,
  });

  // Keep every block, not just the text: later calls need the full history.
  messages.push({ role: "assistant", content: response.content });

  for (const block of response.content) {
    if (block.type === "text") {
      console.log(`\nagent> ${block.text}`);
    }
  }
}
