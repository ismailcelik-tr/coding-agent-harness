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
| [4](#step-4-context-limits-and-compaction) | Context limits and compaction | `step-4` |
| [5](#step-5-phases) | Phases with fresh contexts | `step-5` |
| [6](#step-6-a-different-domain) | A browsing agent on the same loop | `step-6` |
| [7](#step-7-the-harness-as-a-service) | HTTP server with sessions that survive a restart | `step-7` |
| [8](#step-8-a-client-for-the-server) | A terminal client for the server | `step-8` |
| [9](#step-9-closing-two-gaps) | Checks that follow links, and cuts that keep the end | `step-9` |
| [10](#step-10-knowing-the-repository) | Git state and `AGENTS.md` in the prompt | `step-10` |
| [11](#step-11-search-and-line-ranges) | Search, and reading part of a file | `step-11` |
| [12](#step-12-a-transcript-that-keeps-everything) | A full record of every message on disk | `step-12` |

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
npm start           # coding agent
```

For the browsing agent from step 6, download its browser once:

```sh
npx playwright install chromium
npm run browse      # browsing agent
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

Run `npm install` after you switch, since step 6 adds a dependency. Keep your own
code on its own branch, because `main` moves when a step is added.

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

**Known limit at this step:** a file larger than the model's context fails silently. Your
question no longer fits, and the agent may answer something you never asked.
Ask it to read `node_modules/@anthropic-ai/sdk/CHANGELOG.md` to see this. Step 4
deals with it.

**Known gap until step 9:** the path check does not follow links. A link inside the
project can lead out of it.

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

## Step 4: Context limits and compaction

**Goal:** keep long tasks inside the model's context.

Every call sends the whole conversation again, so each file the agent reads
makes all later calls bigger. The default context here is 8,192 tokens. Past
that, the oldest messages are dropped without an error, your question first.

**Cut long results.** `runTools` limits the results of one step to 6,000
characters in total, and says what is missing:

```ts
return `${text.slice(0, limit)}\n[Cut: first ${limit} of ${text.length} characters. Ask for a smaller part.]`;
```

**Compact early.** At 4,500 tokens, `context.ts` asks the model to summarize the
conversation, then replaces everything before the last exchange:

```ts
conversation.messages = [{ role: "user", content }, ...recent];
```

**Keep the start of every request identical.** The server can then reuse the work
it did on the last call. The usage line shows how much:

```
usage> 3631 prompt tokens (2677 cached), 84 out, 6.2s
```

This step also adds a short system prompt that tells the model its role, and how
to read a long file in parts.

- **Leave room before the limit.** The next tool result and the reply must still
  fit after the check.
- **Never trust the summary with the request.** The harness puts your current
  request back word for word.
- **A summary loses detail.** Tell the model what must survive. Without that, it
  dropped a fact the user had stated, because it had nothing to do with the task.
- **Compaction resets the cache.** The history changes, so the next call starts
  almost from zero. Do it rarely.

**Try it**

1. Ask `Read node_modules/@anthropic-ai/sdk/CHANGELOG.md and tell me the newest
   version.` This is the file that made the agent lose the question in step 1.
2. Say `My lucky number is 47. Read README.md, then agent.ts, then coding.ts,
   then tools.ts, one at a time.` Watch the prompt grow until `compact>` appears.
3. Ask `What is my lucky number?` The original message is gone. Only the summary
   can answer.

To use a larger context, raise it in Ollama and change the two limits in
`context.ts` to match.

**Known gap until step 9:** only the start of a long result is kept. A failed
command often explains itself in its last lines, and those are lost.

## Step 5: Phases

**Goal:** finish long jobs without one long conversation.

Every extra step is another chance to go wrong. If each step works 99% of the
time, a job of 120 steps in a row finishes about 30% of the time. Compaction
keeps such a job inside the context, but it does not make it more reliable.

A phase is one part of the job, done by a fresh agent. It starts with an empty
history, sees only its brief, and returns a short note.

```
you> ──► lead ──► run_phase(brief) ──► worker: own history, own budget
          ▲                               │
          └───────── short note ◄─────────┘
```

`runAgent` already is a whole agent, so a phase is just a tool that calls it:

```ts
const runPhase = tool("run_phase", "Hand one part of the job to a fresh agent...", { brief: "..." },
  async ({ brief }) => runAgent(worker, { messages: [], tokens: 0 }, brief),
);
```

For that, `runAgent` now takes an `Agent`, made of a system prompt, tools and a
gate, and returns its final text. The lead and the worker are two such agents.

- **The brief is all the worker knows.** Exact paths and facts from earlier
  notes must be in it.
- **The note is all the lead sees.** The files a worker reads never enter the
  lead's history, which stays small.
- **The lead checks each note.** If a part failed, it can run that part again
  instead of starting the job over.
- **Workers cannot start phases.** They get the coding tools only, so phases
  never nest.
- **The gate still applies.** A worker asks you before it writes or runs
  anything.
- **Each phase has its own budget.** A job with many phases can use far more
  than 25 model calls in total.

**Try it**

1. Ask `Count the lines in package.json, then the lines in package-lock.json.
   Use phases.` Look for `phase> started` and `phase> finished`.
2. Ask `Use phases: describe README.md, then coding.ts, then guardrails.ts, each
   in one sentence.` Compare the prompt tokens inside a phase with those of the
   lead after it.
3. Ask something small, such as `What is the license in package.json?` It needs
   no phase.

## Step 6: A different domain

**Goal:** turn the coding agent into a browsing agent without touching the loop.

A domain is a system prompt and a registry. `browser.ts` is a second one, next
to `coding.ts`, and `harness.ts` picks between them:

```ts
const domain = process.argv[2] === "browser" ? createBrowsing(ask) : coding;
const lead = createLead(domain, createGate(ask));
```

The loop, budget, compaction and phases stay as they were.

| Tool | Does |
|---|---|
| `open_page` | Opens an address and returns the page text |
| `list_links` | Lists links that contain some text |
| `find_text` | Finds text on a page that was cut |
| `click` | Clicks a link or button |
| `fill_field` | Types into a field |
| `ask_person` | Asks you to make a choice |

[Playwright](https://playwright.dev) drives a separate Chromium with an empty
profile, so the agent has none of your logins or cookies.

- **Give each domain only its own tools.** This agent reads pages that anyone can
  write, so it gets no file or shell access. A page that tries to trick it finds
  little to misuse.
- **Page text is data.** The system prompt says so, but a model can still be
  fooled. The missing tools and the gate are what protect you.
- **The gate follows the risk.** Reading a page is free. `click` and
  `fill_field` can send or buy something, so they ask first.
- **Some choices belong to the person.** With `ask_person` the model can ask in
  the middle of a task instead of guessing.
- **Refuse ambiguous clicks.** Like `edit_file`, `click` fails unless the name
  matches exactly one link or button.

**Try it** with `npm run browse`:

1. Ask `Open https://news.ycombinator.com and tell me the titles and points of
   the top 3 stories.` Compare the answer with the page.
2. Ask `Open either https://example.com or https://example.org, but ask me which
   one first.` An `answer>` prompt appears.
3. Ask `Read package.json.` It cannot: this agent has no file tools.

To hide the browser window, run `HEADLESS=1 npm run browse`.

## Step 7: The harness as a service

**Goal:** use the agent from any program, and keep a conversation after a restart.

Until now the agent wrote straight to the terminal, and the history died with
the process. Two changes fix that.

**The agent sends events.** It no longer prints. It calls `emit`, and the front
end decides what to do with each event:

```ts
agent.emit({ type: "tool", name: call.name, input: call.input });
```

`harness.ts` passes `print`. `server.ts` writes each event to the HTTP response
as one line of JSON. The loop does not know which one it is talking to.

**A session holds the history.** `session.ts` saves the messages and the events
to `.sessions/<id>.json` after each task.

| Route | Does |
|---|---|
| `POST /sessions` | Creates a session and returns its `id` |
| `POST /sessions/:id/events` | Sends `{"text": "..."}` and streams the events |
| `POST /sessions/:id/answers` | Answers a waiting question, such as `allow bash? y/N` |
| `GET /sessions/:id/events` | Returns everything that happened so far |

- **Permission becomes a message.** The gate still waits for a person. The
  question goes out as an event and the answer comes in as a request.
- **The task does not depend on the client.** If the client leaves, the task goes
  on. Read the result later with `GET`.
- **One task per session at a time.** Two tasks writing to one history would mix
  it up, so the second request gets a `409`.
- **Keep it on your machine.** This server can run commands and has no login. It
  listens on `127.0.0.1` only, and refuses requests that a web page sends through
  another host name.

A task that is running when the server stops is lost. Only finished tasks are
saved. To use another port, set `PORT`.

These routes are for programs, not for typing by hand. Step 8 adds a client, and
that is the easy way to try this step.

## Step 8: A client for the server

**Goal:** talk to the server as easily as to the terminal agent.

`chat.ts` looks like `npm start`, but holds no agent. It sends your text, shows
the events, and sends back your answer when the agent asks for permission:

```ts
print(event);
if (event.type === "question") {
  await reply(id, event.text);
}
```

It shows events with the same `print` as the terminal agent, since both speak
`AgentEvent`.

- **The client carries the session id.** It keeps the last one in
  `.sessions/last`, so you never see it.
- **The client can leave at any time.** When it comes back, it asks any waiting
  question again and shows how the task ended.

**Try it.** Start the server in one terminal and the client in another:

```sh
npm run serve
npm run chat
```

1. Say `My name is Ada.` Stop both with `Ctrl+C`, start both again, and ask
   `What is my name?` In step 0 it forgot. Now it knows.
2. Ask `Create hi.txt containing the word hi.` Press `Ctrl+C` in the client at
   the `y/N` question, then run `npm run chat` again. The question is still there.
3. Run `npm run chat new` to start a new conversation.

## Step 9: Closing two gaps

**Goal:** fix two pieces of code from earlier steps that looked right.

**The path check read the name, not the file.** `docs/hosts` looks like a path
inside the project. If `docs` is a link to `/etc`, it is not. `coding.ts` now
follows links before it compares:

```ts
const target = await realTarget(resolve(path));
const fromRoot = relative(await realpath(process.cwd()), target);
```

`write_file` can name a file that does not exist yet, and `realpath` fails on
those. `realTarget` then checks the closest folder that does exist. The gate had
the same gap: a link to `.env` was read without a question.

**The cut dropped the useful part.** `fit` kept the first 6,000 characters. A test
run prints its failures last, so the model saw what passed and not what broke. Now
it keeps both ends:

```ts
return `${head}\n[Cut: ${text.length - limit} of ${text.length} characters missing here. Ask for a smaller part.]\n${tail}`;
```

- **Check what a path opens, not how it is spelled.** One file can have many
  names.
- **Put the notice where the gap is.** Otherwise the model reads the two ends as
  one text.
- **Start a fix with a failing test.** The old tests passed with both gaps open.
- **`bash` is still not limited.** The path check covers the file tools only. For
  commands, your answer to `y/N` is the check.

**Try it**

1. Run `ln -s /etc docs`, then ask `Read docs/hosts.` The tool refuses. The model
   may try `bash` next, so answer `n`. At `step-8` the file is read without a
   question. Remove the link with `rm docs`.
2. Ask `Read README.md and quote its last line.` One read is enough, because the
   end of the file is still there. At `step-8` it was cut off.

## Step 10: Knowing the repository

**Goal:** the agent starts with the facts it would otherwise have to look up.

`Fix the tests` means little on its own. Which command runs them? What did you
change since the last commit? The agent can find out with its tools, but only if
it thinks of looking, and each call costs time.

`createCoding` in `coding.ts` collects this before the first message:

```ts
const [status, commits, instructions] = await Promise.all([
  runCommand("git status --short --branch").catch(() => "(not a Git repository)"),
  runCommand("git log --oneline -5").catch(() => ""),
  resolveInProject("AGENTS.md").then((path) => readFile(path, "utf8")).catch(() => ""),
]);
```

The result goes at the end of the system prompt. `AGENTS.md` is a file where a
project tells coding agents how to work in it.

- **Take the snapshot once.** The system prompt starts every request. If it
  changed between calls, the server could not reuse its work.
- **Tell the model to use it.** With the facts alone, the model still ran `git`
  first. One more sentence, "use it instead of running git", made that rare. It
  is still only a request: a small model sometimes looks anyway.
- **Keep it small.** It is part of every call. Git output is cut at 500 characters
  each and `AGENTS.md` at 1,500.
- **Instructions are not permissions.** `AGENTS.md` can come from someone else.
  It can steer the model, but the gate still asks you.

**Try it.** Restart the agent after each change, since it looks only once.

1. Ask `Which branch am I on, and what was the last commit?` It usually answers
   without a tool. At `step-9` it has to run `git`, and asks you first.
2. Run `echo "End every answer with the word Roger." > AGENTS.md`, restart and say
   `Hi.` Then remove the file with `rm AGENTS.md`.

## Step 11: Search and line ranges

**Goal:** the agent finds and reads the right part of a file without asking you.

Until now it had two ways to look inside a long file: read all of it and lose the
middle, or run `grep` through `bash`, which stops for your `y`. Looking is
harmless, so it should not need permission. Two changes in `coding.ts` fix that.

**A `search` tool.** It runs `grep`, but only `grep`:

```ts
const args = ["-rniIF", ...SKIPPED, "-e", text, "--", path];
execFile("grep", args, ...);
```

**Lines for `read_file`.** It takes a range such as `20-60`, or an empty string for
the whole file. A search result names the line, so the model knows what to ask for.
The notice in a cut result now names the missing lines too:

```
[Cut: 17402 of 23402 characters missing here, in lines 68-470 of this result. Ask for a smaller part.]
```

- **A narrow tool needs no permission.** `bash` can do anything, so it has to ask.
  `search` can only look.
- **Never build a command from the model's text.** `execFile` passes each argument
  as it is. In a shell, a search for `$(rm -rf .)` would run it.
- **A new tool can go around an old rule.** The gate asks before `read_file` opens
  `.env`, but a search of the whole project would print its lines. So `SKIPPED`
  leaves those files out.
- **Tools work best as a pair.** Search finds the line, `read_file` shows what is
  around it.

**Try it**

1. Ask `Where is MAX_RESULT_CHARS used?` You should see `search` and no question.
   At `step-10` a search meant `bash`, which asks first.
2. Ask `Find the heading "Step 5: Phases" in README.md and tell me its goal.` That
   part is in the middle of a long file. It may read the whole
   file first. When that is cut, it searches and reads only a few lines.
3. Run `echo "KEY=needle" > .env` in a copy and ask `Search for needle.` The `.env`
   file is not in the result.

## Step 12: A transcript that keeps everything

**Goal:** see exactly what happened, even after compaction or a crash.

Compaction replaces old messages with a summary, so what the model read is gone.
And a session is saved only after a task, so a crash loses the task that needed
explaining most.

`transcript.ts` adds each message to `.sessions/<id>.jsonl` as it happens, one JSON
entry per line:

```ts
appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), by, ...entry })}\n`);
```

In `agent.ts`, one function now adds to the history, so no message can miss the
transcript:

```ts
function add(message: Anthropic.MessageParam) {
  conversation.messages.push(message);
  agent.record(message);
}
```

There are now two records, for two readers:

| File | For | Changes |
|---|---|---|
| `<id>.json` | The model: the history to continue from | Replaced after each task, shortened by compaction |
| `<id>.jsonl` | You: everything that happened | Only grows |

- **Write first, then go on.** The entry is on disk before the next model call, so
  it survives if the process dies during that call.
- **Add lines, never rewrite.** A crash can damage the last line at most.
- **Record what the model saw.** Tool results are stored after they are cut. When
  an answer is wrong, you need to know what the model had in front of it.
- **Phases are included.** Their lines say `"by":"phase"`. The lead never sees those
  messages, but you can.
- **Treat it as private.** It holds everything the agent read. `.sessions/` is in
  `.gitignore`.

**Try it**

1. Ask `Read README.md, then agent.ts, then coding.ts, then tools.ts, one at a
   time.` Wait for `compact>`, then let it finish. In another terminal, look at the
   newest transcript:

   ```sh
   cat "$(ls -t .sessions/*.jsonl | head -1)"
   ```

   The files are all there, above the line with `"role":"summary"`.
2. Run `npm run serve` and `npm run chat`, ask for something long, and stop the
   server in the middle with `Ctrl+C`. The `.jsonl` file has every step up to that
   point.

## Project layout

| File | Role |
|---|---|
| `harness.ts` | Terminal front end: reads your input |
| `server.ts` | HTTP front end |
| `chat.ts` | Terminal client for the server |
| `session.ts` | Sessions: running a task, questions, saving to disk |
| `transcript.ts` | Writes every message to disk as it happens |
| `events.ts` | The events an agent sends to its front end |
| `agent.ts` | Inner loop: calls the model until it stops asking for tools |
| `tools.ts` | `tool()` helper, and running the tools the model asks for |
| `coding.ts` | Coding domain: system prompt, repository snapshot and six tools |
| `browser.ts` | Browsing domain: system prompt and six tools |
| `guardrails.ts` | Permission gate and budget |
| `context.ts` | Cutting long results, and compaction |
| `phases.ts` | The lead agent and `run_phase` |
| `print.ts` | Shows events in the terminal |

## Development

```sh
npm test            # everything except the model calls
npm run typecheck
```

## License

[MIT](LICENSE)
