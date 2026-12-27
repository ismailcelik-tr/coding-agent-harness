import { styleText } from "node:util";
import type { AgentEvent } from "./events.ts";

let last: AgentEvent["type"] | undefined;

function format(event: AgentEvent) {
  switch (event.type) {
    case "tool":
      return styleText("cyan", `\ntool> ${event.name} ${JSON.stringify(event.input)}`);
    case "usage":
      return styleText("dim", `usage> ${event.prompt} prompt tokens (${event.cached} cached), ${event.output} out, ${event.seconds}s`);
    case "compact":
      return styleText("yellow", `\ncompact> older messages replaced with a summary:\n${event.summary}`);
    case "phase":
      return styleText("magenta", `\nphase> ${event.state}`);
    case "stopped":
      return styleText("yellow", `\nstopped> ${event.reason} used on this task. Send a message to continue.`);
    case "error":
      return styleText("red", `\nerror> ${event.message}`);
  }
}

export function print(event: AgentEvent) {
  const continues = last === event.type;
  const afterPiece = last === "thinking" || last === "text";
  last = event.type;

  if (afterPiece && !continues) {
    process.stdout.write("\n");
  }

  if (event.type === "thinking") {
    process.stdout.write(styleText("dim", `${continues ? "" : "\nthinking> "}${event.text}`));
    return;
  }

  if (event.type === "text") {
    process.stdout.write(`${continues ? "" : "\nagent> "}${event.text}`);
    return;
  }

  const line = format(event);
  if (line) {
    console.log(line);
  }
}
