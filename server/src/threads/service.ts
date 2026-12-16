import { randomUUID } from "node:crypto";
import { CronExpressionParser } from "cron-parser";
import { z } from "zod";
import type { Express, Response } from "express";
import type { HttpRouteDependencies } from "../controllers/httpRoutes.js";
import {
  listSkills,
  listSupportCases,
  getSupportCase,
  insertAuditEvent,
  createSession,
  listKnowledgeArticles,
  listSupportTasks,
  listTransactions,
  updateTaskStatus,
} from "../services/repository.js";
import { buildDiagnosticContext } from "../services/diagnosticContext.js";
import { protocol } from "../services/protocol.js";
import { findings, prepareCase } from "../services/caseWork.js";
import { classifySupportText, redactSensitiveText } from "../utils/security.js";
import { startWorker, mailReady, inbox } from "./runtime.js";
import { runStreamingThreadAgent, type TraceStep } from "./agent.js";

const clean = (s: string) => redactSensitiveText(s).redactedText;
const inputText = (s: string) => {
  const masked = clean(s);
  return classifySupportText(masked) === "restricted"
    ? "[Restricted input withheld]"
    : masked;
};

const id = z.uuid(),
  text = z.string().trim().min(1).max(4000);

const action = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("new"),
    name: text.max(70),
    caseId: z.string().max(80),
  }),
  z.strictObject({
    op: z.literal("rename"),
    id,
    name: text.max(70),
  }),
  z.strictObject({
    op: z.literal("link"),
    id,
    caseId: z.string().max(80),
  }),
  z.strictObject({
    op: z.literal("delete"),
    id,
  }),
  z.strictObject({
    op: z.literal("task_status"),
    taskId: z.string().trim().min(1).max(80),
    status: z.enum(["todo", "doing", "done"]),
  }),
  z.strictObject({ op: z.literal("ask"), id, q: text }),
  z.strictObject({ op: z.literal("handoff"), id, to: id, note: text }),
  z.strictObject({
    op: z.literal("schedule"),
    id,
    cron: z.string().max(70),
    task: z.enum(["check", "report"]),
  }),
  z.strictObject({ op: z.literal("cancel"), id, job: id }),
  z.strictObject({ op: z.literal("mail"), id, allow: z.boolean() }),
  z.strictObject({ op: z.literal("share"), id, to: id, file: id }),
  z.strictObject({ op: z.literal("save"), id, body: text }),
  z.strictObject({
    op: z.literal("create_file"),
    id,
    title: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(16000),
  }),
  z.strictObject({ op: z.literal("delete_file"), id, file: id }),
]);

function safeFileTitle(raw: string) {
  const base = raw
    .replaceAll("\\", "/")
    .split("/")
    .pop()!
    .replace(/[^a-zA-Z0-9._ -]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const name = base || "Note";
  return /\.(md|txt)$/i.test(name) ? name : name + ".md";
}

type Thread = { id: string; name: string; caseId: string; mail: number };
type Run = {
  uid: string;
  cid: string;
  q: string;
  kind: string;
  answer: string | null;
  trace: string;
  created: number;
  reasoning?: string | null;
  draft?: string | null;
};
type Job = { id: string; cid: string; cron: string; task: string; due: number };
type ThreadFile = { id: string; cid: string; title: string; body: string };

const next = (cron: string, now: number) => {
  if (cron.trim().split(/\s+/).length !== 5 || !/^[0-9*,/ -]+$/.test(cron))
    throw Error("Invalid cron");
  return CronExpressionParser.parse(cron, {
    tz: "UTC",
    currentDate: new Date(now),
  })
    .next()
    .getTime();
};

export function threads({ database: db, settings }: HttpRouteDependencies) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY, name TEXT, caseId TEXT, mail INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS turns(uid TEXT PRIMARY KEY,cid TEXT REFERENCES threads(id),q TEXT,kind TEXT,answer TEXT,trace TEXT,created INTEGER);
    CREATE INDEX IF NOT EXISTS by_thread ON turns(cid,created);
    CREATE TABLE IF NOT EXISTS thread_files(id TEXT PRIMARY KEY,cid TEXT REFERENCES threads(id),title TEXT,body TEXT);
    CREATE TABLE IF NOT EXISTS thread_jobs(id TEXT PRIMARY KEY,cid TEXT REFERENCES threads(id),cron TEXT,task TEXT,due INTEGER);
    CREATE TABLE IF NOT EXISTS thread_grants(file TEXT REFERENCES thread_files(id),cid TEXT REFERENCES threads(id),PRIMARY KEY(file,cid));
  `);

  // Safe schema migration for reasoning and draft columns on existing SQLite DBs
  const turnCols = (db.prepare("PRAGMA table_info(turns)").all() as Array<{ name: string }>).map((c) => c.name);
  if (!turnCols.includes("reasoning")) {
    db.exec("ALTER TABLE turns ADD COLUMN reasoning TEXT DEFAULT ''");
  }
  if (!turnCols.includes("draft")) {
    db.exec("ALTER TABLE turns ADD COLUMN draft TEXT DEFAULT ''");
  }

  const workers = new Map<string, Awaited<ReturnType<typeof startWorker>>>();
  const active = new Set<string>();
  const idle = new Map<string, NodeJS.Timeout>();
  const sseClients = new Set<Response>();
  const skills = listSkills(db);

  function broadcast(event: string, data: unknown) {
    if (!sseClients.size) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  const get = (key: string) => {
    const t = db.prepare("SELECT * FROM threads WHERE id=?").get(key) as Thread | undefined;
    if (!t) throw Error("No thread");
    return t;
  };

  const audit = (key: string, title: string) =>
    insertAuditEvent(db, key, "thread.action", title, []);

  function context(t: Thread) {
    const item = t.caseId ? getSupportCase(db, t.caseId) : undefined;
    if (t.caseId && !item) throw Error("Missing case");
    const data = buildDiagnosticContext(db, item, []);
    const rows = data.transactions.filter((r) => item && r.caseId === item.id);
    const docs = data.documents.filter((r) => item && r.caseId === item.id);
    const guide = item ? protocol(item) : null;
    return { item, data, rows, docs, guide };
  }

  function files(t: Thread): ThreadFile[] {
    return db
      .prepare(
        "SELECT * FROM thread_files WHERE cid=? OR id IN (SELECT file FROM thread_grants WHERE cid=?)",
      )
      .all(t.id, t.id) as ThreadFile[];
  }

  function upsertOwnedFile(cid: string, rawTitle: string, rawBody: string) {
    const title = safeFileTitle(rawTitle);
    const body = inputText(rawBody);
    const existing = db
      .prepare("SELECT id FROM thread_files WHERE cid=? AND lower(title)=lower(?)")
      .get(cid, title) as { id: string } | undefined;
    if (existing) {
      db.prepare("UPDATE thread_files SET title=?, body=? WHERE id=? AND cid=?").run(
        title,
        body,
        existing.id,
        cid,
      );
      audit(cid, "Updated file " + title);
      broadcast("state.changed", { cid, file: title });
      return { id: existing.id, title, updated: true };
    }
    const fid = randomUUID();
    db.prepare("INSERT INTO thread_files VALUES(?,?,?,?)").run(fid, cid, title, body);
    audit(cid, "Created file " + title);
    broadcast("state.changed", { cid, file: title });
    return { id: fid, title, updated: false };
  }

  function state() {
    const all = db.prepare("SELECT * FROM threads ORDER BY rowid").all() as Thread[];
    const allCases = listSupportCases(db);
    const allTx = listTransactions(db, { limit: 100 });
    const allTasks = listSupportTasks(db);
    const allJobs = db.prepare("SELECT * FROM thread_jobs").all() as Job[];
    const allTurns = db.prepare("SELECT * FROM turns ORDER BY rowid").all() as Run[];

    return {
      provider: {
        name: settings.openRouterApiKey ? "OpenRouter" : "Simulation",
        model: settings.openRouterModel || "local-demo",
        live: Boolean(settings.openRouterApiKey),
        simulation: !settings.openRouterApiKey,
      },
      mailReady: mailReady(),
      cases: allCases.map((c) => {
        const p = protocol(c);
        const caseTx = allTx.filter((tx) => tx.caseId === c.id);
        return {
          id: c.id,
          title: c.title,
          productArea: c.productArea,
          channel: c.channel,
          severity: c.severity,
          status: c.status,
          summary: c.summary,
          owner: p.owner,
          urgent: p.urgent,
          transactionCount: caseTx.length,
        };
      }),
      tasks: allTasks,
      allTransactions: allTx.map((r) => ({
        id: r.id,
        caseId: r.caseId ?? "",
        counterparty: r.counterparty,
        postedAt: r.postedAt.slice(0, 10),
        amount: r.currency + " " + (r.amountCents / 100).toFixed(2),
        status: r.status,
        rail: r.rail,
        description: r.description,
      })),
      threads: all.map((t) => {
        const { item, data, rows, docs, guide } = context(t);
        const latestDraftTurn = [...allTurns]
          .reverse()
          .find((turn) => turn.cid === t.id && turn.draft && turn.draft.trim());
        return {
          ...t,
          caseTitle: item?.title ?? "",
          severity: item?.severity ?? "",
          caseStatus: item?.status ?? "",
          caseSummary: item?.summary ?? "",
          urgent: guide?.urgent ?? false,
          team: guide?.owner ?? "General",
          finding: item ? findings(item, data) : "General workspace thread",
          next:
            guide?.steps.join(" ") ??
            "Ask about today's tasks, open cases, bank transactions or approved knowledge.",
          protocolSteps: guide?.steps ?? [],
          rows: rows.map((r) => [
            r.counterparty,
            r.id + " · " + r.postedAt.slice(0, 10),
            r.currency + " " + (r.amountCents / 100).toFixed(2),
            r.status,
          ]),
          docs: docs.map((d) => ({
            id: d.id,
            title: d.title,
            docType: d.docType,
            reference: d.reference,
            summary: d.summary,
            body: d.body,
          })),
          files: files(t),
          stagedDraft: latestDraftTurn?.draft || "",
        };
      }),
      jobs: allJobs,
      events: allTurns.map((r) => ({
        ...r,
        reasoning: r.reasoning ?? "",
        draft: r.draft ?? "",
        trace: JSON.parse(r.trace),
      })),
    };
  }

  function queue(
    cid: string,
    q: string,
    kind = "ask",
    answer: string | null = null,
  ) {
    const uid = randomUUID();
    db.prepare(
      "INSERT INTO turns(uid,cid,q,kind,answer,trace,created,reasoning,draft) VALUES(?,?,?,?,?,'[]',?,'','')",
    ).run(uid, cid, clean(q), kind, answer, Date.now());
    audit(cid, kind + " · " + uid);
    broadcast("state.changed", { cid, uid, kind });
    if (!answer) queueMicrotask(() => void drain(cid));
    return uid;
  }

  async function execute(t: Thread, r: Run) {
    const trace: TraceStep[] = [];
    let reasoningText = "";
    let stagedDraft = "";

    const saveTrace = () => {
      db.prepare("UPDATE turns SET trace=? WHERE uid=?").run(
        JSON.stringify(trace),
        r.uid,
      );
    };

    const upsertStep = (step: TraceStep) => {
      const safeStep: TraceStep = {
        ...step,
        title: clean(step.title),
        detail: clean(step.detail),
        input: step.input ? clean(step.input) : undefined,
        output: step.output ? clean(step.output).slice(0, 3500) : undefined,
      };
      const existingIdx = trace.findIndex((s) => s.id === safeStep.id);
      if (existingIdx >= 0) trace[existingIdx] = safeStep;
      else trace.push(safeStep);
      saveTrace();
      broadcast("turn.step", { uid: r.uid, cid: t.id, step: safeStep });
    };

    const quickStep = (
      title: string,
      detail = "",
      kind: TraceStep["kind"] = "status",
      output?: string,
    ) => {
      upsertStep({
        id: randomUUID().slice(0, 8),
        kind,
        title,
        detail,
        output,
        status: "done",
        at: Date.now(),
      });
    };

    const { item, rows, docs, data, guide } = context(t);
    const q = r.q;
    const capability =
      r.kind === "handoff"
        ? "handoff"
        : r.kind === "report"
          ? "write"
          : /^\/records\b/i.test(q)
            ? "records"
            : /^(?:\/mail\b|(?:read|check|show) (?:my )?(?:mail|email|inbox)\b)/i.test(
                  q,
                )
              ? "inbox"
              : /^(?:\/files\b|(?:read|check|show) (?:the )?(?:shared )?files)/i.test(
                    q,
                  )
                ? "shared"
                : /^(?:\/docs\b|(?:read|check|show|search) (?:the )?(?:docs|documents))/i.test(
                      q,
                    )
                  ? "documents"
                  : /^(?:\/report\b|(?:make|create|write|generate) (?:a |an )?(?:report|document|brief))/i.test(
                        q,
                      )
                    ? "write"
                    : "bank";

    broadcast("turn.start", { uid: r.uid, cid: t.id });
    quickStep(
      "Opening thread worker",
      `${t.name}${t.caseId ? " · " + t.caseId : " · General"}`,
    );

    if (!workers.has(t.id)) {
      const startId = randomUUID().slice(0, 8);
      const started = Date.now();
      upsertStep({
        id: startId,
        kind: "status",
        title: "Starting isolated RadSim worker",
        detail: "radsimcli 1.8.0 subprocess",
        status: "running",
        at: started,
      });
      const w = await startWorker(t.id);
      if (stopped) {
        w.close();
        throw Error("Shutting down");
      }
      workers.set(t.id, w);
      upsertStep({
        id: startId,
        kind: "status",
        title: "Isolated RadSim worker ready",
        detail: "radsimcli 1.8.0 · read-only boundary",
        status: "done",
        at: started,
        durationMs: Math.max(1, Date.now() - started),
      });
    }

    const history = (
      db
        .prepare(
          "SELECT q,answer FROM turns WHERE cid=? AND answer IS NOT NULL AND rowid<(SELECT rowid FROM turns WHERE uid=?) ORDER BY rowid DESC LIMIT 6",
        )
        .all(t.id, r.uid) as Array<{ q: string; answer: string }>
    )
      .reverse()
      .flatMap((h) => [
        { role: "user" as const, content: h.q },
        { role: "assistant" as const, content: h.answer },
      ]);

    const answer = await workers.get(t.id)!.turn(
      {
        q,
        uid: r.uid,
        history,
        capability,
        skills: skills.map((s) => s.command),
        hasCase: !!item,
        caseId: t.caseId || undefined,
      },
      async (workerPlan) => {
        const command = workerPlan.skill;

        if (capability === "inbox") {
          quickStep("Checking mailbox permission", "IMAP read-only headers", "tool");
          if (!get(t.id).mail)
            return "Mailbox access is off. Enable it in Thread tools for this thread.";
          const headers = await inbox();
          return get(t.id).mail ? clean(headers) : "Mailbox access was revoked.";
        }

        if (capability === "shared") {
          const accessible = files(t);
          quickStep(
            "Reading accessible files",
            `${accessible.length} file${accessible.length === 1 ? "" : "s"}`,
            "tool",
          );
          return (
            accessible
              .map((f) => "### " + f.title + "\n" + f.body)
              .join("\n\n")
              .slice(0, 16000) || "No accessible files."
          );
        }

        if (capability === "documents") {
          const query = q
            .replace(
              /^(\/docs|(?:read|check|show|search) (?:the )?(?:docs|documents))\s*/i,
              "",
            )
            .toLowerCase();
          const found = [...docs, ...listKnowledgeArticles(db)].filter(
            (d) =>
              !query ||
              [d.title, d.id, d.body].join(" ").toLowerCase().includes(query),
          );
          quickStep(
            "Checked approved sources",
            found.map((d) => d.id).join(", "),
            "tool",
            found.map((d) => `${d.id} · ${d.title}`).join("\n"),
          );
          return (
            clean(
              found
                .map(
                  (d) =>
                    "### " +
                    d.id +
                    " · " +
                    d.title +
                    "\n" +
                    (query ? d.body : d.summary),
                )
                .join("\n\n")
                .slice(0, 12000),
            ) || "No matching documents."
          );
        }

        if (capability === "records") {
          const sourceRows = item ? rows : listTransactions(db, { limit: 40 });
          const matched = sourceRows.filter(
            (x) => q.trim() === "/records" || q.includes(x.id),
          );
          quickStep(
            "Inspected ledger records",
            `${matched.length} transaction${matched.length === 1 ? "" : "s"}`,
            "tool",
          );
          return (
            matched
              .map((x) =>
                [
                  x.id,
                  x.counterparty,
                  x.status,
                  x.currency + " " + (x.amountCents / 100).toFixed(2),
                  x.postedAt.slice(0, 10),
                ].join(" · "),
              )
              .join("\n") || "No matching rows."
          );
        }

        if (capability === "handoff") {
          quickStep(
            "Received operator-approved handoff",
            "No source permissions inherited — checking against this thread's case",
            "tool",
          );
          return (
            "Handoff received.\n\n" +
            q +
            "\n\n" +
            (item
              ? "### Checked against " +
                item.id +
                "\n" +
                findings(item, data) +
                "\n\n**Next steps:** " +
                guide!.steps.join(" ")
              : "Review the note before acting. Attach a case from the header to reconcile records.")
          );
        }

        if (capability === "write") {
          const title = "Brief-" + r.uid.slice(0, 8) + ".md";
          const last = db
            .prepare(
              "SELECT answer FROM turns WHERE cid=? AND kind='ask' AND answer IS NOT NULL AND rowid<(SELECT rowid FROM turns WHERE uid=?) ORDER BY rowid DESC LIMIT 1",
            )
            .get(t.id, r.uid) as { answer?: string } | undefined;
          const incoming = db
            .prepare(
              "SELECT q FROM turns WHERE cid=? AND kind='handoff' AND rowid<(SELECT rowid FROM turns WHERE uid=?) ORDER BY rowid DESC LIMIT 1",
            )
            .get(t.id, r.uid) as { q?: string } | undefined;
          const instruction = q
            .replace(
              /^(?:\/report|(?:make|create|write|generate) (?:a |an )?(?:report|document|brief))\s*/i,
              "",
            )
            .trim();
          const body = clean(
            "# " +
              t.name +
              (instruction ? "\n\n" + instruction : "") +
              "\n\n" +
              (item
                ? (prepareCase(item, data, "prepare").draft ??
                  findings(item, data))
                : String(last?.answer ?? q)) +
              (docs.length
                ? "\n\n## Linked Documents\n" +
                  docs.map((d) => "- " + d.title).join("\n")
                : "") +
              (incoming
                ? "\n\n## Received note (unverified)\n" + incoming.q
                : ""),
          );
          db.prepare("INSERT OR IGNORE INTO thread_files VALUES(?,?,?,?)").run(
            r.uid,
            t.id,
            title,
            body,
          );
          stagedDraft = body;
          quickStep("Created private document", title, "tool", body.slice(0, 600));
          broadcast("state.changed", { cid: t.id, file: title });
          return `Created **${title}** in Documents & Handoff.\n\n${body}`;
        }

        const skill = skills.find((s) => s.command === command) ?? skills[0];
        const localOnly =
          r.kind === "check" ||
          q.includes("[REDACTED") ||
          q.includes("[Restricted");

        const allThreads = db.prepare("SELECT * FROM threads ORDER BY rowid").all() as Thread[];
        const workspaceThreads = allThreads.map((wt) => {
          const turnCount = (
            db.prepare("SELECT COUNT(*) AS n FROM turns WHERE cid=?").get(wt.id) as { n: number }
          ).n;
          const fileCount = (
            db
              .prepare(
                "SELECT COUNT(*) AS n FROM thread_files WHERE cid=? OR id IN (SELECT file FROM thread_grants WHERE cid=?)",
              )
              .get(wt.id, wt.id) as { n: number }
          ).n;
          const hasSchedule = Boolean(
            db.prepare("SELECT 1 FROM thread_jobs WHERE cid=?").get(wt.id),
          );
          return {
            id: wt.id,
            name: wt.name,
            caseId: wt.caseId,
            turnCount,
            fileCount,
            hasSchedule,
          };
        });

        const result = await runStreamingThreadAgent({
          db,
          settings,
          thread: t,
          skill,
          prompt: q,
          history,
          suggestedTools: workerPlan.suggestedTools,
          workerPlan: workerPlan.plan,
          localOnly,
          workspaceThreads,
          threadFiles: files(t),
          onStep: upsertStep,
          onReasoningDelta: (delta) => {
            reasoningText += delta;
            broadcast("turn.reasoning", { uid: r.uid, cid: t.id, delta });
          },
          onContentDelta: (delta) => {
            broadcast("turn.delta", { uid: r.uid, cid: t.id, delta });
          },
          onDraft: (draft) => {
            stagedDraft = draft;
            db.prepare("UPDATE turns SET draft=? WHERE uid=?").run(draft, r.uid);
            broadcast("turn.draft", { uid: r.uid, cid: t.id, draft });
          },
          onWriteFile: (title, body) => {
            const saved = upsertOwnedFile(t.id, title, body);
            broadcast("turn.file", { uid: r.uid, cid: t.id, file: saved });
            return saved;
          },
        });

        reasoningText = result.reasoning || reasoningText;
        return result.answer;
      },
    );

    return {
      answer,
      reasoning: clean(reasoningText),
      draft: stagedDraft ? clean(stagedDraft) : "",
      trace,
    };
  }

  let stopped = false;

  async function drain(cid: string) {
    if (stopped || active.has(cid)) return;
    active.add(cid);
    clearTimeout(idle.get(cid));
    idle.delete(cid);
    try {
      while (!stopped) {
        const r = db
          .prepare(
            "SELECT * FROM turns WHERE cid=? AND answer IS NULL ORDER BY rowid LIMIT 1",
          )
          .get(cid) as Run | undefined;
        if (!r) break;
        let answer = "";
        let reasoning = "";
        let draft = "";
        let trace: TraceStep[] = [];
        try {
          const outcome = await execute(get(cid), r);
          answer = clean(outcome.answer);
          reasoning = outcome.reasoning;
          draft = outcome.draft;
          trace = outcome.trace;
        } catch (err) {
          workers.get(cid)?.close();
          workers.delete(cid);
          const msg = err instanceof Error ? err.message : "Worker error";
          answer =
            "Run failed. Check the harness setup and tool permissions, then retry.";
          trace.push({
            id: randomUUID().slice(0, 8),
            kind: "error",
            title: "Run failed",
            detail: clean(msg),
            status: "error",
            at: Date.now(),
          });
          db.prepare("UPDATE turns SET trace=? WHERE uid=?").run(
            JSON.stringify(trace),
            r.uid,
          );
        }
        if (!stopped) {
          db.prepare(
            "UPDATE turns SET answer=?, reasoning=?, draft=? WHERE uid=?",
          ).run(answer, reasoning, draft, r.uid);
          broadcast("turn.done", {
            uid: r.uid,
            cid,
            answer,
            reasoning,
            draft,
            trace,
          });
          broadcast("state.changed", { cid, uid: r.uid });
        }
      }
    } finally {
      active.delete(cid);
      if (!stopped && workers.has(cid))
        idle.set(
          cid,
          setTimeout(() => {
            workers.get(cid)?.close();
            workers.delete(cid);
            idle.delete(cid);
          }, 15 * 60_000).unref(),
        );
    }
  }

  function change(raw: unknown) {
    const a = action.parse(raw);

    if (a.op === "task_status") {
      const ok = updateTaskStatus(db, a.taskId, a.status);
      if (!ok) throw Error("Unknown task");
      broadcast("state.changed", { taskId: a.taskId, status: a.status });
      return a.taskId;
    }

    if (a.op === "new") {
      if (a.caseId && !getSupportCase(db, a.caseId))
        throw Error("Unknown case");
      const key = createSession(db, (a.caseId || "General") + " · Default");
      db.prepare("INSERT INTO threads(id,name,caseId) VALUES(?,?,?)").run(
        key,
        inputText(a.name),
        a.caseId,
      );
      audit(key, "Thread created");
      broadcast("state.changed", { cid: key });
      return key;
    }

    const t = get(a.id);

    if (a.op === "rename") {
      db.prepare("UPDATE threads SET name=? WHERE id=?").run(
        inputText(a.name),
        t.id,
      );
      audit(t.id, "Thread renamed");
      broadcast("state.changed", { cid: t.id });
      return t.id;
    }

    if (a.op === "link") {
      if (a.caseId && !getSupportCase(db, a.caseId))
        throw Error("Unknown case");
      db.prepare("UPDATE threads SET caseId=? WHERE id=?").run(a.caseId, t.id);
      db.prepare("UPDATE sessions SET title=? WHERE id=?").run(
        (a.caseId || "General") + " · Default",
        t.id,
      );
      audit(t.id, "Linked case " + (a.caseId || "General"));
      broadcast("state.changed", { cid: t.id, caseId: a.caseId });
      return t.id;
    }

    if (a.op === "delete") {
      workers.get(t.id)?.close();
      workers.delete(t.id);
      clearTimeout(idle.get(t.id));
      idle.delete(t.id);
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare(
          "DELETE FROM thread_grants WHERE cid=? OR file IN (SELECT id FROM thread_files WHERE cid=?)",
        ).run(t.id, t.id);
        db.prepare("DELETE FROM thread_jobs WHERE cid=?").run(t.id);
        db.prepare("DELETE FROM thread_files WHERE cid=?").run(t.id);
        db.prepare("DELETE FROM turns WHERE cid=?").run(t.id);
        db.prepare("DELETE FROM threads WHERE id=?").run(t.id);
        db.exec("COMMIT");
      } catch (err) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw err;
      }
      audit(t.id, "Thread deleted");
      broadcast("state.changed", { deleted: t.id });
      return t.id;
    }

    if (a.op === "ask") {
      if (a.q.startsWith("/note ")) throw Error("Use save");
      const masked = inputText(a.q);
      if (masked !== a.q && !a.q.startsWith("/redact"))
        return queue(
          t.id,
          "[Local review]",
          "restricted",
          "Sensitive input withheld. Use masked sample data.",
        );
      return queue(t.id, masked);
    }

    if (a.op === "save") {
      const uid = randomUUID();
      db.prepare("INSERT INTO thread_files VALUES(?,?,?,?)").run(
        uid,
        t.id,
        "Handoff-" + uid.slice(0, 8) + ".md",
        inputText(a.body),
      );
      return queue(
        t.id,
        "/note " + inputText(a.body),
        "note",
        "Saved revision",
      );
    }

    if (a.op === "create_file") {
      const saved = upsertOwnedFile(t.id, a.title, a.body);
      return saved.id;
    }

    if (a.op === "delete_file") {
      const owned = db
        .prepare("SELECT title FROM thread_files WHERE id=? AND cid=?")
        .get(a.file, t.id) as { title: string } | undefined;
      if (!owned) throw Error("Only owners may delete");
      db.prepare("DELETE FROM thread_grants WHERE file=?").run(a.file);
      db.prepare("DELETE FROM thread_files WHERE id=? AND cid=?").run(a.file, t.id);
      audit(t.id, "Deleted file " + owned.title);
      broadcast("state.changed", { cid: t.id, deletedFile: a.file });
      return a.file;
    }

    if (a.op === "share" || a.op === "handoff") {
      const dest = get(a.to);
      if (dest.id === t.id) throw Error("Same thread");
      if (a.op === "share") {
        if (
          !db
            .prepare("SELECT 1 FROM thread_files WHERE id=? AND cid=?")
            .get(a.file, t.id)
        )
          throw Error("Only owners may share");
        db.prepare("INSERT OR IGNORE INTO thread_grants VALUES(?,?)").run(
          a.file,
          dest.id,
        );
        audit(t.id, "Shared " + a.file + " with " + dest.id);
        return queue(
          dest.id,
          "File from " + t.name,
          "share",
          "Read-only access granted. Open Documents & Handoff or use `/files` to read it.",
        );
      }
      audit(t.id, "Handoff to " + dest.id);
      return queue(
        dest.id,
        "From " +
          t.name +
          " · " +
          (t.caseId || "General") +
          "\n" +
          inputText(a.note),
        "handoff",
      );
    }

    if (a.op === "schedule") {
      if (!t.caseId && a.task === "check") throw Error("Choose a case");
      if (db.prepare("SELECT 1 FROM thread_jobs WHERE cid=?").get(t.id))
        throw Error("Cancel existing schedule first");
      const key = randomUUID();
      db.prepare("INSERT INTO thread_jobs VALUES(?,?,?,?,?)").run(
        key,
        t.id,
        a.cron,
        a.task,
        next(a.cron, Date.now()),
      );
    }

    if (a.op === "cancel")
      db.prepare("DELETE FROM thread_jobs WHERE id=? AND cid=?").run(
        a.job,
        t.id,
      );

    if (a.op === "mail") {
      if (a.allow && !mailReady()) throw Error("No mail configuration");
      db.prepare("UPDATE threads SET mail=? WHERE id=?").run(
        Number(a.allow),
        t.id,
      );
    }

    audit(t.id, a.op + (a.op === "mail" ? String(a.allow) : ""));
    broadcast("state.changed", { cid: t.id, op: a.op });
    return t.id;
  }

  function tick(now = Date.now()) {
    for (const j of db
      .prepare("SELECT * FROM thread_jobs WHERE due<=?")
      .all(now) as Job[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (
          db
            .prepare("UPDATE thread_jobs SET due=? WHERE id=? AND due=?")
            .run(next(j.cron, now), j.id, j.due).changes
        )
          queue(
            j.cid,
            j.task === "report" ? "/report" : "/auto Check linked evidence",
            j.task,
          );
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }
  }

  function addStreamClient(res: Response) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    sseClients.add(res);
    res.write(`event: snapshot\ndata: ${JSON.stringify(state())}\n\n`);
    const ping = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(ping);
        sseClients.delete(res);
      }
    }, 15000);
    ping.unref();
    res.on("close", () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
  }

  function start() {
    for (const row of db
      .prepare("SELECT DISTINCT cid FROM turns WHERE answer IS NULL")
      .all() as Array<{ cid: string }>)
      void drain(String(row.cid));
    const timer = setInterval(() => tick(), 15000);
    timer.unref();
    return () => {
      stopped = true;
      clearInterval(timer);
      for (const t of idle.values()) clearTimeout(t);
      for (const w of workers.values()) w.close();
      for (const res of sseClients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
    };
  }

  return { change, state, start, tick, addStreamClient };
}

export function mountThreads(app: Express, deps: HttpRouteDependencies) {
  const service = threads(deps);
  app.locals.startThreads = service.start;
  app.get("/api/threads", (_req, res) => {
    res.json(service.state());
  });
  app.get("/api/threads/stream", (_req, res) => {
    service.addStreamClient(res);
  });
  const recent: number[] = [];
  app.post("/api/threads", (req, res) => {
    if (!deps.clientTokenService.consumeToken(req.get("x-thread-token") ?? ""))
      return void res.sendStatus(403);
    const now = Date.now();
    while (recent.length && recent[0] < now - 60000) recent.shift();
    if (recent.length >= 60) return void res.sendStatus(429);
    recent.push(now);
    try {
      res.json({ id: service.change(req.body) });
    } catch {
      res.status(400).json({
        error: "Request denied. Check thread permissions, fields and schedule.",
      });
    }
  });
}
