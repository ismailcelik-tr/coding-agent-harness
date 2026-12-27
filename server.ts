import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { answer, createSession, findSession, runTask, type Session } from "./session.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 3000);
const MAX_BODY_CHARS = 100_000;
const STATUS = { ok: 200, created: 201, badRequest: 400, forbidden: 403, notFound: 404, conflict: 409, failed: 500 } as const;

const open = new Map<string, Session>();

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// A web page can point its own domain at 127.0.0.1 and call this server, which
// can run commands. The Host header gives that away.
export function isLocal(host: string | undefined) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? "");
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(`${JSON.stringify(body)}\n`);
}

async function readText(request: IncomingMessage) {
  let body = "";
  request.setEncoding("utf8");
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY_CHARS) {
      throw new HttpError(STATUS.badRequest, "The body is too long.");
    }
  }

  try {
    const { text } = JSON.parse(body);
    if (typeof text === "string" && text.trim()) {
      return text.trim();
    }
  } catch {
    // Same answer as for a missing text.
  }

  throw new HttpError(STATUS.badRequest, 'Send JSON such as {"text": "..."}.');
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  if (!isLocal(request.headers.host)) {
    throw new HttpError(STATUS.forbidden, "Local requests only.");
  }

  const [, root, id, action] = (request.url ?? "").split("/");
  const route = `${request.method} ${root}${id ? "/:id" : ""}${action ? `/${action}` : ""}`;

  if (route === "POST sessions") {
    const session = createSession();
    open.set(session.id, session);
    send(response, STATUS.created, { id: session.id });
    return;
  }

  const session = id ? await findSession(id, open) : undefined;
  if (!session) {
    throw new HttpError(STATUS.notFound, "No such session or route.");
  }

  if (route === "GET sessions/:id/events") {
    send(response, STATUS.ok, session.events);
    return;
  }

  if (route === "POST sessions/:id/answers") {
    if (!answer(session, await readText(request))) {
      throw new HttpError(STATUS.conflict, "No question is waiting for an answer.");
    }

    send(response, STATUS.ok, { ok: true });
    return;
  }

  if (route === "POST sessions/:id/events") {
    const task = await readText(request);
    if (session.running) {
      throw new HttpError(STATUS.conflict, "This session is still working on a task.");
    }

    // One JSON event per line. The task goes on if the client leaves.
    response.writeHead(STATUS.ok, { "content-type": "application/x-ndjson" });
    await runTask(session, task, (event) => response.write(`${JSON.stringify(event)}\n`));
    response.end();
    return;
  }

  throw new HttpError(STATUS.notFound, "No such session or route.");
}

if (import.meta.main) {
  const server = createServer(async (request, response) => {
    try {
      await handle(request, response);
    } catch (error) {
      if (response.headersSent) {
        console.error(error);
        response.end();
        return;
      }

      const status = error instanceof HttpError ? error.status : STATUS.failed;
      send(response, status, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  server.listen(PORT, HOST, () => console.log(`Listening on http://localhost:${PORT}`));
}
