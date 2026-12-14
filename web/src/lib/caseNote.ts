import type { SupportCase } from "./types";

// The offline assistant uses only the selected case and the operator's text.
export function prepareNote(item: SupportCase) {
  const p = item.protocol;
  if (!p) return item.summary;
  return [
    item.summary,
    "Evidence: " + item.safeEvidence,
    (p.urgent ? "Urgent referral to " : "For ") + p.owner + ": " + p.steps.join(" ")
  ].join("\n\n");
}

export function reviseNote(note: string, instruction: string, item: SupportCase) {
  const text = instruction.trim();
  const add = text.match(/^(?:please )?(?:add|include|append)[: ]+(.+)$/i);
  if (add) return note + "\n\n" + add[1];
  const swap = text.match(/^(?:please )?replace (.+?) with (.+)$/i);
  if (swap && note.includes(swap[1])) return note.replaceAll(swap[1], () => swap[2]);
  if (/\b(bullets?|bullet points?|list)\b/i.test(text))
    return note.split(/\n+/).filter(Boolean).map(line => "• " + line.replace(/^• /, "")).join("\n");
  if (/\b(shorter|shorten|brief|concise|summari[sz]e)\b/i.test(text)) {
    const reply = note.match(/^Proposed customer reply\n([\s\S]+?)\n\nInternal review\n([\s\S]+)$/);
    if (reply) {
      const shortened = reply[1].replace(/^Thanks for reporting the unrecognised purchase\. /, "")
        .replace("Please report any further unfamiliar activity through the bank’s secure channel.", "Report further activity via secure support.");
      return "Proposed customer reply\n" + shortened + "\n\nInternal review\n" + item.safeEvidence + "\n" + reply[2].split("\n").at(-1);
    }
    const p = item.protocol;
    return [note.split(/[\n]/)[0], item.safeEvidence, p && (p.urgent ? "Urgent review by " : "Review by ") + p.owner + "."].filter(Boolean).join("\n");
  }
}
