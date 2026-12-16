import { randomUUID } from "node:crypto";
import { CronExpressionParser } from "cron-parser";
import { z } from "zod";
import type { Express } from "express";
import type { HttpRouteDependencies } from "../controllers/httpRoutes.js";
import {
  listSkills,
  listSupportCases,
  getSupportCase,
  insertAuditEvent,
  createSession,
  listKnowledgeArticles,
} from "../services/repository.js";
import { buildDiagnosticContext } from "../services/diagnosticContext.js";
import { protocol } from "../services/protocol.js";
import { findings, prepareCase } from "../services/caseWork.js";
import { runAgent, type AgentFrame } from "../services/agentService.js";
import { classifySupportText, redactSensitiveText } from "../utils/security.js";
import { startWorker, mailReady, inbox } from "./runtime.js";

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
]);
type Thread = { id: string; name: string; caseId: string; mail: number };
type Run = {
  uid: string;
  cid: string;
  q: string;
  kind: string;
  answer: string | null;
  trace: string;
  created: number;
};
type Job = { id: string; cid: string; cron: string; task: string; due: number };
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
  const workers = new Map<string, Awaited<ReturnType<typeof startWorker>>>();
  const active = new Set<string>();
  const idle = new Map<string, NodeJS.Timeout>();
  const skills = listSkills(db);
  const get = (key: string) => {
    const t = db.prepare("SELECT * FROM threads WHERE id=?").get(key) as
      Thread | undefined;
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
  function state() {
    const all = db
      .prepare("SELECT * FROM threads ORDER BY rowid")
      .all() as Thread[];
    return {
      mailReady: mailReady(),
      cases: listSupportCases(db).map((t) => ({ id: t.id, title: t.title })),
      threads: all.map((t) => {
        const { item, data, rows, guide } = context(t);
        return {
          ...t,
          team: guide?.owner ?? "General",
          finding: item ? findings(item, data) : "General support",
          next:
            guide?.steps.join(" ") ??
            "Ask about the approved knowledge library.",
          rows: rows.map((r) => [
            r.counterparty,
            r.id + " · " + r.postedAt.slice(0, 10),
            r.currency + " " + (r.amountCents / 100).toFixed(2),
            r.status,
          ]),
          files: db
            .prepare(
              "SELECT * FROM thread_files WHERE cid=? OR id IN (SELECT file FROM thread_grants WHERE cid=?)",
            )
            .all(t.id, t.id),
        };
      }),
      jobs: db.prepare("SELECT * FROM thread_jobs").all() as Job[],
      events: (
        db.prepare("SELECT * FROM turns ORDER BY rowid").all() as Run[]
      ).map((r) => ({ ...r, trace: JSON.parse(r.trace) })),
    };
  }
  function queue(
    cid: string,
    q: string,
    kind = "ask",
    answer: string | null = null,
  ) {
    const uid = randomUUID();
    db.prepare("INSERT INTO turns VALUES(?,?,?,?,?,'[]',?)").run(
      uid,
      cid,
      clean(q),
      kind,
      answer,
      Date.now(),
    );
    audit(cid, kind + " · " + uid);
    if (!answer) queueMicrotask(() => void drain(cid));
    return uid;
  }
  function files(t: Thread) {
    return db
      .prepare(
        "SELECT * FROM thread_files WHERE cid=? OR id IN (SELECT file FROM thread_grants WHERE cid=?)",
      )
      .all(t.id, t.id);
  }
  async function execute(t: Thread, r: Run) {
    const trace: { title: string; detail: string; at: number }[] = [];
    const step = (title: string, detail = "") => {
      trace.push({
        title: clean(title),
        detail: clean(detail),
        at: Date.now(),
      });
      db.prepare("UPDATE turns SET trace=? WHERE uid=?").run(
        JSON.stringify(trace),
        r.uid,
      );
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
    step("Opening thread", t.name);
    if (!workers.has(t.id)) {
      const w = await startWorker(t.id);
      if (stopped) {
        w.close();
        throw Error("Shutting down");
      }
      workers.set(t.id, w);
    }
    const history = db
      .prepare(
        "SELECT q,answer FROM turns WHERE cid=? AND answer IS NOT NULL AND rowid<(SELECT rowid FROM turns WHERE uid=?) ORDER BY rowid DESC LIMIT 6",
      )
      .all(t.id, r.uid)
      .reverse()
      .flatMap((h) => [
        { role: "user", content: h.q },
        { role: "assistant", content: h.answer },
      ]);
    return workers.get(t.id)!.turn(
      {
        q,
        uid: r.uid,
        history,
        capability,
        skills: skills.map((s) => s.command),
        hasCase: !!item,
      },
      async (command) => {
        step("Using " + capability, command);
        if (capability === "inbox") {
          if (!get(t.id).mail)
            return "Mailbox access is off. Enable it in Thread tools for this thread.";
          const headers = await inbox();
          return get(t.id).mail
            ? clean(headers)
            : "Mailbox access was revoked.";
        }
        if (capability === "shared")
          return (
            files(t)
              .map((f) => f.title + "\n" + f.body)
              .join("\n\n")
              .slice(0, 16000) || "No accessible files."
          );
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
          step("Checked approved sources", found.map((d) => d.id).join(", "));
          return (
            clean(
              found
                .map(
                  (d) =>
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
        if (capability === "records")
          return (
            rows
              .filter((x) => q === "/records" || q.includes(x.id))
              .map((x) =>
                [x.id, x.counterparty, x.status, x.amountCents / 100].join(
                  " · ",
                ),
              )
              .join("\n") || "No matching rows."
          );
        if (capability === "handoff") {
          step(
            "Received operator-approved note",
            "No source permissions inherited",
          );
          return (
            "Handoff received.\n" +
            q +
            "\n\n" +
            (item
              ? "Checked against this thread’s case\n" +
                findings(item, data) +
                "\n" +
                guide!.steps.join(" ")
              : "Review the note before acting.")
          );
        }
        if (capability === "write") {
          const title = "Brief-" + r.uid.slice(0, 8) + ".md";
          const last = db
            .prepare(
              "SELECT answer FROM turns WHERE cid=? AND kind='ask' AND answer IS NOT NULL AND rowid<(SELECT rowid FROM turns WHERE uid=?) ORDER BY rowid DESC LIMIT 1",
            )
            .get(t.id, r.uid);
          const incoming = db
            .prepare(
              "SELECT q FROM turns WHERE cid=? AND kind='handoff' AND rowid<(SELECT rowid FROM turns WHERE uid=?) ORDER BY rowid DESC LIMIT 1",
            )
            .get(t.id, r.uid);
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
              "\n\n" +
              docs.map((d) => d.title).join("\n") +
              (incoming ? "\n\nReceived note (unverified)\n" + incoming.q : ""),
          );
          db.prepare("INSERT OR IGNORE INTO thread_files VALUES(?,?,?,?)").run(
            r.uid,
            t.id,
            title,
            body,
          );
          step("Created private document", title);
          return title + "\n\n" + body;
        }
        if (item && command !== "/redact")
          step("Checked case evidence", findings(item, data));
        const skill = skills.find((s) => s.command === command)!;
        const report = (frame: AgentFrame) => {
          if (frame.type === "audit")
            step(frame.event.eventType, frame.event.summary);
        };
        let result = "";
        // Automated checks and masked input cannot opt into an external provider.
        const local =
          r.kind === "check" ||
          q.includes("[REDACTED") ||
          q.includes("[Restricted");
        const config = local
          ? {
              ...settings,
              openRouterApiKey: "",
              localChat: false,
              allowModelSimulation: true,
            }
          : settings;
        for await (const frame of runAgent(
          db,
          config,
          {
            sessionId: t.id,
            caseId: t.caseId || undefined,
            content: q,
            skillId: skill.id,
          },
          undefined,
          report,
        )) {
          report(frame);
          if (frame.type === "done")
            result = frame.content + (frame.draft ? "\n\n" + frame.draft : "");
          if (frame.type === "error") throw Error(frame.message);
        }
        if (!result) throw Error("No answer");
        return result;
      },
    );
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
        let answer;
        try {
          answer = clean(await execute(get(cid), r));
        } catch {
          workers.get(cid)?.close();
          workers.delete(cid);
          answer =
            "Run failed. Check the harness setup and tool permissions, then retry.";
        }
        if (!stopped)
          db.prepare("UPDATE turns SET answer=? WHERE uid=?").run(
            answer,
            r.uid,
          );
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
      return key;
    }
    const t = get(a.id);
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
          "Read-only access granted. Use /files to read it.",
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
  function start() {
    for (const row of db
      .prepare("SELECT DISTINCT cid FROM turns WHERE answer IS NULL")
      .all())
      void drain(String(row.cid));
    const timer = setInterval(() => tick(), 15000);
    timer.unref();
    return () => {
      stopped = true;
      clearInterval(timer);
      for (const timer of idle.values()) clearTimeout(timer);
      for (const w of workers.values()) w.close();
    };
  }
  return { change, state, start, tick };
}

export function mountThreads(app: Express, deps: HttpRouteDependencies) {
  const service = threads(deps);
  app.locals.startThreads = service.start;
  app.get("/api/threads", (_req, res) => {
    res.json(service.state());
  });
  const recent: number[] = [];
  app.post("/api/threads", (req, res) => {
    if (!deps.clientTokenService.consumeToken(req.get("x-thread-token") ?? ""))
      return void res.sendStatus(403);
    const now = Date.now();
    while (recent.length && recent[0] < now - 60000) recent.shift();
    if (recent.length >= 30) return void res.sendStatus(429);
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
