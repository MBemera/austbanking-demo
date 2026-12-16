import type { DiagnosticContext, SupportCase } from "../models/types.js";
import { redactSensitiveText } from "../utils/security.js";
import { protocol } from "./protocol.js";

export const capabilities = "I can check the linked records, compare transactions, flag gaps, assess urgency and draft a case note or customer reply. Say “handle this case” and I’ll prepare it for your sign-off. I can’t send messages, move money or approve a decision.";

export type CaseAction = "prepare" | "reply" | "check" | "help" | "approval";

export function caseAction(text: string, offered = false): CaseAction | undefined {
  const q = text.toLowerCase().trim().replace(/[.!?]+$/, "").replaceAll("’", "'");
  if (/\b(what (can|could|do) you (do|automate|handle)|what (tasks|actions|tools) (can|could|do) you|what (actions|tools) are available|your capabilities|how can you help|can you automate tasks)\b/.test(q)) return "help";
  if (/\b(don't|do not|never|without|stop|not yet|explain how|how (can|do|would) (i|we|you)|what (should|would|will) (i|we|you))\b/.test(q)) return;
  if (/\b(approve|sign off|send it|submit it)\b/.test(q)) return "approval";
  if (offered && /^(yes|yep|sure|ok(ay)?|please do|go ahead|sounds good)( please|,? go ahead)?$/.test(q)) return "prepare";
  if (/\b(draft|prepare|write|compose|create|generate|put together)\b.*\b(reply|response|email|message|letter)\b|\breply to (the )?customer\b/.test(q)) return "reply";
  if (/\b(handle|automate|investigate|triage|work through|take care of|take over|deal with|process|sort out|look into|run through|complete|work on)\b/.test(q) &&
      !/^(what|when|why|where|who|which|is|was|does|did)\b/.test(q)) return "prepare";
  if (/\b(do|run|finish|perform|carry out) (it|this|that|everything|all|these|those|the (work|tasks|checks|review|investigation|rest)|as much)\b|\b(get|make) .*ready for (review|sign.?off)|\b(prepare|draft|write|create|generate|put together|build|make)\b.*\b(note|notes|handoff|hand.?over|draft|summary|report|sign.off|escalation|referral)\b|\b(escalate|resolve|close) (it|this|the case)\b/.test(q)) return "prepare";
  if (/^(?:please )?(?:go ahead|take it from here|over to you|do your thing|you do it|just do it|do whatever you can)$/.test(q)) return "prepare";
  if (/^(?:(?:(?:can|could|would|will) you|i (?:need|want) you to) )?(?:please )?(?:check|compare|assess|analyse|analyze|verify|review|inspect|summari[sz]e|look up|find|pull up)\b/.test(q)) return "check";
}

export function findings(item: SupportCase, data: DiagnosticContext) {
  const rows = data.transactions.filter(t => t.caseId === item.id);
  const doc = data.documents.find(d => d.caseId === item.id);
  const row = rows[0];
  const field = (key: string) => doc?.body.split("\n").find(s => s.startsWith(key + ":"))?.slice(key.length + 1).trim();
  const checks: string[] = [];
  for (const t of rows) {
    checks.push([t.postedAt.slice(0, 10), t.counterparty, t.currency + " " + (t.amountCents / 100).toFixed(2), t.status].join(" · "));
  }
  if (doc && row) {
    const match = field("Transaction reference") === row.id && field("Amount") === row.currency + " " + (row.amountCents / 100).toFixed(2);
    checks.push(match ? "Reference and amount match " + doc.reference + "." :
      "Check before sign-off: the document and transaction reference or amount could not be matched.");
  }
  if (item.id.includes("-CARD-") && row) {
    const date = new Date(row.postedAt.slice(0, 10)).toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "UTC" });
    checks.push(item.safeEvidence.includes(date) ? "The purchase date matches the case record." : "Check the purchase date against the intake.");
  }
  if (item.id.includes("-DUP-")) {
    const posted = rows.filter(t => t.status === "posted").length;
    checks.push(posted + " posted, " + rows.filter(t => t.status === "pending").length + " pending. " +
      (posted >= 2 ? "Refer both postings for review." : "A second settled debit is not confirmed."));
  }
  const fields = ["Sender status", "Beneficiary visibility", "Return category", "Retry control", "Granted scopes", "Removed scopes", "Last successful transaction feed"];
  for (const key of fields) if (field(key)) checks.push(key + ": " + field(key));
  if (doc && !row && field("Transaction reference")) checks.push("The referenced transaction is missing. Verify the document manually.");
  if (!doc && !rows.length) checks.push("Only the case intake is available. Independent verification is still needed.");
  else if (!doc && !item.id.includes("-DUP-")) checks.push("No linked document available to verify the transaction.");
  return checks.join("\n");
}

const replies: Record<string, string> = {
  CARD: "Thanks for reporting the unrecognised purchase. The dispute is under review. Please report any further unfamiliar activity through the bank’s secure channel. Never share your PIN or security codes.",
  SCAM: "Please pause the payment and verify the new details with your supplier using a known phone number. Avoid contact details from the email.",
  CDR: "Please check the permissions in your sharing dashboard and ask the recipient when it last refreshed your transactions.",
  DUP: "A pending authorisation can appear alongside a posted fare. If both entries settle, please contact us so they can be reviewed together.",
  OSKO: "Please avoid sending the payment again. If the recipient still cannot see it, please request a payment trace through secure support.",
  BECS: "Please check available funds and confirm the retry time with your biller before making another payment.",
  REDACT: "Please use secure support and masked references for follow-up. Do not send full account or card details."
};

export function prepareCase(item: SupportCase, data: DiagnosticContext, action: "prepare" | "reply" | "check") {
  const p = protocol(item);
  const evidence = redactSensitiveText(findings(item, data)).redactedText;
  const next = (p.urgent ? "Urgent review by " : "Review by ") + p.owner + ". " + p.steps[1];
  const result = [item.summary, item.safeEvidence, evidence, next].join("\n\n");
  const closed = ["resolved", "escalated"].includes(item.status);
  const reply = replies[item.id.split("-")[1]];
  const draft = closed || action === "check" ? undefined : redactSensitiveText(
    action === "reply" && reply ? "Proposed customer reply\n" + reply + "\n\nInternal review\n" + result : result
  ).redactedText;
  const outcome = closed ? "This case is already signed off. Reopen it to make changes." :
    draft ? "I prepared " + (action === "reply" ? "a customer reply and internal note" : "a case note") + " for your review. Nothing was sent." :
    "Would you like me to prepare the case for sign-off?";
  return { draft, answer: [evidence, next, outcome].join("\n\n") };
}
