import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

const ROOT = process.cwd();

export const tools: Anthropic.Tool[] = [
  {
    name: "read_file",
    description: "Read a text file in this project and return its contents.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the project root, e.g. src/index.ts" },
      },
      required: ["path"],
    },
  },
];

function resolveInProject(path: unknown) {
  if (typeof path !== "string") {
    throw new Error("path must be a string.");
  }

  const absolute = resolve(ROOT, path);
  const fromRoot = relative(ROOT, absolute);
  if (fromRoot.split("/")[0] === ".." || isAbsolute(fromRoot)) {
    throw new Error(`${path} is outside the project. Use a path relative to the project root.`);
  }

  return absolute;
}

async function runTool(name: string, input: unknown) {
  const args = (input ?? {}) as Record<string, unknown>;

  if (name === "read_file") {
    return readFile(resolveInProject(args.path), "utf8");
  }

  throw new Error(`Unknown tool: ${name}`);
}

export async function runTools(content: Anthropic.ContentBlock[]) {
  const results: Anthropic.ToolResultBlockParam[] = [];

  for (const block of content) {
    if (block.type !== "tool_use") {
      continue;
    }

    const result = { type: "tool_result", tool_use_id: block.id } as const;
    try {
      results.push({ ...result, content: await runTool(block.name, block.input) });
    } catch (error) {
      // The model can recover from an error it can see.
      const message = error instanceof Error ? error.message : String(error);
      results.push({ ...result, content: message, is_error: true });
    }
  }

  return results;
}
