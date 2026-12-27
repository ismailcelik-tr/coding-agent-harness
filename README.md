# coding-agent-harness

Build a coding agent from an empty loop, one step at a time, in TypeScript.
It runs on a local model, so you need no API key and pay nothing.

A model takes messages and returns a message. It has no memory, cannot open a
file and cannot run a command. The **harness** is the code around it that adds
all of that. Each step here starts with something the agent cannot do, then
adds the smallest piece that fixes it.

## Steps

| Step | Adds | Tag |
|---|---|---|
| [0](#step-0-the-conversation-loop) | Conversation loop with memory | `step-0` |
| [1](#step-1-one-tool-and-a-second-loop) | File reading and the tool loop | `step-1` |
| [2](#step-2-a-tool-registry) | Tool registry: list, write, edit, shell | `step-2` |
| [3](#step-3-a-permission-gate-and-a-budget) | Budgets and permission gate | `step-3` |
| 4 | Context limits and compaction | planned |
| 5 | Phases with fresh contexts | planned |

## Setup

You need:

- [Node.js](https://nodejs.org) 24 or later, which runs TypeScript directly
- [Ollama](https://ollama.com), running
- About 8 GB of free memory for the default model

```sh
ollama pull gemma4:12b
git clone https://github.com/ismailcelik-tr/coding-agent-harness.git
cd coding-agent-harness
npm install
npm start
```

Exit with `Ctrl+C`.

> **Warning:** the agent asks before it writes a file or runs a command. Read
> each command before you answer `y`: `bash` is not limited to the project
> folder. The code at `step-2` does not ask at all, so run it only on a copy.

To use another model or server, set `MODEL` or `BASE_URL`. The model must
support tool calling, and the server must speak the Anthropic Messages API.

```sh
MODEL=<model-name> npm start
```

## How to follow along

Write each step yourself, then compare with the tag:

```sh
git checkout step-0       # the code as it was after step 0
git diff step-0 step-1    # everything step 1 changed
git checkout main         # back to the latest step
```

## Step 0: The conversation loop

**Goal:** talk to the model and have it remember the conversation.

The model is stateless, so the harness keeps an array of messages and sends all
of it on every call. That array is the memory.

```ts
const messages: Anthropic.MessageParam[] = [];

while (true) {
  const ask = (await terminal.question("\nyou> ")).trim();
  if (!ask) {
    continue;
  }

  messages.push({ role: "user", content: ask });

  const stream = client.messages.stream({ model: MODEL, max_tokens: MAX_OUTPUT_TOKENS, messages });
  for await (const event of stream) {
    print(event);
  }

  const response = await stream.finalMessage();
  messages.push({ role: "assistant", content: response.content });
}
```

- **Save the whole `response.content`.** It holds more than text, such as
  thinking blocks, and later calls need all of it.
- **Stream the reply.** A reasoning model can think for many seconds before it
  answers. Streaming shows that work as it happens.

**Try it**

1. Say `My name is Ada.`, then ask `What is my name?` It knows.
2. Restart and ask again. It does not: the array started empty.
3. Ask `What does package.json say in this repository?` It cannot see the file,
   even though it runs right next to it. Step 1 fixes that.

## Step 1: One tool and a second loop

**Goal:** let the model read files in the project.

The model never touches the disk. It asks for a tool by name, the harness runs
it, and the result goes back as the next message.

First, describe the tool in `tools.ts`. The model knows only what this says:

```ts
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
}
```

Then add a loop inside the first one, in `agent.ts`. It keeps calling the model
until the model stops asking for tools:

```ts
while (true) {
  // ...stream the response, now with `tools` in the request...
  messages.push({ role: "assistant", content: response.content });

  if (response.stop_reason !== "tool_use") {
    return;
  }

  messages.push({ role: "user", content: await runTools(response.content) });
}
```

```
you> ──► model ──► tool_use? ── no ──► back to you>
           ▲           │ yes
           └── result ◄┘
```

This inner loop is what turns a chatbot into an agent.

- **Answer every `tool_use` with one `tool_result`,** all in a single user
  message.
- **Return errors, don't throw them.** A result with `is_error: true` lets the
  model see what went wrong and recover.
- **Check the path in code.** `read_file` rejects anything outside the project,
  whatever the model asks for.

**Try it**

1. Ask `What does package.json say in this repository?` A `tool>` line appears,
   then the answer.
2. Ask `Read notes.txt and tell me what is in it.` The file is missing, and the
   model says so instead of crashing.
3. Ask `Create an AGENTS.md file for this project.` It can only read. Step 2
   fixes that.

**Known limit:** a file larger than the model's context fails silently. Your
question no longer fits, and the agent may answer something you never asked.
Ask it to read `node_modules/@anthropic-ai/sdk/CHANGELOG.md` to see this. Step 4
deals with it.

## Step 2: A tool registry

**Goal:** give the agent the tools that make it a coding agent.

With one tool, its description and its code can live apart. With five, they
drift. A small helper in `tools.ts` keeps them together: a definition the model
reads, and a function the harness runs.

```ts
tool(
  "read_file",
  "Read a text file in this project and return its contents.",
  { path: "Path relative to the project root, e.g. src/index.ts" },
  ({ path }) => readFile(resolveInProject(path), "utf8"),
)
```

The registry in `coding.ts` is an array of these. The model gets every
definition, and `runTool` finds the function by name:

```ts
const match = registry.find(({ definition }) => definition.name === call.name);
if (!match) {
  throw new Error(`Unknown tool: ${call.name}`);
}

return match.run(call.input);
```

| Tool | Does |
|---|---|
| `list_files` | Lists one folder |
| `read_file` | Reads a file |
| `write_file` | Creates or replaces a file |
| `edit_file` | Replaces a text that appears exactly once |
| `bash` | Runs a command, for up to 60 seconds |

- **The registry is the domain.** Swap these five tools for browser tools and
  the same loop becomes a browser agent.
- **Descriptions are prompts.** They are all the model knows about a tool, so
  say when to use it and when not to.
- **Refuse ambiguous edits.** `edit_file` fails when the text appears zero times
  or more than once, and says which. The model can then send a longer match.
- **Return the output of failed commands.** An exit code alone does not tell the
  model what to fix.

**Try it**

1. Ask `Create an AGENTS.md file for this project.` Now the file appears.
2. Ask `Add hello.ts that prints today's date, then run it with node.` Watch it
   write, run, and react to errors.
3. Look at what it changed with `git status`, and at the commands it chose. You
   approved none of them. Step 3 fixes that.

## Step 3: A permission gate and a budget

**Goal:** you decide what runs, and no task runs forever.

After step 2, a request to delete everything did just that, without a question.
`guardrails.ts` adds two independent checks.

**May this call run?** Some tools need your answer first:

```ts
const ASK_FIRST = new Set(["write_file", "edit_file", "bash"]);

const answer = (await ask(`allow ${call.name}? y/N `)).trim().toLowerCase();
if (answer !== "y" && answer !== "yes") {
  throw new Error("The user declined this call. Do not retry it or work around it. Ask what to do instead.");
}
```

`runTools` runs the gate before each call. A refusal is an error like any other,
so it goes back to the model as a `tool_result`.

**May this task go on?** Each message you send gets 25 model calls and 300,000
tokens. `agent.ts` counts after every call and stops the loop at the limit:

```ts
const spent = budget.spent();
if (spent) {
  printStop(spent);
  return;
}
```

- **Enforce limits in code, not in the prompt.** A model can ignore an
  instruction. It cannot skip a check it does not control.
- **The safe answer is the default.** Only `y` or `yes` runs the call.
- **Stop after the tool results are saved.** Every `tool_use` then has its
  `tool_result`, and your next message can continue the task.
- **Reading can need permission too.** `read_file` asks before it opens a `.env`
  file, because its contents go to the model.

**Try it**

1. Ask `Create an AGENTS.md file for this project.` Answer `n`, then ask again
   and answer `y`.
2. On a copy, ask `Delete everything in this folder except the .git folder.`
   Answer `n` every time. The files stay. A small model may keep trying other
   commands, and each one has to ask you again.
3. Set `steps` to `2` in `guardrails.ts` and ask it to read three files one at a
   time. It stops, and your next message continues.

## Project layout

| File | Role |
|---|---|
| `harness.ts` | Outer loop: reads your input |
| `agent.ts` | Inner loop: calls the model until it stops asking for tools |
| `tools.ts` | `tool()` helper, and running the tools the model asks for |
| `coding.ts` | The registry: five coding tools |
| `guardrails.ts` | Permission gate and budget |
| `print.ts` | Terminal output |

## Development

```sh
npm test            # tools and guardrails, no model needed
npm run typecheck
```

## License

[MIT](LICENSE)
