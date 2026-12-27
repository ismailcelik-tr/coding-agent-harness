import { styleText } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";

export function printEvent(event: Anthropic.MessageStreamEvent) {
  if (event.type === "content_block_start" && event.content_block.type === "thinking") {
    process.stdout.write(styleText("dim", "\nthinking> "));
    return;
  }

  if (event.type === "content_block_start" && event.content_block.type === "text") {
    process.stdout.write("\nagent> ");
    return;
  }

  if (event.type === "content_block_stop") {
    process.stdout.write("\n");
    return;
  }

  if (event.type !== "content_block_delta") {
    return;
  }

  if (event.delta.type === "thinking_delta") {
    process.stdout.write(styleText("dim", event.delta.thinking));
  }

  if (event.delta.type === "text_delta") {
    process.stdout.write(event.delta.text);
  }
}

export function printToolCall(call: Anthropic.ToolUseBlock) {
  console.log(styleText("cyan", `\ntool> ${call.name} ${JSON.stringify(call.input)}`));
}

export function printStop(spent: string) {
  console.log(styleText("yellow", `\nstopped> ${spent} used on this task. Send a message to continue.`));
}

export function printUsage(usage: Anthropic.Usage, startedAt: number) {
  const cached = usage.cache_read_input_tokens ?? 0;
  const prompt = usage.input_tokens + cached;
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(styleText("dim", `usage> ${prompt} prompt tokens (${cached} cached), ${usage.output_tokens} out, ${seconds}s`));
}

export function printCompaction(summary: string) {
  console.log(styleText("yellow", `\ncompact> older messages replaced with a summary:\n${summary}`));
}

export function printPhase(state: "started" | "finished") {
  console.log(styleText("magenta", `\nphase> ${state}`));
}
