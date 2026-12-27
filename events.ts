// Everything a front end can show or store. `thinking` and `text` arrive in pieces.
export type AgentEvent =
  | { type: "task"; text: string }
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | { type: "tool"; name: string; input: unknown }
  | { type: "usage"; prompt: number; cached: number; output: number; seconds: number }
  | { type: "compact"; summary: string }
  | { type: "phase"; state: "started" | "finished" }
  | { type: "stopped"; reason: string }
  | { type: "question"; text: string }
  | { type: "answer"; text: string }
  | { type: "error"; message: string }
  | { type: "done" };

export type Emit = (event: AgentEvent) => void;
