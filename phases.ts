import { type Agent, runAgent } from "./agent.ts";
import { codingTools } from "./coding.ts";
import type { Gate } from "./guardrails.ts";
import { printPhase } from "./print.ts";
import { tool } from "./tools.ts";

const SYSTEM = `You are a coding agent working in one project folder.
Look at the files before you answer. Do not guess what they contain.
Do what the user asked and nothing more, then stop and answer briefly.
If no tool can do what the user asked, say so.
Long tool results are cut. To see another part, use bash with grep or sed -n.`;

const LEAD = `${SYSTEM}

Do small jobs yourself. When a job has several separate parts, or the user asks for phases,
call run_phase once per part, one at a time. Read each note before you start the next phase.
If a note says the part failed, run it once more with a better brief.`;

const PHASE = `${SYSTEM}

You are doing one part of a larger job. The brief is all you know about it.
End with a note of at most 5 lines: what you did, what you found, what is left.`;

export function createLead(gate: Gate, run = runAgent): Agent {
  const worker: Agent = { system: PHASE, registry: codingTools, gate };

  const runPhase = tool(
    "run_phase",
    "Hand one part of the job to a fresh agent. It cannot see this conversation. Returns its note.",
    { brief: "Everything the agent needs: the goal, the exact file paths, facts from earlier notes, and what to report." },
    async ({ brief }) => {
      printPhase("started");
      const note = await run(worker, { messages: [], tokens: 0 }, brief);
      printPhase("finished");
      return note || "The phase ended with no note. Check its work.";
    },
  );

  return { system: LEAD, registry: [...codingTools, runPhase], gate };
}
