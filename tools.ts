import type Anthropic from "@anthropic-ai/sdk";
import { fit, MAX_RESULT_CHARS } from "./context.ts";

export type Tool = {
  definition: Anthropic.Tool;
  run: (input: unknown) => Promise<string>;
};

// What an agent is for: its instructions and the tools it can use.
export type Domain = {
  system: string;
  registry: Tool[];
};

// Every parameter is a required string. `params` maps each name to its description.
export function tool<Name extends string>(
  name: string,
  description: string,
  params: Record<Name, string>,
  run: (args: Record<Name, string>) => Promise<string>,
): Tool {
  const names = Object.keys(params) as Name[];
  const properties = Object.fromEntries(
    names.map((param) => [param, { type: "string", description: params[param] }]),
  );

  return {
    definition: { name, description, input_schema: { type: "object", properties, required: names } },
    run: async (input) => {
      const args = (input ?? {}) as Record<Name, string>;
      for (const param of names) {
        if (typeof args[param] !== "string") {
          throw new Error(`${param} must be a string.`);
        }
      }

      return run(args);
    },
  };
}

async function runTool(registry: Tool[], call: Anthropic.ToolUseBlock) {
  const match = registry.find(({ definition }) => definition.name === call.name);
  if (!match) {
    throw new Error(`Unknown tool: ${call.name}`);
  }

  return match.run(call.input);
}

// `before` runs ahead of each call and stops it by throwing.
export async function runTools(
  registry: Tool[],
  content: Anthropic.ContentBlock[],
  before: (call: Anthropic.ToolUseBlock) => Promise<void> = async () => {},
) {
  const calls = content.filter((block) => block.type === "tool_use");
  const limit = Math.floor(MAX_RESULT_CHARS / calls.length);
  const results: Anthropic.ToolResultBlockParam[] = [];

  for (const call of calls) {
    const result = { type: "tool_result", tool_use_id: call.id } as const;
    try {
      await before(call);
      results.push({ ...result, content: fit(await runTool(registry, call), limit) });
    } catch (error) {
      // The model can recover from an error it can see.
      const message = error instanceof Error ? error.message : String(error);
      results.push({ ...result, content: fit(message, limit), is_error: true });
    }
  }

  return results;
}
