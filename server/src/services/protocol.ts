import type { SupportCase } from "../models/types.js";

const playbooks: Record<string, [string, string, string]> = {
  CARD: [
    "Fraud response",
    "Check the disputed amount and date against the intake.",
    "Flag further activity for urgent review. Never request a security code."
  ],
  SCAM: [
    "Scam response",
    "Pause the payment discussion. Verify the supplier through a known independent contact.",
    "Record the mismatch and route for urgent review. Do not use details from the email."
  ],
  CDR: [
    "Open Banking",
    "Compare the remaining scopes with the missing feed.",
    "Check the last successful poll. Leave consent changes to the customer."
  ],
  DUP: [
    "Card operations",
    "Compare authorisation and posting status before counting debits.",
    "If both settle, refer the matching entries for dispute review."
  ],
  OSKO: [
    "Payment operations",
    "Compare the sending status and timestamp with the trace.",
    "Do not recommend resending. Request a trace if receipt remains uncertain."
  ],
  BECS: [
    "Direct debit support",
    "Check the return category against the advice.",
    "Confirm the retry window with the biller before discussing another payment."
  ],
  REDACT: [
    "Privacy response",
    "Check the masked draft without copying original identifiers.",
    "Record the exposure category and request privacy review."
  ]
};
// Expose process descriptions only. The active case determines urgency and routing.
export const protocolGuide = Object.entries(playbooks)
  .map(([key, steps]) => [key, ...steps].join(" · "))
  .join("\n");

export function protocol(c: SupportCase) {
  const [owner, first, second] = playbooks[c.id.split("-")[1]] ?? [
    "Support",
    "Check masked evidence.",
    "Escalate unresolved discrepancies."
  ];
  return { owner, steps: [first, second], urgent: c.severity === "high" || c.productArea === "kyc" };
}
export function localReason(command: string, restricted: boolean, masked: boolean, c?: SupportCase) {
  if (command === "/redact") return "Redaction";
  if (restricted || masked) return "Sensitive input";
  if (c && protocol(c).urgent) return "Specialist review";
  if (command === "/handoff") return "Handoff draft";
}
