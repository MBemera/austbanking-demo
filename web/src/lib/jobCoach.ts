import type { AuditEvent, SupportCase } from "./types";

export const coachKey = "ausbank.jobCoach.v1";
export const steps = [
  "Welcome",
  "Prioritise",
  "Analyse",
  "Verify",
  "Protect",
  "Trace",
  "Escalate",
  "Apply",
  "Finished"
] as const;
export type Step = (typeof steps)[number];
export type Progress = { step: Step; paused: boolean; revisit: Step[]; tips: boolean };
export const initial: Progress = { step: "Welcome", paused: false, revisit: [], tips: false };

export function restore(raw: string | null): Progress {
  try {
    const saved = JSON.parse(raw ?? "null");
    if (
      !saved ||
      !steps.includes(saved.step) ||
      typeof saved.paused !== "boolean" ||
      typeof saved.tips !== "boolean" ||
      !Array.isArray(saved.revisit)
    )
      return initial;
    return {
      step: saved.step,
      paused: saved.paused,
      tips: saved.tips,
      revisit: steps.filter((s) => saved.revisit.includes(s))
    };
  } catch {
    return initial;
  }
}
export function mark(p: Progress, correct: boolean): Progress {
  if (!correct) return p.revisit.includes(p.step) ? p : { ...p, revisit: [...p.revisit, p.step] };
  const step = steps[steps.indexOf(p.step) + 1] ?? "Finished";
  return { ...p, step, paused: false };
}
export function isCoachCommand(s: string) {
  return /^\/(coach|guide)(?:\s|$)/i.test(s.trim());
}
export function shouldWelcome(p: Progress, hash: string, search: string) {
  return (
    !hash.startsWith("#run=") && !new URLSearchParams(search).has("plan") && !p.paused && p.step !== "Finished"
  );
}

// Frozen synthetic examples keep training reproducible even after a demo record is edited.
export const card: SupportCase = {
  id: "CASE-CARD-7712",
  title: "Unrecognised card purchase",
  summary: "The customer disputes a digital purchase and is worried their credentials may have been compromised.",
  channel: "secure message",
  productArea: "cards",
  status: "triage",
  severity: "high",
  sourcePath: "",
  safeEvidence: "A$184.22 · 2 July · DIGITAL-GOODS-INTL · disputed",
  protocol: {
    urgent: true,
    owner: "Fraud response",
    steps: ["Match the date and amount to the intake.", "Flag possible credential exposure for human review."]
  }
};
export const practiceTrace: AuditEvent[] = [
  ["started", "The request was classified."],
  ["routed", "Specialist review · The case stayed on this device."],
  ["completed", "The agent returned its assessment. The dispute is still open."]
]
  .map(([stage, summary], i) => ({
    id: stage,
    runId: "practice",
    eventType: "agent." + stage,
    summary,
    articleIds: "KB-SEC-001",
    createdAt: new Date(Date.UTC(2026, 6, 2, 0, 15, i)).toISOString()
  }))
  .reverse();

export const lessons: Record<Step, [string, string]> = {
  Welcome: [
    "How to do this job",
    "You’ll work a disputed purchase, then try a second case on your own. I’ll explain what to look for and help you recover if you miss something."
  ],
  Prioritise: [
    "Which case needs you first?",
    "Look for a risk of further harm. Select the case you would open first in the queue."
  ],
  Analyse: [
    "Get a first assessment",
    "The disputed purchase needs urgent review. Use Analyse case to see what the agent can establish from the record."
  ],
  Verify: [
    "Check the original evidence",
    "The agent flagged possible fraud. Open the intake in Records and match the amount before you write a note."
  ],
  Protect: ["Keep the note safe", "You found the matching purchase. Which detail belongs in the handoff?"],
  Trace: [
    "Find the routing decision",
    "In Logs, each numbered point represents one event. Select the point that tells you where this case was handled."
  ],
  Escalate: [
    "Prepare a human handoff",
    "The agent finished its analysis. The dispute is still open. Draft the handoff, check the facts and record the escalation."
  ],
  Apply: [
    "Try one without a hint",
    "A traveller sees two A$18.50 fares. One is posted and one is pending. What can you report from the evidence?"
  ],
  Finished: [
    "Practice complete",
    "You checked the original evidence, protected sensitive details, inspected the route and practised an escalation. The second case showed why matching amounts alone cannot prove a duplicate debit."
  ]
};
export const reminders: Partial<Record<Step, string>> = {
  Prioritise: "Prioritise possible ongoing harm over routine enquiries.",
  Analyse: "Start with Analyse case to collect the available facts.",
  Verify: "Match the date, amount and status to the original intake.",
  Protect: "Use masked references. Leave credentials out of handoffs.",
  Trace: "The middle event shows routing. Completion only describes the agent run.",
  Escalate: "Draft the handoff before you confirm the checks.",
  Apply: "Compare posting status before counting settled debits."
};
