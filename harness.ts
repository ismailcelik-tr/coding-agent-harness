import { createInterface } from "node:readline/promises";
import { runAgent } from "./agent.ts";
import type { Conversation } from "./context.ts";
import { createGate } from "./guardrails.ts";
import { createLead } from "./phases.ts";

const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on("close", () => process.exit(0));

const lead = createLead(createGate((question) => terminal.question(question)));
const conversation: Conversation = { messages: [], tokens: 0 };

while (true) {
  const ask = (await terminal.question("\nyou> ")).trim();
  if (!ask) {
    continue;
  }

  await runAgent(lead, conversation, ask);
}
