import assert from "node:assert/strict";
import { access, mkdtemp, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { coding } from "./coding.ts";
import { MAX_RESULT_CHARS } from "./context.ts";
import { runTools } from "./tools.ts";

function toolUse(id: string, name: string, input: unknown) {
  return { type: "tool_use", id, name, input } as Anthropic.ToolUseBlock;
}

async function call(name: string, input: unknown) {
  const [result] = await runTools(coding.registry, [toolUse("a", name, input)]);
  assert.ok(result);
  return { content: String(result.content), isError: result.is_error === true };
}

beforeEach(async () => {
  process.chdir(await mkdtemp(join(tmpdir(), "harness-")));
  await writeFile("notes.txt", "one two two");
});

test("returns one result per tool_use, in order", async () => {
  const text = { type: "text", text: "Reading.", citations: null } as Anthropic.TextBlock;
  const results = await runTools(coding.registry, [
    text,
    toolUse("a", "read_file", { path: "missing.txt" }),
    toolUse("b", "read_file", { path: "notes.txt" }),
  ]);

  assert.deepEqual(results.map((result) => result.tool_use_id), ["a", "b"]);
  assert.deepEqual(results.map((result) => result.is_error), [true, undefined]);
});

test("a call stopped beforehand never runs and reports why", async () => {
  const [result] = await runTools(coding.registry, [toolUse("a", "write_file", { path: "notes.txt", content: "" })], async () => {
    throw new Error("declined");
  });

  assert.equal(result?.is_error, true);
  assert.equal(result?.content, "declined");
  assert.equal(await readFile("notes.txt", "utf8"), "one two two");
});

test("cuts long results, sharing the limit between calls", async () => {
  await writeFile("long.txt", "x".repeat(MAX_RESULT_CHARS + 1));
  const read = (id: string) => toolUse(id, "read_file", { path: "long.txt" });

  const [alone] = await runTools(coding.registry, [read("a")]);
  const [shared] = await runTools(coding.registry, [read("a"), read("b")]);

  assert.match(String(alone?.content), /Cut: 1 of/);
  assert.match(String(shared?.content), new RegExp(`Cut: ${MAX_RESULT_CHARS / 2 + 1} of`));
});

test("read_file returns the contents", async () => {
  assert.deepEqual(await call("read_file", { path: "notes.txt" }), { content: "one two two", isError: false });
});

test("write_file creates missing folders", async () => {
  const { isError } = await call("write_file", { path: "src/deep/a.txt", content: "hi" });

  assert.equal(isError, false);
  assert.equal(await readFile("src/deep/a.txt", "utf8"), "hi");
});

test("list_files marks folders", async () => {
  await call("write_file", { path: "src/a.txt", content: "" });

  assert.equal((await call("list_files", { path: "." })).content, "notes.txt\nsrc/");
});

test("edit_file replaces a unique text literally", async () => {
  const { isError } = await call("edit_file", { path: "notes.txt", old_text: "one", new_text: "$& 1" });

  assert.equal(isError, false);
  assert.equal(await readFile("notes.txt", "utf8"), "$& 1 two two");
});

test("bash runs in the project and returns its output", async () => {
  const { content, isError } = await call("bash", { command: "pwd; echo oops >&2" });

  assert.equal(isError, false);
  assert.equal(content, `${await realpath(process.cwd())}\noops\n`);
});

test("bash reports a failure with its output", async () => {
  const { content, isError } = await call("bash", { command: "echo before; exit 3" });

  assert.equal(isError, true);
  assert.match(content, /Exit code 3/);
  assert.match(content, /before/);
});

test("a link that stays in the project works", async () => {
  await symlink("notes.txt", "link.txt");

  assert.deepEqual(await call("read_file", { path: "link.txt" }), { content: "one two two", isError: false });
});

test("a link out of the project is refused", async () => {
  const outside = await mkdtemp(join(tmpdir(), "outside-"));
  await writeFile(join(outside, "secret.txt"), "secret");
  await symlink(outside, "out");

  const read = await call("read_file", { path: "out/secret.txt" });
  const write = await call("write_file", { path: "out/new/a.txt", content: "" });

  assert.match(read.content, /outside the project/);
  assert.match(write.content, /outside the project/);
  await assert.rejects(access(join(outside, "new")));
});

test("a link to a missing file is refused", async () => {
  const target = join(await mkdtemp(join(tmpdir(), "outside-")), "new.txt");
  await symlink(target, "broken");

  const { content } = await call("write_file", { path: "broken", content: "" });

  assert.match(content, /broken link/);
  await assert.rejects(access(target));
});

const REJECTED = [
  { name: "a parent path", tool: "read_file", input: { path: "../secret.txt" }, message: /outside the project/ },
  { name: "an absolute path", tool: "write_file", input: { path: "/etc/x", content: "" }, message: /outside the project/ },
  { name: "a missing input", tool: "read_file", input: {}, message: /path must be a string/ },
  { name: "an unknown tool", tool: "fly", input: {}, message: /Unknown tool: fly/ },
  { name: "an ambiguous edit", tool: "edit_file", input: { path: "notes.txt", old_text: "two", new_text: "x" }, message: /found 2 times/ },
  { name: "an edit without a match", tool: "edit_file", input: { path: "notes.txt", old_text: "ten", new_text: "x" }, message: /found 0 times/ },
  { name: "an empty edit target", tool: "edit_file", input: { path: "notes.txt", old_text: "", new_text: "x" }, message: /old_text must not be empty/ },
];

for (const { name, tool, input, message } of REJECTED) {
  test(`returns an error for ${name}`, async () => {
    const { content, isError } = await call(tool, input);

    assert.equal(isError, true);
    assert.match(content, message);
    assert.equal(await readFile("notes.txt", "utf8"), "one two two");
  });
}
