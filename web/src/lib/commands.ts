import type { Skill, SupportCase } from "./types";

export type CommandResolution =
  | { ok: true; skill: Skill; content: string; display: string }
  | { ok: false; note: string; display: string };

// When a command is typed with no message body, run it against the selected
// case using this per-command default instruction.
const defaultInstructionByCommand: Record<string, string> = {
  "/ask": "Answer this using the approved knowledge base.",
  "/auto": "Autonomously diagnose the selected case from local database context.",
  "/diagnose": "Diagnose the selected case with a structured payment triage.",
  "/investigate": "Build an evidence-led case note for the selected case.",
  "/redact": "Redact sensitive values from the selected case evidence.",
  "/risk": "Classify the security and privacy risk for the selected case.",
  "/handoff": "Prepare a human handoff note for the selected case."
};

export function resolveCommand(
  rawInput: string,
  skills: Skill[],
  selectedSkill: Skill,
  selectedCase: SupportCase | undefined
): CommandResolution {
  const trimmed = rawInput.trim();

  if (!trimmed.startsWith("/")) {
    return {
      ok: true,
      skill: selectedSkill,
      content: trimmed,
      display: `${selectedSkill.command} ${trimmed}`.trim()
    };
  }

  const { command, body } = splitCommand(trimmed);
  const skill = skills.find((candidate) => candidate.command === command);

  if (!skill) {
    return { ok: false, note: buildUnknownCommandNote(command, skills), display: trimmed };
  }

  if (!body && !selectedCase) {
    return {
      ok: false,
      note: `${command} needs a message or a selected case. Type a description after the command, or pick a case first.`,
      display: trimmed
    };
  }

  const content = body || defaultInstructionByCommand[command] || `Run ${command} for the selected case.`;
  return { ok: true, skill, content, display: trimmed };
}

function splitCommand(trimmed: string): { command: string; body: string } {
  const firstSpace = trimmed.search(/\s/);

  if (firstSpace === -1) {
    return { command: trimmed.toLowerCase(), body: "" };
  }

  return {
    command: trimmed.slice(0, firstSpace).toLowerCase(),
    body: trimmed.slice(firstSpace + 1).trim()
  };
}

function buildUnknownCommandNote(command: string, skills: Skill[]): string {
  const available = skills.map((skill) => skill.command).join(", ");
  return `Unknown command "${command}". Available commands: ${available}.`;
}
