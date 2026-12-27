import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { runTools } from "./tools.ts";

function toolUse(id: string, name: string, input: unknown) {
  return { type: "tool_use", id, name, input } as Anthropic.ToolUseBlock;
}

test("reads a project file", async () => {
  const [result] = await runTools([toolUse("a", "read_file", { path: "package.json" })]);

  assert.equal(result?.tool_use_id, "a");
  assert.equal(result?.is_error, undefined);
  assert.match(String(result?.content), /"name": "coding-agent-harness"/);
});

test("returns one result per tool_use, in order", async () => {
  const text = { type: "text", text: "Reading.", citations: null } as Anthropic.TextBlock;
  const results = await runTools([
    text,
    toolUse("a", "read_file", { path: "missing.txt" }),
    toolUse("b", "read_file", { path: "package.json" }),
  ]);

  assert.deepEqual(results.map((result) => result.tool_use_id), ["a", "b"]);
  assert.deepEqual(results.map((result) => result.is_error), [true, undefined]);
});

const REJECTED = [
  { name: "a parent path", tool: "read_file", input: { path: "../secret.txt" }, message: /outside the project/ },
  { name: "an absolute path", tool: "read_file", input: { path: "/etc/hosts" }, message: /outside the project/ },
  { name: "a missing path", tool: "read_file", input: {}, message: /path must be a string/ },
  { name: "an unknown tool", tool: "fly", input: {}, message: /Unknown tool: fly/ },
];

for (const { name, tool, input, message } of REJECTED) {
  test(`returns an error for ${name}`, async () => {
    const [result] = await runTools([toolUse("a", tool, input)]);

    assert.equal(result?.is_error, true);
    assert.match(String(result?.content), message);
  });
}
