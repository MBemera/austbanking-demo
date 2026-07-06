import fs from "node:fs";
import path from "node:path";
import type { AppDatabase } from "../models/database.js";
import { buildContentHash } from "../utils/security.js";
import { loadBankDataFromDisk } from "./bankDataLoader.js";
import { loadCasesFromDisk } from "./caseLoader.js";

type ArticleSeed = {
  id: string;
  path: string;
  title: string;
  domain: string;
  summary: string;
  sources: string[];
};

const articleSeeds: ArticleSeed[] = [
  {
    id: "KB-PAY-001",
    path: "knowledge/brain/australian-payment-rails.md",
    title: "Australian Payment Rails",
    domain: "payments",
    summary: "NPP, PayID, Osko, BPAY, BECS, cards and CDR support differences.",
    sources: ["public:RBA New Payments Platform overview", "public:CDR banking API standards"]
  },
  {
    id: "KB-SEC-001",
    path: "knowledge/brain/security-and-privacy-baseline.md",
    title: "Security and Privacy Baseline",
    domain: "security",
    summary: "APRA CPS 234, CPS 230, OAIC, NDB and AUSTRAC design controls.",
    sources: ["public:APRA CPS 234", "public:APRA CPS 230", "public:OAIC APPs", "public:AUSTRAC"]
  },
  {
    id: "KB-SUP-001",
    path: "knowledge/brain/support-diagnostics-playbook.md",
    title: "Support Diagnostics Playbook",
    domain: "diagnostics",
    summary: "Flat support triage for safe evidence-led investigations.",
    sources: ["synthetic:cleanroom support diagnostics"]
  },
  {
    id: "KB-CDR-001",
    path: "knowledge/brain/cdr-consent-support.md",
    title: "CDR Consent Support",
    domain: "open-banking",
    summary: "Consent, scopes, dashboard checks and safe Open Banking support.",
    sources: ["public:Consumer Data Right", "public:CDR Data Standards"]
  },
  {
    id: "KB-DATA-001",
    path: "knowledge/brain/data-classification.md",
    title: "Data Classification",
    domain: "data-protection",
    summary: "Public, internal, confidential and restricted data handling rules.",
    sources: ["synthetic:cleanroom data handling"]
  },
  {
    id: "KB-BUS-001",
    path: "knowledge/brain/ausbank-business-profile.md",
    title: "AusBank Business Profile",
    domain: "business",
    summary: "Synthetic AusBank company overview, financial stats and earnings for general business questions.",
    sources: ["synthetic:cleanroom business profile"]
  }
];

export function seedDatabase(database: AppDatabase, rootDirectory = process.cwd()): void {
  seedSkills(database);
  seedKnowledge(database, rootDirectory);
  loadBankDataFromDisk(database, rootDirectory);
  loadCasesFromDisk(database, rootDirectory);
  seedTasks(database);
}

function seedSkills(database: AppDatabase): void {
  const skills = [
    {
      id: "skill-ask",
      command: "/ask",
      name: "Ask Knowledge",
      description: "Answer support questions with cited knowledge articles.",
      riskLevel: "low",
      systemPrompt: "Answer from approved knowledge only. Cite article IDs and avoid customer account actions."
    },
    {
      id: "skill-diagnose-payment",
      command: "/diagnose",
      name: "Diagnose Payment",
      description: "Classify the rail, risk and safe next checks for a payment issue.",
      riskLevel: "medium",
      systemPrompt: "Use a structured payment triage. Do not initiate or reverse payments."
    },
    {
      id: "skill-auto-diagnose",
      command: "/auto",
      name: "Auto Diagnose",
      description: "Read the selected synthetic case from SQLite and produce an autonomous diagnosis.",
      riskLevel: "medium",
      systemPrompt:
        "Diagnose from the selected database case, related synthetic cases, open control tasks, workflow steps and approved knowledge. Do not use arbitrary SQL or perform account actions."
    },
    {
      id: "skill-investigate",
      command: "/investigate",
      name: "Investigate Case",
      description: "Create an evidence-led case note from synthetic support evidence.",
      riskLevel: "medium",
      systemPrompt: "Build hypotheses, evidence and handoff criteria. Avoid unsupported claims."
    },
    {
      id: "skill-redact-risk",
      command: "/redact",
      name: "Redact Risk",
      description: "Remove sensitive banking, identity and secret values from pasted text.",
      riskLevel: "low",
      systemPrompt: "Redact sensitive values and preserve safe troubleshooting context."
    },
    {
      id: "skill-security-review",
      command: "/risk",
      name: "Risk Review",
      description: "Classify security, privacy and operational risk for support notes.",
      riskLevel: "high",
      systemPrompt: "Map the issue to CPS 234, CPS 230, APPs, NDB and audit requirements."
    },
    {
      id: "skill-handoff",
      command: "/handoff",
      name: "Human Handoff",
      description: "Prepare a concise escalation note for a human operator.",
      riskLevel: "medium",
      systemPrompt: "Summarise only safe facts, masked evidence, risk, next owner and urgency."
    }
  ];

  const statement = database.prepare(
    `INSERT OR REPLACE INTO skills
      (id, command, name, description, risk_level, system_prompt)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  for (const skill of skills) {
    statement.run(skill.id, skill.command, skill.name, skill.description, skill.riskLevel, skill.systemPrompt);
  }

  const steps = [
    ["step-pay-1", "skill-diagnose-payment", 1, "Identify rail", "NPP, PayID, Osko, BPAY, BECS, card or CDR."],
    ["step-pay-2", "skill-diagnose-payment", 2, "Classify risk", "Flag fraud, scam, privacy and finality risk."],
    ["step-pay-3", "skill-diagnose-payment", 3, "Collect masked evidence", "Use masked IDs, timestamps, status and channel only."],
    ["step-pay-4", "skill-diagnose-payment", 4, "Give safe checks", "Recommend checks that do not move money or alter accounts."],
    ["step-auto-1", "skill-auto-diagnose", 1, "Load case", "Read the selected synthetic support case from SQLite."],
    ["step-auto-2", "skill-auto-diagnose", 2, "Load context", "Add related cases, open control tasks and evidence articles."],
    ["step-auto-3", "skill-auto-diagnose", 3, "Diagnose", "State likely issue, confidence, safe checks and handoff triggers."],
    ["step-auto-4", "skill-auto-diagnose", 4, "Audit", "Write an append-only audit event with cited article IDs."],
    ["step-investigate-1", "skill-investigate", 1, "State symptom", "Name the support symptom in one sentence."],
    ["step-investigate-2", "skill-investigate", 2, "Attach evidence", "Cite knowledge articles and synthetic case evidence."],
    ["step-investigate-3", "skill-investigate", 3, "Set handoff trigger", "List when a human must take over."],
    ["step-risk-1", "skill-security-review", 1, "Classify data", "Public, internal, confidential or restricted."],
    ["step-risk-2", "skill-security-review", 2, "Map controls", "Map to APRA, OAIC, CDR, AUSTRAC or PCI where relevant."],
    ["step-risk-3", "skill-security-review", 3, "Fail closed", "Escalate if control status is uncertain."]
  ];

  const stepStatement = database.prepare(
    `INSERT OR REPLACE INTO workflow_steps
      (id, skill_id, position, title, instruction)
     VALUES (?, ?, ?, ?, ?)`
  );

  for (const step of steps) {
    stepStatement.run(...step);
  }
}

function seedKnowledge(database: AppDatabase, rootDirectory: string): void {
  const statement = database.prepare(
    `INSERT OR REPLACE INTO knowledge_articles
      (id, title, domain, summary, body, source_list, sensitivity, content_hash, updated_at, source_path)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const article of articleSeeds) {
    const articlePath = path.join(rootDirectory, article.path);
    const body = fs.readFileSync(articlePath, "utf8");
    statement.run(
      article.id,
      article.title,
      article.domain,
      article.summary,
      body,
      article.sources.join("\n"),
      article.sources.some((source) => source.startsWith("synthetic:")) ? "internal" : "public",
      buildContentHash(body),
      new Date().toISOString(),
      article.path
    );
  }
}

function seedTasks(database: AppDatabase): void {
  const tasks = [
    {
      id: "TASK-SEC-001",
      title: "Run prompt-injection abuse test against source notes",
      owner: "security",
      dueAt: "2026-07-08",
      status: "todo",
      controlFamily: "OWASP LLM / APRA CPS 234",
      notes: "Confirm brain content remains data and cannot override governance."
    },
    {
      id: "TASK-OPS-002",
      title: "Review model-provider ZDR and no-fallback enforcement",
      owner: "platform",
      dueAt: "2026-07-09",
      status: "doing",
      controlFamily: "CPS 230 service provider risk",
      notes: "OpenRouter requests must fail closed if privacy constraints cannot be met."
    },
    {
      id: "TASK-DATA-003",
      title: "Validate AUSTRAC-style retention labels in audit export",
      owner: "compliance",
      dueAt: "2026-07-11",
      status: "todo",
      controlFamily: "AML/CTF record keeping",
      notes: "Synthetic records only. No raw PII in exports."
    },
    {
      id: "TASK-UI-004",
      title: "Check evidence panel links for every answer",
      owner: "support",
      dueAt: "2026-07-07",
      status: "todo",
      controlFamily: "APP quality and transparency",
      notes: "Every investigation response should show source article IDs."
    }
  ];

  // ON CONFLICT keeps operator-set task status across server restarts.
  const statement = database.prepare(
    `INSERT INTO support_tasks
      (id, title, owner, due_at, status, control_family, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       owner = excluded.owner,
       due_at = excluded.due_at,
       control_family = excluded.control_family,
       notes = excluded.notes`
  );

  for (const task of tasks) {
    statement.run(task.id, task.title, task.owner, task.dueAt, task.status, task.controlFamily, task.notes);
  }
}
