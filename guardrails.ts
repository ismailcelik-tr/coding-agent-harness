import { basename, resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

const LIMITS = { steps: 25, tokens: 300_000 };
const ASK_FIRST = new Set(["write_file", "edit_file", "bash", "click", "fill_field"]);
const SECRET_FILE = /^\.env(\..+)?$/i;

export type Gate = (call: Anthropic.ToolUseBlock) => Promise<void>;

function readsSecret({ name, input }: Anthropic.ToolUseBlock) {
  const { path } = (input ?? {}) as { path?: unknown };
  return name === "read_file" && typeof path === "string" && SECRET_FILE.test(basename(resolve(path)));
}

export function createGate(ask: (question: string) => Promise<string>): Gate {
  return async (call) => {
    if (!ASK_FIRST.has(call.name) && !readsSecret(call)) {
      return;
    }

    const answer = (await ask(`allow ${call.name}? y/N `)).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      throw new Error("The user declined this call. Do not retry it or work around it. Ask what to do instead.");
    }
  };
}

export function countTokens(usage: Anthropic.Usage) {
  const cached = (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  return usage.input_tokens + cached + usage.output_tokens;
}

export function createBudget(limits = LIMITS) {
  let steps = 0;
  let tokens = 0;

  return {
    add(usage: Anthropic.Usage) {
      steps += 1;
      tokens += countTokens(usage);
    },

    // Says which limit was reached, if any.
    spent() {
      if (steps >= limits.steps) {
        return `${steps} model calls`;
      }

      if (tokens >= limits.tokens) {
        return `${tokens} tokens`;
      }
    },
  };
}
