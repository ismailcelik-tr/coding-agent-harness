import type Anthropic from "@anthropic-ai/sdk";

// Sized for a context of 8,192 tokens, Ollama's default here. Past that, the
// oldest messages are dropped without an error.
export const MAX_RESULT_CHARS = 6_000;
const COMPACT_AT_TOKENS = 4_500;
const RECENT_MESSAGES = 2;

export type Conversation = {
  messages: Anthropic.MessageParam[];
  tokens: number;
};

export function fit(text: string, limit: number) {
  if (text.length <= limit) {
    return text;
  }

  return `${text.slice(0, limit)}\n[Cut: first ${limit} of ${text.length} characters. Ask for a smaller part.]`;
}

export function needsCompaction({ tokens }: Conversation) {
  return tokens >= COMPACT_AT_TOKENS;
}

// Replaces everything before the last exchange with a summary.
export async function compact(
  conversation: Conversation,
  task: string,
  summarize: (older: Anthropic.MessageParam[]) => Promise<string>,
) {
  const older = conversation.messages.slice(0, -RECENT_MESSAGES);
  const recent = conversation.messages.slice(-RECENT_MESSAGES);
  if (older.length < 2) {
    return;
  }

  const summary = (await summarize(older)) || "(No summary. Look again at anything you need.)";
  let content = `Summary of our conversation so far:\n${summary}`;

  // Never trust the summary with the request itself.
  if (recent.at(-1)?.content !== task) {
    content += `\n\nMy current request, word for word:\n${task}`;
  }

  conversation.messages = [{ role: "user", content }, ...recent];
  conversation.tokens = 0;
}
