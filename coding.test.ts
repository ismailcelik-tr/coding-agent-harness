import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { coding, createCoding } from "./coding.ts";
import { MAX_INSTRUCTIONS_CHARS } from "./context.ts";

const IDENTITY = ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false"];

function git(...args: string[]) {
  execFileSync("git", [...IDENTITY, ...args], { stdio: "ignore" });
}

beforeEach(async () => {
  process.chdir(await mkdtemp(join(tmpdir(), "harness-")));
});

test("the agent starts with the state of the repository", async () => {
  git("init", "-b", "fix-login");
  git("commit", "--allow-empty", "-m", "Add login form");
  await writeFile("login.ts", "");

  const { system, registry } = await createCoding();

  assert.ok(system.startsWith(coding.system));
  assert.equal(registry, coding.registry);
  assert.match(system, /fix-login/);
  assert.match(system, /\?\? login\.ts/);
  assert.match(system, /Add login form/);
});

test("the agent starts with the instructions of the project", async () => {
  await writeFile("AGENTS.md", "Run the tests with make check.");

  assert.match((await createCoding()).system, /AGENTS\.md.*\nRun the tests with make check\./);
});

test("a folder without Git or AGENTS.md still works", async () => {
  const { system } = await createCoding();

  assert.match(system, /not a Git repository/);
  assert.doesNotMatch(system, /AGENTS\.md/);
});

test("long instructions are cut", async () => {
  await writeFile("AGENTS.md", "x".repeat(MAX_INSTRUCTIONS_CHARS + 5));

  assert.match((await createCoding()).system, /Cut: 5 of/);
});

test("instructions outside the project are not read", async () => {
  const outside = join(await mkdtemp(join(tmpdir(), "outside-")), "secret.txt");
  await writeFile(outside, "secret");
  await symlink(outside, "AGENTS.md");

  assert.doesNotMatch((await createCoding()).system, /secret/);
});
