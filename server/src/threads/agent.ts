import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppSettings } from "../config/settings.js";
import type { AppDatabase } from "../models/database.js";
import type { Skill, SupportCase } from "../models/types.js";
import { formatBusinessProfile } from "../services/businessProfile.js";
import { findings, prepareCase } from "../services/caseWork.js";
import { buildDiagnosticContext } from "../services/diagnosticContext.js";
import { searchKnowledgeArticles } from "../services/knowledgeSearch.js";
import { localReason, protocol, protocolGuide } from "../services/protocol.js";
import {
  getBankDocument,
  getSupportCase,
  listBankDocuments,
  listKnowledgeArticles,
  listSupportCases,
  listSupportTasks,
  listTransactions,
  listWorkflowSteps,
} from "../services/repository.js";
import { classifySupportText, redactSensitiveText } from "../utils/security.js";

export type TraceStep = {
  id: string;
  kind: "status" | "plan" | "tool" | "error";
  title: string;
  detail: string;
  tool?: string;
  input?: string;
  output?: string;
  status: "running" | "done" | "error";
  at: number;
  durationMs?: number;
};

export type ThreadSummaryForAgent = {
  id: string;
  name: string;
  caseId: string;
  turnCount: number;
  fileCount: number;
  hasSchedule: boolean;
};

export type ThreadFileForAgent = {
  id: string;
  cid: string;
  title: string;
  body: string;
};

export type ThreadAgentContext = {
  db: AppDatabase;
  settings: AppSettings;
  thread: { id: string; name: string; caseId: string };
  skill: Skill;
  prompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  suggestedTools: string[];
  workerPlan?: string;
  localOnly: boolean;
  workspaceThreads: ThreadSummaryForAgent[];
  threadFiles: ThreadFileForAgent[];
  onStep: (step: TraceStep) => void;
  onReasoningDelta: (delta: string) => void;
  onContentDelta: (delta: string) => void;
  onDraft?: (draft: string) => void;
  onWriteFile?: (title: string, body: string) => { id: string; title: string; updated: boolean };
};

const stripEmoji = (s: string) =>
  s.replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/[ \t]{2,}/g, " ");
const clean = (s: string) => stripEmoji(redactSensitiveText(s).redactedText);

const toolSpecs = [
  {
    name: "list_cases",
    label: "Checking support case queue",
    description:
      "List all open synthetic AusBank support cases with ID, title, product area, severity, status, summary and transaction count.",
    schema: z.strictObject({
      severity: z.enum(["low", "medium", "high", "critical"]).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        severity: {
          type: "string",
          enum: ["low", "medium", "high", "critical"],
          description: "Optional severity filter",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_tasks",
    label: "Loading control & operator tasks",
    description:
      "List all operator and control tasks (ID, title, owner, status, due date, control family, notes).",
    schema: z.strictObject({
      status: z.enum(["todo", "doing", "done"]).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["todo", "doing", "done"],
          description: "Optional status filter",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "inspect_case",
    label: "Inspecting case records",
    description:
      "Inspect a synthetic support case in detail: summary, safe evidence, linked account, transactions, bank source documents, and review protocol. Omit caseId to inspect the current thread's linked case.",
    schema: z.strictObject({
      caseId: z.string().max(80).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        caseId: {
          type: "string",
          description: "Optional synthetic case ID (e.g. CASE-DUP-4550). Defaults to the thread's linked case.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_transactions",
    label: "Searching bank ledger",
    description:
      "Search synthetic bank transactions by keyword, caseId, or status (posted/pending/disputed/returned).",
    schema: z.strictObject({
      query: z.string().max(120).optional(),
      caseId: z.string().max(80).optional(),
      status: z.string().max(40).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Counterparty, rail, description or transaction ID" },
        caseId: { type: "string", description: "Filter to a specific case ID" },
        status: { type: "string", description: "Filter by status (e.g. posted, pending, disputed)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "reconcile_evidence",
    label: "Reconciling case evidence",
    description:
      "Run deterministic evidence reconciliation on a case: compare transaction references, amounts, dates, duplicate postings, and highlight missing evidence.",
    schema: z.strictObject({
      caseId: z.string().max(80).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        caseId: { type: "string", description: "Case ID to reconcile (defaults to current thread case)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "assess_risk",
    label: "Assessing risk & compliance protocol",
    description:
      "Evaluate urgency, escalation owner, APRA/OAIC/AUSTRAC/CDR controls, and required human review steps for a case.",
    schema: z.strictObject({
      caseId: z.string().max(80).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        caseId: { type: "string", description: "Case ID to assess (defaults to current thread case)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_knowledge",
    label: "Searching approved knowledge library",
    description:
      "Search AusBank's approved knowledge articles (payment rails, security/privacy, support diagnostics, CDR, data classification, business profile).",
    schema: z.strictObject({
      query: z.string().max(200).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Topic, keyword, or KB article ID (e.g. KB-PAY-001, Osko, APRA)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_workspace_threads",
    label: "Checking workspace threads",
    description:
      "List all active threads in the operator's workspace (name, linked case, turn count, files, schedules) to coordinate work or recommend handoffs.",
    schema: z.strictObject({}),
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "read_thread_files",
    label: "Reading thread files & briefs",
    description:
      "List and read private Markdown briefs, handoff notes, and read-only shared files accessible to the current thread. Optionally pass title to read a specific file.",
    schema: z.strictObject({
      title: z.string().max(120).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Optional file name or partial match" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "write_thread_file",
    label: "Saving Markdown file to thread",
    description:
      "Create or update a private Markdown (.md) file inside THIS thread's isolated file workspace (e.g. Case-Brief.md, Reconciliation-Summary.md). The operator can view, download, or share it with another thread from handoff.md.",
    schema: z.strictObject({
      title: z.string().trim().min(1).max(80),
      content: z.string().trim().min(10).max(16000),
    }),
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "File name ending in .md (e.g. Case-Summary.md)" },
        content: { type: "string", description: "Markdown body to save into this thread's file store" },
      },
      required: ["title", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "read_bank_document",
    label: "Reading bank source documents",
    description:
      "Read synthetic bank source documents (statements, dispute records, payment traces, CDR consent logs) by documentId, caseId, or search query.",
    schema: z.strictObject({
      documentId: z.string().max(80).optional(),
      caseId: z.string().max(80).optional(),
      query: z.string().max(120).optional(),
    }),
    parameters: {
      type: "object",
      properties: {
        documentId: { type: "string", description: "Exact bank document ID (e.g. DOC-...)" },
        caseId: { type: "string", description: "Filter documents linked to a synthetic case ID" },
        query: { type: "string", description: "Optional search keyword" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "stage_handoff_draft",
    label: "Staging handoff draft",
    description:
      "Stage a Markdown draft note into this thread's handoff.md editor for operator review. Never approves or sends anything.",
    schema: z.strictObject({
      content: z.string().trim().min(10).max(3800),
    }),
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "Concise Markdown handoff or case note for operator review" },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
] as const;

type ToolSpecName = (typeof toolSpecs)[number]["name"];

function resolveCase(db: AppDatabase, requested?: string, fallback?: string): SupportCase | undefined {
  const id = requested?.trim() || fallback?.trim();
  if (!id) return undefined;
  return getSupportCase(db, id);
}

function makeToolExecutor(ctx: ThreadAgentContext) {
  const { db, thread, workspaceThreads, threadFiles, onStep, onDraft } = ctx;

  function runTool(name: string, rawArgs: unknown): string {
    const spec = toolSpecs.find((t) => t.name === name);
    if (!spec) throw new Error(`Unknown tool: ${name}`);
    const parsed = spec.schema.parse(rawArgs ?? {});
    const stepId = randomUUID().slice(0, 8);
    const startedAt = Date.now();
    const argPreview = Object.keys(parsed).length ? JSON.stringify(parsed) : "";

    onStep({
      id: stepId,
      kind: "tool",
      title: spec.label,
      detail: argPreview ? `${name}(${argPreview})` : `${name}()`,
      tool: name,
      input: argPreview || "{}",
      status: "running",
      at: startedAt,
    });

    try {
      let rawOutput = "";
      let summary = "";

      switch (name as ToolSpecName) {
        case "list_cases": {
          const { severity } = parsed as { severity?: string };
          const all = listSupportCases(db).filter((c) => !severity || c.severity === severity);
          summary = `Found ${all.length} synthetic case${all.length === 1 ? "" : "s"}`;
          rawOutput =
            all
              .map((c) => {
                const txCount = listTransactions(db, { caseId: c.id, limit: 20 }).filter(
                  (t) => t.caseId === c.id,
                ).length;
                const p = protocol(c);
                return `- ${c.id} [${c.severity.toUpperCase()} · ${c.status}] ${c.title} (${c.productArea}, owner: ${p.owner}, ${txCount} tx)\n  Summary: ${c.summary}`;
              })
              .join("\n") || "No cases matched.";
          break;
        }
        case "list_tasks": {
          const { status } = parsed as { status?: string };
          const tasks = listSupportTasks(db).filter((t) => !status || t.status === status);
          summary = `Found ${tasks.length} control task${tasks.length === 1 ? "" : "s"}`;
          rawOutput =
            tasks
              .map(
                (t) =>
                  `- ${t.id} [${t.status.toUpperCase()}] ${t.title}\n  Owner: ${t.owner} · Due: ${t.dueAt} · Control: ${t.controlFamily}\n  Notes: ${t.notes}`,
              )
              .join("\n") || "No tasks matched.";
          break;
        }
        case "inspect_case": {
          const { caseId } = parsed as { caseId?: string };
          const item = resolveCase(db, caseId, thread.caseId);
          if (!item) {
            summary = "No case selected or found";
            rawOutput =
              "No case is linked to this thread yet, and no valid caseId was provided. Call list_cases to see available cases.";
            break;
          }
          const data = buildDiagnosticContext(db, item, []);
          const rows = data.transactions.filter((r) => r.caseId === item.id);
          const docs = data.documents.filter((d) => d.caseId === item.id);
          const p = protocol(item);
          summary = `${item.id} · ${rows.length} tx, ${docs.length} doc${docs.length === 1 ? "" : "s"}`;
          rawOutput = [
            `Case: ${item.id} — ${item.title}`,
            `Area: ${item.productArea} · Channel: ${item.channel} · Severity: ${item.severity} · Status: ${item.status}`,
            `Owner: ${p.owner} (${p.urgent ? "URGENT escalation required" : "Standard review"})`,
            `Summary: ${item.summary}`,
            `Safe evidence: ${item.safeEvidence}`,
            data.account
              ? `Linked account: ${data.account.displayName} (${data.account.product}, ${data.account.maskedNumber}, ${data.account.status})`
              : "Linked account: none",
            "Transactions:",
            rows.length
              ? rows
                  .map(
                    (r) =>
                      `  - ${r.id} | ${r.postedAt} | ${r.counterparty} | ${r.currency} ${(r.amountCents / 100).toFixed(2)} | ${r.rail} | ${r.status} | ${r.description}`,
                  )
                  .join("\n")
              : "  (none)",
            "Linked documents:",
            docs.length
              ? docs
                  .map(
                    (d) =>
                      `  - ${d.id} (${d.docType}, ref ${d.reference}): ${d.title}\n    Summary: ${d.summary}\n    Body:\n    ${d.body.slice(0, 1200).replaceAll("\n", "\n    ")}`,
                  )
                  .join("\n")
              : "  (none)",
            "Required protocol checks:",
            ...p.steps.map((s, idx) => `  ${idx + 1}. ${s}`),
          ].join("\n");
          break;
        }
        case "search_transactions": {
          const { query, caseId, status } = parsed as {
            query?: string;
            caseId?: string;
            status?: string;
          };
          const rows = listTransactions(db, {
            query,
            caseId: caseId || undefined,
            limit: 40,
          }).filter((r) => !status || r.status.toLowerCase() === status.toLowerCase());
          summary = `${rows.length} transaction${rows.length === 1 ? "" : "s"} matched`;
          rawOutput =
            rows
              .map(
                (r) =>
                  `- ${r.id} | Case: ${r.caseId ?? "unlinked"} | ${r.postedAt.slice(0, 10)} | ${r.counterparty} | ${r.currency} ${(r.amountCents / 100).toFixed(2)} | ${r.rail} | ${r.status} | ${r.description}`,
              )
              .join("\n") || "No matching transactions found.";
          break;
        }
        case "reconcile_evidence": {
          const { caseId } = parsed as { caseId?: string };
          const item = resolveCase(db, caseId, thread.caseId);
          if (!item) {
            summary = "No case linked";
            rawOutput = "No case selected. Provide a valid caseId or attach a case to this thread first.";
            break;
          }
          const data = buildDiagnosticContext(db, item, []);
          data.transactions = data.transactions.filter((t) => t.caseId === item.id);
          data.documents = data.documents.filter((d) => d.caseId === item.id);
          rawOutput = findings(item, data);
          summary = /could not be matched|missing|Only the case intake|No linked document|Check the purchase date/.test(
            rawOutput,
          )
            ? `${item.id} · Manual verification flag`
            : `${item.id} · Evidence reconciled`;
          break;
        }
        case "assess_risk": {
          const { caseId } = parsed as { caseId?: string };
          const item = resolveCase(db, caseId, thread.caseId);
          if (!item) {
            summary = "General risk baseline";
            rawOutput =
              "No case selected. General AusBank guardrails apply: read-only support, no credentials/PAN/OTP collection, escalate fraud/scam/privacy/finality risks.\n\n" +
              protocolGuide;
            break;
          }
          const p = protocol(item);
          summary = `${item.id} · ${p.urgent ? "Urgent escalation" : "Standard review"} (${p.owner})`;
          rawOutput = [
            `Case: ${item.id} (${item.severity} severity, status: ${item.status})`,
            `Urgency: ${p.urgent ? "URGENT — human escalation required, cannot auto-resolve" : "Standard operator review"}`,
            `Escalation / Review Owner: ${p.owner}`,
            "Required verification steps:",
            ...p.steps.map((s, idx) => `${idx + 1}. ${s}`),
            "Guardrails: Never move money, change customer accounts, send outbound messages, or sign off without operator review.",
          ].join("\n");
          break;
        }
        case "search_knowledge": {
          const { query } = parsed as { query?: string };
          const q = query?.trim() || ctx.prompt;
          const exactId = q.toUpperCase().match(/KB-[A-Z]+-\d+/)?.[0];
          const all = listKnowledgeArticles(db);
          const matched = exactId
            ? all.filter((a) => a.id === exactId)
            : searchKnowledgeArticles(db, q, resolveCase(db, undefined, thread.caseId), 4);
          summary = `${matched.length} article${matched.length === 1 ? "" : "s"} (${matched.map((a) => a.id).join(", ") || "none"})`;
          rawOutput =
            matched
              .map(
                (a) =>
                  `### ${a.id}: ${a.title} (${a.domain})\nSummary: ${a.summary}\n${a.body.replace(/^---[\s\S]*?\n---\s*/, "").slice(0, 1800)}`,
              )
              .join("\n\n") || "No matching knowledge articles.";
          break;
        }
        case "list_workspace_threads": {
          summary = `${workspaceThreads.length} active thread${workspaceThreads.length === 1 ? "" : "s"}`;
          rawOutput =
            workspaceThreads
              .map(
                (t) =>
                  `- "${t.name}"${t.id === thread.id ? " (current)" : ""} | Case: ${t.caseId || "General"} | ${t.turnCount} turns | ${t.fileCount} files${t.hasSchedule ? " | Scheduled" : ""}`,
              )
              .join("\n") || "No threads in workspace.";
          break;
        }
        case "read_thread_files": {
          const { title } = parsed as { title?: string };
          const q = title?.trim().toLowerCase();
          const matched = q
            ? threadFiles.filter((f) => f.title.toLowerCase().includes(q))
            : threadFiles;
          summary = `${matched.length} accessible file${matched.length === 1 ? "" : "s"}`;
          rawOutput =
            matched
              .map(
                (f) =>
                  `### ${f.title} (${f.cid === thread.id ? "owned" : "shared read-only"}, ${f.body.length} chars)\n${f.body.slice(0, 2200)}`,
              )
              .join("\n\n") || "No files saved or shared in this thread yet.";
          break;
        }
        case "write_thread_file": {
          const { title, content } = parsed as { title: string; content: string };
          if (!ctx.onWriteFile) {
            summary = "File writes unavailable";
            rawOutput = "Thread file persistence is not enabled in this context.";
            break;
          }
          const saved = ctx.onWriteFile(title, clean(content));
          // Keep in-memory list current for follow-up tool calls in same turn
          const existingIdx = threadFiles.findIndex((f) => f.id === saved.id);
          const entry = { id: saved.id, cid: thread.id, title: saved.title, body: clean(content) };
          if (existingIdx >= 0) threadFiles[existingIdx] = entry;
          else threadFiles.push(entry);
          summary = `${saved.updated ? "Updated" : "Saved"} ${saved.title} (${entry.body.length} chars)`;
          rawOutput = `${saved.updated ? "Updated" : "Created"} private thread file **${saved.title}** (id: ${saved.id}). The operator can inspect, download, or share it read-only from the handoff.md pane.`;
          break;
        }
        case "read_bank_document": {
          const { documentId, caseId, query } = parsed as {
            documentId?: string;
            caseId?: string;
            query?: string;
          };
          const docsFound = documentId
            ? [getBankDocument(db, documentId)].filter((d): d is NonNullable<typeof d> => Boolean(d))
            : listBankDocuments(db, {
                caseId: caseId || (!query ? thread.caseId || undefined : undefined),
                query,
                limit: 8,
              });
          summary = `${docsFound.length} bank document${docsFound.length === 1 ? "" : "s"}`;
          rawOutput =
            docsFound
              .map(
                (d) =>
                  `### ${d.id} · ${d.title} (${d.docType}, ref ${d.reference}, case ${d.caseId ?? "general"})\nSummary: ${d.summary}\n${d.body.slice(0, 1800)}`,
              )
              .join("\n\n") || "No matching bank source documents found.";
          break;
        }
        case "stage_handoff_draft": {
          const { content } = parsed as { content: string };
          const safeDraft = clean(content);
          onDraft?.(safeDraft);
          summary = `Staged ${safeDraft.length} chars to handoff.md`;
          rawOutput = "Draft staged in the thread's handoff.md pane for operator review. Nothing was sent or approved.";
          break;
        }
      }

      const safeOut = clean(rawOutput).slice(0, 5000);
      const durationMs = Math.max(1, Date.now() - startedAt);
      onStep({
        id: stepId,
        kind: "tool",
        title: spec.label,
        detail: summary,
        tool: name,
        input: argPreview || "{}",
        output: safeOut,
        status: "done",
        at: startedAt,
        durationMs,
      });
      return safeOut;
    } catch (error) {
      const durationMs = Math.max(1, Date.now() - startedAt);
      const msg = error instanceof Error ? error.message : "Tool execution failed";
      onStep({
        id: stepId,
        kind: "error",
        title: spec.label,
        detail: msg,
        tool: name,
        input: argPreview || "{}",
        status: "error",
        at: startedAt,
        durationMs,
      });
      return `Tool error: ${msg}`;
    }
  }

  return { runTool };
}

function buildThreadsSystemPrompt(ctx: ThreadAgentContext): string {
  const linkedCase = resolveCase(ctx.db, undefined, ctx.thread.caseId);
  const allCases = listSupportCases(ctx.db);
  const openTasks = listSupportTasks(ctx.db).filter((t) => t.status !== "done");
  const workflowSteps = listWorkflowSteps(ctx.db, ctx.skill.id);

  return `You are AusBank Copilot, an intelligent, read-only banking support agent running inside the AusBank Threads Workspace (powered by the pinned RadSim worker harness).

Workspace Awareness (you are inside Threads Workspace, NOT the legacy banking desk):
- Left sidebar: Threads list (each thread can be General or linked to a specific banking case), quick Case Queue, and New Thread / Handoff / Tools controls.
- Main pane: Chat with live streaming reasoning traces, tool execution cards, and slash commands (/ask, /auto, /diagnose, /investigate, /risk, /redact, /handoff, /docs, /report, /files, /cron).
- Connected tiled panes (all accessible from the top nav or split controls):
  1. Chat (live streaming reasoning traces, inspectable tool flow, inline / slash commands, and a Case switcher in the header)
  2. Ledger (case transactions, All transactions across the bank, and Cases & tasks queue with one-click Attach to thread)
  3. handoff.md (editable handoff.md, agent-staged drafts, Thread Files & Briefs store, and read-only Bank Source Documents)
  4. Activity (complete run & reasoning history with feedback export)
- Thread File Access System:
  - You have read/write access to THIS thread's private SQLite-backed Markdown file store via read_thread_files and write_thread_file (and read_bank_document for synthetic bank source documents, plus stage_handoff_draft for handoff.md).
  - Files are strictly isolated per thread. Only the human operator can grant read-only access to another thread using Share in handoff.md.
  - When asked to create a report, summary file, briefing document, or save notes to a file, call write_thread_file so it appears immediately in the operator's handoff.md -> Thread Files & Briefs list!

Current Thread State:
- Thread name: ${ctx.thread.name}
- Linked case: ${linkedCase ? `${linkedCase.id} — ${linkedCase.title} (${linkedCase.severity} severity, ${linkedCase.status})` : "None (General workspace thread — you still have full read-only access to all cases, tasks, transactions, threads, and knowledge via tools!)"}
- Workspace snapshot: ${allCases.length} synthetic cases in queue, ${openTasks.length} open control tasks, ${ctx.workspaceThreads.length} active threads, ${ctx.threadFiles.length} accessible thread files.
- Active skill: ${ctx.skill.command} (${ctx.skill.name}) — ${ctx.skill.description}
${workflowSteps.length ? "Skill steps: " + workflowSteps.map((s) => `${s.position}. ${s.title}`).join(" → ") : ""}

Operating Rules:
1. ALWAYS use your read-only tools to inspect real data before answering! Do NOT guess or say "I don't know what tasks/cases/transactions exist" — call list_tasks, list_cases, search_transactions, inspect_case, reconcile_evidence, assess_risk, search_knowledge, or list_workspace_threads immediately!
2. If the user asks about today's tasks, priorities, or workload, call BOTH list_tasks and list_cases so you give a prioritized, actionable brief referencing exact IDs (e.g. TASK-SEC-001, CASE-CARD-7712).
3. If the user asks about transactions on a General thread, call search_transactions (or list_cases) to inspect actual bank transactions and suggest which case to attach.
4. When working on a linked case, inspect/reconcile evidence and assess risk before recommending next steps. If preparing a handoff or case note, also call stage_handoff_draft so it lands right in their Documents & Handoff pane.
5. Scope: Focus on AusBank banking operations, cases, tasks, payments, compliance, and the synthetic business profile. Politely steer off-topic requests back to AusBank work.
6. Safety: Synthetic data only. Never ask for passwords, OTPs, CVVs, raw PANs, or API keys. Never claim to move money, modify accounts, send external emails, or sign off — human operators always approve decisions.
7. Formatting: Write crisp, scannable Markdown (clear headings, concise bullet points, bold case/task/KB IDs like **CASE-DUP-4550**, **TASK-SEC-001**, **KB-PAY-001**). NEVER use emojis, pictographs, or decorative symbols anywhere in your response or reasoning. Use plain text labels only (e.g. HIGH, MEDIUM, LOW). Be direct, knowledgeable, and genuinely helpful in Australian English.

Approved AusBank business profile:
${formatBusinessProfile()}`;
}

type StreamedToolCall = {
  id: string;
  name: string;
  arguments: string;
};

async function streamOpenRouterTurn(
  settings: AppSettings,
  messages: unknown[],
  tools: unknown[],
  onReasoningDelta: (delta: string) => void,
  onContentDelta: (delta: string) => void,
): Promise<{
  content: string;
  reasoning: string;
  toolCalls: StreamedToolCall[];
}> {
  const response = await fetch(`${settings.openRouterBaseUrl}/chat/completions`, {
    signal: AbortSignal.timeout(90000),
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.openRouterApiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://127.0.0.1:5173",
      "X-Title": "AusBank Threads Copilot",
    },
    body: JSON.stringify({
      model: settings.openRouterModel,
      provider: settings.openRouterProvider,
      messages,
      tools,
      tool_choice: "auto",
      max_tokens: 2200,
      temperature: 0.2,
      reasoning: { effort: "high", exclude: false },
      include_reasoning: true,
      stream: true,
    }),
  });

  if (!response.ok || !response.body) {
    const details = await response.text().catch(() => "");
    throw new Error(`OpenRouter ${response.status}: ${details.slice(0, 200)}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let reasoning = "";
  const toolCallMap = new Map<number, StreamedToolCall>();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (!data || data === "[DONE]") continue;
        let parsed: any;
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        const delta = parsed?.choices?.[0]?.delta;
        if (!delta) continue;

        const rChunk =
          typeof delta.reasoning === "string"
            ? delta.reasoning
            : typeof delta.reasoning_content === "string"
              ? delta.reasoning_content
              : Array.isArray(delta.reasoning_details)
                ? delta.reasoning_details
                    .map((d: any) => (typeof d?.text === "string" ? d.text : ""))
                    .join("")
                : "";
        if (rChunk) {
          reasoning += rChunk;
          onReasoningDelta(rChunk);
        }

        if (typeof delta.content === "string" && delta.content) {
          content += delta.content;
          onContentDelta(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const index = typeof tc.index === "number" ? tc.index : 0;
            const existing = toolCallMap.get(index) ?? {
              id: tc.id || `call_${index}`,
              name: "",
              arguments: "",
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) existing.arguments += tc.function.arguments;
            toolCallMap.set(index, existing);
          }
        }
      }
    }
  }

  const toolCalls = [...toolCallMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => tc)
    .filter((tc) => tc.name);

  return { content, reasoning, toolCalls };
}

async function runOfflineSmartAgent(
  ctx: ThreadAgentContext,
  runTool: (name: string, args: unknown) => string,
): Promise<{ answer: string; reasoning: string }> {
  const { db, thread, skill, prompt, suggestedTools, onReasoningDelta, onContentDelta } = ctx;
  const q = prompt.trim();
  const ql = q.toLowerCase();
  const linkedCase = resolveCase(db, undefined, thread.caseId);

  const emitThought = (t: string) => {
    onReasoningDelta(t);
  };
  const emitAnswer = async (text: string) => {
    const safe = clean(text);
    for (const piece of safe.match(/[\s\S]{1,80}/gu) ?? []) {
      onContentDelta(piece);
    }
    return safe;
  };

  if (skill.command === "/redact") {
    const thought = "Applying deterministic local redaction rules to strip sensitive identifiers.\n";
    emitThought(thought);
    const out = linkedCase && /selected case|this case/i.test(ql) ? linkedCase.safeEvidence : clean(q);
    return { answer: await emitAnswer(out), reasoning: thought };
  }

  const thoughts: string[] = [];
  const pushThought = (line: string) => {
    thoughts.push(line);
    emitThought(line + "\n");
  };

  pushThought(
    `Evaluating ${skill.command} request in thread "${thread.name}" (${linkedCase ? linkedCase.id : "General workspace"}).`,
  );

  // Tasks & daily workload query
  if (/\b(task|tasks|todo|to-do|address today|priorit|workload|open items|what.*do i have)\b/.test(ql)) {
    pushThought("Querying open control tasks and priority cases from SQLite.");
    const tasksOut = runTool("list_tasks", {});
    const casesOut = runTool("list_cases", {});
    const threadsOut = runTool("list_workspace_threads", {});
    pushThought("Synthesising prioritized daily action plan across urgent cases and open control tasks.");
    const answer = [
      "## Today's AusBank Priorities",
      "",
      "### Open Control & Support Tasks",
      tasksOut,
      "",
      "### Active Support Case Queue",
      casesOut,
      "",
      "### Workspace Threads",
      threadsOut,
      "",
      "**Recommended next step:** Start with any **CRITICAL** or **HIGH** severity case above (click a case in the **Overview** pane or use the Case switcher in the header to attach it to this thread), then review open control tasks.",
    ].join("\n");
    return { answer: await emitAnswer(answer), reasoning: thoughts.join("\n") };
  }

  // Transactions query
  if (/\b(transaction|transactions|ledger|fare|charge|debit|pending|posted|osko|bpay|becs)\b/.test(ql) && !linkedCase) {
    pushThought("No case is attached to this thread yet — searching across all synthetic bank transactions.");
    const txOut = runTool("search_transactions", {});
    const casesOut = runTool("list_cases", {});
    pushThought("Grouping matching transactions so the operator can attach the relevant case directly.");
    const answer = [
      "## Bank Ledger Overview (No Case Linked Yet)",
      "",
      "Here are the current synthetic transactions across AusBank cases:",
      txOut,
      "",
      "### Related Cases",
      casesOut,
      "",
      "**Tip:** Open the **Ledger** pane or pick a case from the header dropdown to attach it to this thread for full reconciliation and drafting.",
    ].join("\n");
    return { answer: await emitAnswer(answer), reasoning: thoughts.join("\n") };
  }

  // Linked case workflow
  if (linkedCase) {
    pushThought(`Inspecting linked case ${linkedCase.id} records, reconciling evidence, and checking escalation protocol.`);
    const inspected = runTool("inspect_case", { caseId: linkedCase.id });
    const reconciled = runTool("reconcile_evidence", { caseId: linkedCase.id });
    const risk = runTool("assess_risk", { caseId: linkedCase.id });
    const kb = runTool("search_knowledge", { query: linkedCase.productArea + " " + q });
    const data = buildDiagnosticContext(db, linkedCase, []);
    data.transactions = data.transactions.filter((t) => t.caseId === linkedCase.id);
    data.documents = data.documents.filter((d) => d.caseId === linkedCase.id);

    if (skill.command === "/handoff" || /\b(handoff|draft|prepare|handle)\b/.test(ql)) {
      const prepared = prepareCase(linkedCase, data, /\breply\b/.test(ql) ? "reply" : "prepare");
      if (prepared.draft) {
        pushThought("Staging handoff note into Documents & Handoff for operator review.");
        runTool("stage_handoff_draft", { content: prepared.draft });
      }
    }

    const kbIds = [...kb.matchAll(/KB-[A-Z]+-\d+/g)].map((m) => m[0]);
    const uniqueKb = [...new Set(kbIds)];
    pushThought(`Completed local evidence synthesis with ${uniqueKb.length} knowledge citations.`);

    const answer = [
      `## ${linkedCase.id} — ${linkedCase.title}`,
      "",
      `**Severity:** ${linkedCase.severity.toUpperCase()} · **Status:** ${linkedCase.status} · **Area:** ${linkedCase.productArea}`,
      "",
      "### Reconciled Evidence",
      reconciled,
      "",
      "### Risk & Escalation Protocol",
      risk,
      "",
      "### Reference Sources",
      uniqueKb.length ? uniqueKb.map((id) => `- **${id}**`).join("\n") : "- Approved AusBank playbooks",
      "",
      "*(Offline mode — configure `OPENROUTER_API_KEY` in `secrets/settings.env` for full live reasoning.)*",
    ].join("\n");
    void inspected;
    return { answer: await emitAnswer(answer), reasoning: thoughts.join("\n") };
  }

  // General banking / knowledge / threads query
  const toolsToRun = suggestedTools.length ? suggestedTools.slice(0, 3) : ["search_knowledge", "list_cases"];
  const outputs: string[] = [];
  for (const toolName of toolsToRun) {
    if (toolSpecs.some((t) => t.name === toolName)) {
      pushThought(`Running ${toolName} to gather grounded AusBank data.`);
      const res = runTool(toolName, toolName === "search_knowledge" ? { query: q } : {});
      outputs.push(`### ${toolName.replaceAll("_", " ")}\n${res}`);
    }
  }
  pushThought("Compiled grounded response from local database and approved knowledge library.");
  const answer = [
    "## AusBank Workspace Summary",
    "",
    ...outputs,
    "",
    "**Next step:** Attach a case from the header or **Overview** pane to run case-specific reconciliation and drafts.",
  ].join("\n\n");
  return { answer: await emitAnswer(answer), reasoning: thoughts.join("\n") };
}

export async function runStreamingThreadAgent(
  ctx: ThreadAgentContext,
): Promise<{ answer: string; reasoning: string }> {
  const { db, settings, thread, skill, prompt, history, workerPlan, localOnly, onStep, onReasoningDelta, onContentDelta } =
    ctx;

  if (workerPlan) {
    onStep({
      id: randomUUID().slice(0, 8),
      kind: "plan",
      title: "RadSim worker plan",
      detail: workerPlan,
      status: "done",
      at: Date.now(),
    });
  }

  const classification = classifySupportText(prompt);
  const { redactedText, redactions } = redactSensitiveText(prompt);
  const linkedCase = resolveCase(db, undefined, thread.caseId);
  const safetyFlag = /\b(?:scam|fraud|unauthorised|unauthorized|stolen|compromised)\b/i.test(redactedText);
  const reason = localReason(
    skill.command,
    classification === "restricted",
    redactions.length > 0,
    linkedCase,
  );

  const { runTool } = makeToolExecutor(ctx);

  if (reason === "Sensitive input") {
    const msg = "Kept on this device. Remove sensitive details and ask again with masked references only.";
    onContentDelta(msg);
    return { answer: msg, reasoning: "Blocked outbound provider call due to detected sensitive/restricted input." };
  }

  const useLiveOpenRouter =
    !localOnly &&
    Boolean(settings.openRouterApiKey) &&
    skill.command !== "/redact" &&
    !reason;

  if (!useLiveOpenRouter) {
    onStep({
      id: randomUUID().slice(0, 8),
      kind: "status",
      title: reason ? `Local guarded mode (${reason})` : "Local workspace engine",
      detail: safetyFlag
        ? "Urgent/fraud signal kept on-device"
        : localOnly
          ? "Scheduled or redacted turn kept local"
          : "Using local synthetic database tools",
      status: "done",
      at: Date.now(),
    });
    return runOfflineSmartAgent(ctx, runTool);
  }

  const openRouterTools = toolSpecs.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const messages: any[] = [
    { role: "system", content: buildThreadsSystemPrompt(ctx) },
    ...history.slice(-10).map((m) => ({
      role: m.role,
      content: clean(m.content),
    })),
    {
      role: "user",
      content: clean(
        `[Thread: ${thread.name} | Linked case: ${linkedCase?.id ?? "None"} | Skill: ${skill.command}]\n${redactedText}`,
      ),
    },
  ];

  const routeStepId = randomUUID().slice(0, 8);
  const routeStart = Date.now();
  onStep({
    id: routeStepId,
    kind: "status",
    title: "Consulting AusBank assistant",
    detail: `Live workspace · ${toolSpecs.length} read-only tools`,
    status: "running",
    at: routeStart,
  });

  let totalReasoning = "";
  let finalAnswer = "";

  try {
    for (let turn = 0; turn < 6; turn++) {
      let streamedAnyContentThisTurn = false;
      const turnResult = await streamOpenRouterTurn(
        settings,
        messages,
        openRouterTools,
        (rDelta) => {
          const cleanDelta = stripEmoji(rDelta);
          totalReasoning += cleanDelta;
          if (cleanDelta) onReasoningDelta(cleanDelta);
        },
        (cDelta) => {
          const cleanDelta = stripEmoji(cDelta);
          if (!cleanDelta) return;
          streamedAnyContentThisTurn = true;
          onContentDelta(cleanDelta);
        },
      );

      if (turn === 0) {
        onStep({
          id: routeStepId,
          kind: "status",
          title: "Assistant connected",
          detail: turnResult.toolCalls.length
            ? `Running ${turnResult.toolCalls.length} workspace tool${turnResult.toolCalls.length === 1 ? "" : "s"}`
            : "Preparing response",
          status: "done",
          at: routeStart,
          durationMs: Math.max(1, Date.now() - routeStart),
        });
      }

      if (!turnResult.toolCalls.length) {
        finalAnswer = turnResult.content.trim();
        break;
      }

      // Append assistant message with tool_calls for next turn
      messages.push({
        role: "assistant",
        content: turnResult.content || null,
        tool_calls: turnResult.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: tc.arguments || "{}" },
        })),
      });

      // If the model emitted brief transitional prose before calling a tool, add a separator
      if (streamedAnyContentThisTurn && turnResult.content.trim()) {
        onContentDelta("\n\n");
        finalAnswer += turnResult.content + "\n\n";
      }

      for (const tc of turnResult.toolCalls) {
        let parsedArgs: unknown = {};
        try {
          parsedArgs = tc.arguments?.trim() ? JSON.parse(tc.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolOutput = runTool(tc.name, parsedArgs);
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: toolOutput,
        });
      }
    }

    if (!finalAnswer.trim()) {
      throw new Error("Empty response from model");
    }

    return {
      answer: clean(finalAnswer),
      reasoning: clean(totalReasoning),
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "Provider unavailable";
    onStep({
      id: routeStepId,
      kind: "error",
      title: "Assistant connection issue",
      detail: settings.allowModelSimulation
        ? "Switching to local workspace engine"
        : errMsg,
      status: "error",
      at: routeStart,
      durationMs: Math.max(1, Date.now() - routeStart),
    });

    if (!settings.allowModelSimulation) {
      throw error;
    }

    const fallback = await runOfflineSmartAgent(ctx, runTool);
    return {
      answer: fallback.answer,
      reasoning: [totalReasoning, fallback.reasoning].filter(Boolean).join("\n"),
    };
  }
}
