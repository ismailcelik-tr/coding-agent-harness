# CLAUDE.md

A coding agent harness in TypeScript, built step by step on a local model.

## Commands

- `npm start`: run the agent (needs Ollama running)
- `npm run typecheck`: type check; run before every commit

## Rules

- Node runs the `.ts` files directly. No build step, so only erasable
  TypeScript syntax: no `enum`, no parameter properties. Use `as const`
  objects instead of enums. Import local files with the `.ts` extension.
- `@anthropic-ai/sdk` is the only runtime dependency.
- `messages` is append-only. Push the whole `response.content`, never only
  the text.
- The default model is local. Ollama does not support `cache_control`,
  `tool_choice`, token counting or server-side compaction.
- One step per commit. Each step leaves a working agent and updates the
  Progress list in `README.md`.
