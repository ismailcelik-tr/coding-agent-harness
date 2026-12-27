import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fit, MAX_GIT_CHARS, MAX_INSTRUCTIONS_CHARS } from "./context.ts";
import { type Domain, tool } from "./tools.ts";

const COMMAND_TIMEOUT_MS = 60_000;
const NO_MATCHES = 1;
// The gate asks before it opens a .env file. Search must not be a way around that.
const SKIPPED = [
  "--exclude-dir=.git",
  "--exclude-dir=node_modules",
  "--exclude-dir=.sessions",
  "--exclude=.[eE][nN][vV]",
  "--exclude=.[eE][nN][vV].*",
];
const PATH = "Path relative to the project root, e.g. src/index.ts";

const SYSTEM = `You are a coding agent working in one project folder.
Look at the files before you answer. Do not guess what they contain.
Do what the user asked and nothing more, then stop and answer briefly.
If no tool can do what the user asked, say so.
Long tool results are cut in the middle. In a long file, search first, then use read_file with only the lines you need.`;

// Without this, the model runs git for facts it already has.
const KNOWN_STATE = "You already know the Git state below. Use it instead of running git, unless files changed since.";

// Follows links. The last parts of the path may not exist yet.
async function realTarget(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  // Writing to a broken link would create the file it points to.
  if (await lstat(path).catch(() => undefined)) {
    throw new Error(`${path} is a broken link.`);
  }

  return join(await realTarget(dirname(path)), basename(path));
}

async function resolveInProject(path: string) {
  const target = await realTarget(resolve(path));
  const fromRoot = relative(await realpath(process.cwd()), target);
  if (fromRoot.split(sep)[0] === ".." || isAbsolute(fromRoot)) {
    throw new Error(`${path} leads outside the project, directly or through a link. File tools cannot open it. Tell the user.`);
  }

  return target;
}

function runCommand(command: string) {
  return new Promise<string>((done, fail) => {
    execFile("bash", ["-c", command], { timeout: COMMAND_TIMEOUT_MS }, (error, stdout, stderr) => {
      const output = stdout + stderr;
      if (!error) {
        done(output || "(no output)");
        return;
      }

      const reason = error.killed ? `Stopped after ${COMMAND_TIMEOUT_MS / 1000} seconds` : `Exit code ${error.code}`;
      fail(new Error(`${reason}\n${output}`));
    });
  });
}

// Arguments go to grep as they are. A shell would run parts of the text.
function grep(text: string, path: string) {
  const args = ["-rniIF", ...SKIPPED, "-e", text, "--", path];

  return new Promise<string>((done, fail) => {
    execFile("grep", args, { timeout: COMMAND_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (stdout) {
        done(stdout.trimEnd());
        return;
      }

      if (error && error.code !== NO_MATCHES) {
        fail(new Error(stderr || error.message));
        return;
      }

      done("(no matches)");
    });
  });
}

function pickLines(text: string, range: string) {
  if (!range) {
    return text;
  }

  const [, from, to] = (/^(\d+)-(\d+)$/.exec(range) ?? []).map(Number);
  if (!from || !to || from > to) {
    throw new Error("lines must look like 20-60, or be empty for the whole file.");
  }

  const lines = text.split("\n");
  if (from > lines.length) {
    throw new Error(`The file has only ${lines.length} line(s).`);
  }

  return lines.slice(from - 1, to).join("\n");
}

const registry = [
  tool(
    "list_files",
    "List the files and folders in one folder of this project. Folders end with a slash.",
    { path: "Folder relative to the project root. Use . for the root." },
    async ({ path }) => {
      const entries = await readdir(await resolveInProject(path), { withFileTypes: true });
      const names = entries.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
      return names.sort().join("\n") || "(empty folder)";
    },
  ),

  tool(
    "search",
    "Find text in the files of this project. Returns file:line:text for each match. Skips .env files and node_modules.",
    {
      text: "The exact text to find. Upper and lower case are the same.",
      path: "File or folder relative to the project root. Use . for the whole project.",
    },
    async ({ text, path }) => {
      if (!text) {
        throw new Error("text must not be empty.");
      }

      return grep(text, relative(await realpath("."), await resolveInProject(path)) || ".");
    },
  ),

  tool(
    "read_file",
    "Read a text file in this project, or some of its lines.",
    { path: PATH, lines: "Lines to read, e.g. 20-60. Use an empty string for the whole file." },
    async ({ path, lines }) => pickLines(await readFile(await resolveInProject(path), "utf8"), lines.trim()),
  ),

  tool(
    "write_file",
    "Create a file, or replace all of its contents. To change part of an existing file, use edit_file.",
    { path: PATH, content: "The full contents of the file." },
    async ({ path, content }) => {
      const target = await resolveInProject(path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
      return `Wrote ${path}.`;
    },
  ),

  tool(
    "edit_file",
    "Replace one piece of text in a file. Fails unless old_text appears exactly once.",
    {
      path: PATH,
      old_text: "The exact text to replace, with enough surrounding lines to be unique.",
      new_text: "The text to put in its place.",
    },
    async ({ path, old_text, new_text }) => {
      if (!old_text) {
        throw new Error("old_text must not be empty.");
      }

      const target = await resolveInProject(path);
      const before = await readFile(target, "utf8");
      const count = before.split(old_text).length - 1;
      if (count !== 1) {
        throw new Error(`old_text was found ${count} times in ${path}. It must appear exactly once.`);
      }

      // A function keeps $ patterns in new_text literal.
      await writeFile(target, before.replace(old_text, () => new_text));
      return `Edited ${path}.`;
    },
  ),

  tool(
    "bash",
    "Run a bash command in the project root and return its output. Commands cannot ask for input.",
    { command: "The command to run." },
    ({ command }) => runCommand(command),
  ),
];

export const coding: Domain = { system: SYSTEM, registry };

async function describeProject() {
  const [status, commits, instructions] = await Promise.all([
    runCommand("git status --short --branch").catch(() => "(not a Git repository)"),
    runCommand("git log --oneline -5").catch(() => ""),
    resolveInProject("AGENTS.md").then((path) => readFile(path, "utf8")).catch(() => ""),
  ]);

  const parts = [KNOWN_STATE, `Git status:\n${fit(status.trim(), MAX_GIT_CHARS)}`];
  if (commits) {
    parts.push(`Latest commits:\n${fit(commits.trim(), MAX_GIT_CHARS)}`);
  }

  if (instructions) {
    parts.push(`AGENTS.md, the instructions of this project:\n${fit(instructions.trim(), MAX_INSTRUCTIONS_CHARS)}`);
  }

  return parts.join("\n\n");
}

// Call it once per process: a system prompt that changes resets the cache.
export async function createCoding(): Promise<Domain> {
  return { ...coding, system: `${SYSTEM}\n\n${await describeProject()}` };
}
