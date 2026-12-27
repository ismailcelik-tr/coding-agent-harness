import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

export const FOLDER = ".sessions";

export type Entry = Anthropic.MessageParam | { role: "summary"; content: string };
export type Recorder = (entry: Entry, by?: "lead" | "phase") => void;

// One JSON entry per line, written before the agent goes on. Lines are only
// added, so a crash cannot damage the ones before it.
export function createTranscript(id: string): Recorder {
  const file = join(FOLDER, `${id}.jsonl`);

  return (entry, by = "lead") => {
    mkdirSync(FOLDER, { recursive: true });
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), by, ...entry })}\n`);
  };
}
