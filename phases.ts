import { type Agent, type Frontend, runAgent } from "./agent.ts";
import { type Domain, tool } from "./tools.ts";

const LEAD = `Do small jobs yourself. When a job has several separate parts, or the user asks for phases,
call run_phase once per part, one at a time. Read each note before you start the next phase.
If a note says the part failed, run it once more with a better brief.`;

const PHASE = `You are doing one part of a larger job. The brief is all you know about it.
End with a note of at most 5 lines: what you did, what you found, what is left.`;

export function createLead({ system, registry }: Domain, frontend: Frontend, run = runAgent): Agent {
  const worker: Agent = {
    system: `${system}\n\n${PHASE}`,
    registry,
    ...frontend,
    record: (entry) => frontend.record(entry, "phase"),
  };

  const runPhase = tool(
    "run_phase",
    "Hand one part of the job to a fresh agent. It cannot see this conversation. Returns its note.",
    { brief: "Everything the agent needs: the goal, the exact file paths or addresses, facts from earlier notes, and what to report." },
    async ({ brief }) => {
      frontend.emit({ type: "phase", state: "started" });
      const note = await run(worker, { messages: [], tokens: 0 }, brief);
      frontend.emit({ type: "phase", state: "finished" });
      return note || "The phase ended with no note. Check its work.";
    },
  );

  return { system: `${system}\n\n${LEAD}`, registry: [...registry, runPhase], ...frontend };
}
