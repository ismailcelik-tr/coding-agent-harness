import { createInterface } from "node:readline/promises";
import { styleText } from "node:util";
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.MODEL ?? "gemma4:12b";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:11434";
const MAX_OUTPUT_TOKENS = 16_000;

// Ollama ignores the key, but the SDK requires one.
const client = new Anthropic({ baseURL: BASE_URL, apiKey: "ollama" });

const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on("close", () => process.exit(0));

const messages: Anthropic.MessageParam[] = [];

function print(event: Anthropic.MessageStreamEvent) {
  if (event.type === "content_block_start" && event.content_block.type === "thinking") {
    process.stdout.write(styleText("dim", "\nthinking> "));
    return;
  }

  if (event.type === "content_block_start" && event.content_block.type === "text") {
    process.stdout.write("\nagent> ");
    return;
  }

  if (event.type === "content_block_stop") {
    process.stdout.write("\n");
    return;
  }

  if (event.type !== "content_block_delta") {
    return;
  }

  if (event.delta.type === "thinking_delta") {
    process.stdout.write(styleText("dim", event.delta.thinking));
  }

  if (event.delta.type === "text_delta") {
    process.stdout.write(event.delta.text);
  }
}

while (true) {
  const ask = (await terminal.question("\nyou> ")).trim();
  if (!ask) {
    continue;
  }

  messages.push({ role: "user", content: ask });

  const stream = client.messages.stream({
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    messages,
  });

  for await (const event of stream) {
    print(event);
  }

  const response = await stream.finalMessage();

  // Keep every block, not just the text: later calls need the full history.
  messages.push({ role: "assistant", content: response.content });
}
