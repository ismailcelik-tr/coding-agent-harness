import { createInterface } from "node:readline/promises";
import type Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "./agent.ts";
import { createGate } from "./guardrails.ts";

const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on("close", () => process.exit(0));

const gate = createGate((question) => terminal.question(question));
const messages: Anthropic.MessageParam[] = [];

while (true) {
  const ask = (await terminal.question("\nyou> ")).trim();
  if (!ask) {
    continue;
  }

  messages.push({ role: "user", content: ask });
  await runAgent(messages, gate);
}
