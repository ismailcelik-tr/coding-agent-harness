import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { createTranscript } from "./transcript.ts";

beforeEach(async () => {
  process.chdir(await mkdtemp(join(tmpdir(), "harness-")));
});

test("a transcript keeps one line per entry, also after a restart", async () => {
  const record = createTranscript("a");
  record({ role: "user", content: "Fix\nthe bug." });
  record({ role: "assistant", content: "Reading." }, "phase");
  createTranscript("a")({ role: "summary", content: "Read a." });

  const text = await readFile(".sessions/a.jsonl", "utf8").catch(() => "");
  const lines = text.split("\n").filter(Boolean).map((line) => JSON.parse(line));

  assert.deepEqual(lines.map(({ by, role, content }) => [by, role, content]), [
    ["lead", "user", "Fix\nthe bug."],
    ["phase", "assistant", "Reading."],
    ["lead", "summary", "Read a."],
  ]);
  assert.ok(lines.every(({ at }) => !Number.isNaN(Date.parse(at))));
});
