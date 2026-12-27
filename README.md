# coding-agent-harness

A coding agent harness built by hand, one piece at a time, in TypeScript.
It runs on a local model, so no API key is needed.

The model only takes messages and returns a message. The harness is everything
around it: memory, tools, permissions, limits and context.

## Requirements

- Node.js 24+
- [Ollama](https://ollama.com) with a model that supports tool calling

## Run

```sh
ollama pull gemma4:12b
npm install
npm start
```

Exit with `Ctrl+C`.

| Variable | Default | Purpose |
|---|---|---|
| `MODEL` | `gemma4:12b` | Model name |
| `BASE_URL` | `http://localhost:11434` | Server that speaks the Anthropic Messages API |

## Why the Anthropic SDK with a local model?

The SDK is an HTTP client for the Messages API format. Ollama serves the same
format at `/v1/messages`, so the model behind it can be anything.

## Progress

- [x] Conversation loop with in-memory history
- [ ] File reading and the tool loop
- [ ] Tool registry: list, write, edit, shell
- [ ] Budgets and permission gate
- [ ] Context limits and compaction
- [ ] Phases with fresh contexts

## License

[MIT](LICENSE)
