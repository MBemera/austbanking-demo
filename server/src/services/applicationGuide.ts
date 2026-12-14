import type { AppDatabase } from "../models/database.js";
import type { SupportCase } from "../models/types.js";
import { caseTools } from "./caseTools.js";
import { listSkills, listWorkflowSteps } from "./repository.js";
import { protocol, protocolGuide } from "./protocol.js";

const pages = {
  Cases: "Choose a case from the queue or General business Q&A. Ctrl+K or ⌘K finds cases, skills and pages.",
  Review: "Open Review & sign off (Review on phones). Check Evidence against the intake and linked records. Use Brief for the editable case note and Trace for the run.",
  Records: "Inspect accounts, transactions, source documents and audit history. Operators can edit eligible demo documents with a reason.",
  Controls: "Review tasks, owners and due dates. Operators can change task status or ask about a control in general chat.",
  Analytics: "Check case volume, priorities, controls, transaction activity and recent run outcomes.",
  Logs: "Search runs by case, tool, command or run ID. Open a trace to inspect steps, rotate the 3D view, export JSON or return to the case.",
  Settings: "Connect or disconnect ChatGPT, switch coach hints on or off and compact the queue.",
  Coach: "Use /coach to practise the job with a sample case, then work with hints. Practice never records a decision."
};

const sequence = [
  "Ask what to check first, compare the records and flag missing or inconsistent evidence.",
  "Ask for a handoff or customer reply. The app stages a draft locally. In chat use “Add: …”, “Replace X with Y” or “Make it shorter”. Compare and accept or discard the proposal.",
  "Only the operator can verify the checklist and sign off. Escalate urgent cases. Reopen a signed case before changing it. No messages are sent and no money moves."
].join(" ");

export function applicationGuide(db: AppDatabase, item?: SupportCase) {
  const skills = listSkills(db).map(skill => {
    const steps = listWorkflowSteps(db, skill.id).map(step => step.title);
    return [skill.command + " — " + skill.description, ...steps].join(" → ");
  }).join("\n");
  const tools = Object.entries(caseTools).map(([name, purpose]) => name + " — " + purpose).join("\n");
  const navigation = Object.entries(pages).map(([name, text]) => name + " — " + text).join("\n");
  const policy = item && protocol(item);
  const active = policy && item
    ? [item.id, item.status, policy.owner, policy.urgent ? "Urgent referral" : "Standard review", ...policy.steps].join(" · ")
    : "General chat. Select a case before using case tools or /auto.";

  const instructions = [
    "Guide the operator through AusBank using these actual controls. More tools opens Records, Controls, Analytics, Logs and Settings.",
    navigation, sequence,
    "Available skills. Suggest a command when helpful. Skills apply to one turn.",
    skills,
    "Case tools are read-only and take no parameters. Use only tools exposed on this run. Page navigation, edits and approvals belong to the operator.",
    tools,
    "Reference playbooks. Follow the current case protocol when working a case.",
    protocolGuide,
    "Current context",
    active
  ].join("\n");

  function help(question: string) {
    const q = question.trim().toLowerCase();
    if (!/^(?:how (?:do|can|should|to)|where|show me|list|what|which|help|explain)\b/.test(q)) return;
    if (/\b(protocols?|playbooks?)\b/.test(q)) return active + "\n\n" + protocolGuide;
    if (/\b(skills?|commands?)\b/.test(q)) return "Type / in chat to choose a skill. Use /coach for practice.\n" + skills;
    if (/\btools?\b/.test(q) && !q.includes("more tools"))
      return "Select a case to use these read-only tools.\n" + tools;
    if (/\b(workspace|application|app|workflow|more tools)\b/.test(q))
      return sequence + "\n\nOpen More tools for Records, Controls, Analytics, Logs and Settings.\n" + navigation;
    if (!/^(where|how|show me|help|explain)/.test(q)) return;
    if (/\b(evidence|sign off|sign-off|case note|handoff|draft)\b/.test(q))
      return pages.Review + "\n" + sequence;
    if (/\b(connect|disconnect|sign in|hints|compact)\b/.test(q)) return "More tools → Settings\n" + pages.Settings;
    for (const [name, text] of Object.entries(pages)) {
      if (q.includes(name.toLowerCase()) || (name === "Logs" && /\btraces?\b/.test(q))) {
        const path = ["Cases", "Review", "Coach"].includes(name) ? name : "More tools → " + name;
        return path + "\n" + text;
      }
    }
  }
  return { instructions, help, skills, tools };
}
