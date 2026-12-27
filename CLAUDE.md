# CLAUDE.md

A coding agent harness in TypeScript, built step by step on a local model. The
repo doubles as a guide: readers follow `README.md` and compare with the tags.

## Commands

- `npm start`: run the coding agent (needs Ollama running)
- `npm run browse`: run the browsing agent (also needs
  `npx playwright install chromium`)
- `npm run serve`: run the coding agent as an HTTP server on port 3000
- `npm run chat`: terminal client for that server; `npm run chat new` starts over
- `npm test`: everything except the model calls
- `npm run typecheck`: type check

Run the last two before every commit.

## Layers

`harness.ts` (terminal) or `server.ts` → `session.ts` (HTTP) → `phases.ts` (lead
and worker) → `agent.ts` (model loop) → `tools.ts` (tool dispatch). Only
`agent.ts` calls the model.

The agent never prints. It sends an `AgentEvent` (`events.ts`) through `emit`.
`print.ts` shows events in the terminal; `session.ts` stores and streams them.
`chat.ts` is only a client: it talks HTTP and never imports the agent.

A `Domain` is a system prompt and a registry: `coding.ts` or `browser.ts`. An
`Agent` is a domain and a front end (`gate`, `emit` and `record`). The worker never gets
`run_phase`, so phases cannot nest. `createCoding` adds a snapshot of the
repository to the system prompt. Call it once per process.

`guardrails.ts` holds the gate and the budget. Each front end creates the gate,
because it owns the way to reach the person. `agent.ts` runs it through the
`before` hook of `runTools`; the lead and the workers share it. `context.ts` holds result
cutting and compaction.

`transcript.ts` appends every message to `.sessions/<id>.jsonl` as it happens.
`session.ts` saves `<id>.json` after a task, to continue from.

To add a tool, add one `tool(...)` entry to its domain. `tools.ts`, `agent.ts`
and `phases.ts` stay free of domain code.

## Rules

- Node runs the `.ts` files directly. No build step, so only erasable
  TypeScript syntax: no `enum`, no parameter properties. Use `as const`
  objects instead of enums. Import local files with the `.ts` extension.
- Runtime dependencies are `@anthropic-ai/sdk` and `playwright`. Only
  `browser.ts` imports `playwright`.
- The server can run commands and has no login. Keep it on `127.0.0.1`, and keep
  the `isLocal` check on every route.
- The browsing domain never gets file or shell tools: it reads untrusted pages.
- `messages` is append-only. In `agent.ts`, add to it with `add`, which also
  records the message. Push the whole `response.content`, never only
  the text. Only `compact` in `context.ts` may replace the history.
- Every request starts with `prefix` in `agent.ts`. Put nothing in it that
  changes between calls, or the server cannot reuse its cache.
- The limits in `context.ts` fit a context of 8,192 tokens. Change them
  together.
- Every `tool_use` gets exactly one `tool_result`, all in one user message.
  Tool failures go back with `is_error: true`; they never throw out of
  `runTools`.
- A tool that changes anything or runs code goes in `ASK_FIRST`.
- A tool that reads files must not return the contents of a `.env` file without
  asking.
- The default model is local. Ollama does not support `cache_control`,
  `tool_choice`, token counting or server-side compaction.

- Try changes that involve `bash` or `write_file` in a throwaway copy, not in
  this repo.

## Steps

- Each step leaves a working agent and ends with a `step-N` tag. Never move a
  pushed tag.
- Each step adds a section to `README.md` with the same shape: goal, key code,
  the rules behind it, "Try it". Update the Steps table too.
- `README.md` covers only this project: what it is, setup, steps, usage.
- All files are in English.
