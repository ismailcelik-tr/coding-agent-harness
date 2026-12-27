import assert from "node:assert/strict";
import { mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { createBudget, createGate } from "./guardrails.ts";

function toolUse(name: string, input: unknown) {
  return { type: "tool_use", id: "a", name, input } as Anthropic.ToolUseBlock;
}

function usage(input: number, output: number, cached = 0) {
  return { input_tokens: input, output_tokens: output, cache_read_input_tokens: cached } as Anthropic.Usage;
}

const GATED = [
  { name: "write_file", input: { path: "a.txt", content: "" }, asks: true },
  { name: "edit_file", input: { path: "a.txt" }, asks: true },
  { name: "bash", input: { command: "ls" }, asks: true },
  { name: "click", input: { name: "Buy" }, asks: true },
  { name: "fill_field", input: { label: "Email", text: "a" }, asks: true },
  { name: "open_page", input: { url: "https://example.com" }, asks: false },
  { name: "list_files", input: { path: "." }, asks: false },
  { name: "read_file", input: { path: "src/env.ts" }, asks: false },
  { name: "read_file", input: { path: ".env" }, asks: true },
  { name: "read_file", input: { path: "app/.ENV.local" }, asks: true },
  { name: "read_file", input: { path: ".env/." }, asks: true },
];

for (const { name, input, asks } of GATED) {
  test(`${asks ? "asks" : "does not ask"} before ${name} ${JSON.stringify(input)}`, async () => {
    let questions = 0;
    const gate = createGate(async () => {
      questions += 1;
      return "y";
    });

    await gate(toolUse(name, input));

    assert.equal(questions, asks ? 1 : 0);
  });
}

test("asks before read_file follows a link to a .env file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "harness-"));
  await writeFile(join(folder, ".env"), "KEY=1");
  await symlink(".env", join(folder, "settings"));
  await symlink(tmpdir(), join(folder, "out"));
  const gate = createGate(async () => "n");

  await assert.rejects(gate(toolUse("read_file", { path: join(folder, "settings") })), /declined/);
  await assert.rejects(gate(toolUse("read_file", { path: `${folder}/out/../settings` })), /declined/);
});

for (const answer of ["y", " YES "]) {
  test(`runs the call on ${JSON.stringify(answer)}`, async () => {
    await createGate(async () => answer)(toolUse("bash", { command: "ls" }));
  });
}

for (const answer of ["", "n", "yep, but later"]) {
  test(`declines the call on ${JSON.stringify(answer)}`, async () => {
    await assert.rejects(createGate(async () => answer)(toolUse("bash", { command: "ls" })), /declined/);
  });
}

test("the budget runs out of model calls", () => {
  const budget = createBudget({ steps: 2, tokens: 1000 });

  budget.add(usage(1, 1));
  assert.equal(budget.spent(), undefined);

  budget.add(usage(1, 1));
  assert.match(budget.spent() ?? "", /2 model calls/);
});

test("the budget counts input, cached and output tokens", () => {
  const budget = createBudget({ steps: 10, tokens: 100 });

  budget.add(usage(50, 9, 40));
  assert.equal(budget.spent(), undefined);

  budget.add(usage(0, 1));
  assert.match(budget.spent() ?? "", /100 tokens/);
});
