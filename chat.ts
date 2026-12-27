import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentEvent } from "./events.ts";
import { print } from "./print.ts";

const SERVER = `http://localhost:${process.env.PORT ?? 3000}`;
const FOLDER = ".sessions";
const LAST_SESSION = `${FOLDER}/last`;
const POLL_MS = 1_000;

const terminal = createInterface({ input: process.stdin, output: process.stdout });
terminal.on("close", () => process.exit(0));

async function call(method: "GET" | "POST", path: string, text?: string) {
  let response: Response;
  try {
    response = await fetch(`${SERVER}${path}`, { method, body: text === undefined ? undefined : JSON.stringify({ text }) });
  } catch {
    console.error(`No server at ${SERVER}. Start it in another terminal: npm run serve`);
    process.exit(1);
  }

  return response;
}

async function history(id: string) {
  const response = await call("GET", `/sessions/${id}/events`);
  return response.ok ? ((await response.json()) as AgentEvent[]) : undefined;
}

async function openSession() {
  const last = process.argv[2] === "new" ? "" : await readFile(LAST_SESSION, "utf8").catch(() => "");
  if (last && (await history(last))) {
    console.log("Continuing your last conversation. To start over: npm run chat new");
    return last;
  }

  const { id } = (await (await call("POST", "/sessions")).json()) as { id: string };
  await mkdir(FOLDER, { recursive: true });
  await writeFile(LAST_SESSION, id);
  return id;
}

async function reply(id: string, question: string) {
  await call("POST", `/sessions/${id}/answers`, await terminal.question(`${question} `));
}

// Follows a task that this client did not see to its end.
async function catchUp(id: string) {
  let events = (await history(id)) ?? [];
  if (events.length === 0 || events.at(-1)?.type === "done") {
    return;
  }

  console.log("A task is still running.");
  while (events.at(-1)?.type !== "done") {
    const last = events.at(-1);
    if (last?.type === "question") {
      const tool = events.findLast((event) => event.type === "tool");
      if (tool) {
        print(tool);
      }

      await reply(id, last.text);
    }

    await sleep(POLL_MS);
    events = (await history(id)) ?? [{ type: "done" }];
  }

  const start = events.findLastIndex((event) => event.type === "answer" || event.type === "task");
  events.slice(start + 1).forEach(print);
}

async function send(id: string, task: string) {
  const response = await call("POST", `/sessions/${id}/events`, task);
  if (!response.ok || !response.body) {
    print({ type: "error", message: await response.text() });
    return;
  }

  try {
    for await (const line of createInterface({ input: Readable.from(response.body) })) {
      const event = JSON.parse(line) as AgentEvent;
      print(event);
      if (event.type === "question") {
        await reply(id, event.text);
      }
    }
  } catch {
    // The stream can time out while a question waits. The task has not stopped.
    await catchUp(id);
  }
}

const id = await openSession();
await catchUp(id);

while (true) {
  const task = (await terminal.question("\nyou> ")).trim();
  if (task) {
    await send(id, task);
  }
}
