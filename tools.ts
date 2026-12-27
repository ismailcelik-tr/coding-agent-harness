import type Anthropic from "@anthropic-ai/sdk";

export type Tool = {
  definition: Anthropic.Tool;
  run: (input: unknown) => Promise<string>;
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
  const results: Anthropic.ToolResultBlockParam[] = [];

  for (const block of content) {
    if (block.type !== "tool_use") {
      continue;
    }

    const result = { type: "tool_result", tool_use_id: block.id } as const;
    try {
      await before(block);
      results.push({ ...result, content: await runTool(registry, block) });
    } catch (error) {
      // The model can recover from an error it can see.
      const message = error instanceof Error ? error.message : String(error);
      results.push({ ...result, content: message, is_error: true });
    }
  }

  return results;
}
