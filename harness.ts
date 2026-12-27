import { createInterface } from "node:readline/promises";
import { runAgent } from "./agent.ts";
import { createBrowsing } from "./browser.ts";
import { createCoding } from "./coding.ts";
import type { Conversation } from "./context.ts";
import { createGate } from "./guardrails.ts";
import { createLead } from "./phases.ts";
import { print } from "./print.ts";

const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on("close", () => process.exit(0));

const ask = (question: string) => terminal.question(question);
const domain = process.argv[2] === "browser" ? createBrowsing(ask) : await createCoding();
const lead = createLead(domain, { gate: createGate(ask), emit: print });
const conversation: Conversation = { messages: [], tokens: 0 };

while (true) {
  const task = (await ask("\nyou> ")).trim();
  if (!task) {
    continue;
  }

  await runAgent(lead, conversation, task);
}
