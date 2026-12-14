import { z } from "zod";
import type { AppDatabase } from "../models/database.js";

export const filterSchema = z.object({
  search: z.string().trim().max(100).default(""),
  state: z.enum(["all", "attention", "failed", "completed", "running", "fallback", "interrupted"]).default("all"),
  hours: z.enum(["0", "1", "24", "168"]).default("0"),
  before: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  caseRef: z.string().max(80).optional()
});

// Join by run rather than conversation. Multiple turns can share a session.
export function listRuns(db: AppDatabase, filters: z.infer<typeof filterSchema>) {
  const from = filters.hours === "0" ? "" : new Date(Date.now() - Number(filters.hours) * 3600000).toISOString();
  const conditions = ["s.event_type='agent.started'", "s.run_id IS NOT NULL", "s.created_at>=?"];
  const params: (string | number)[] = [new Date(Date.now() - 180000).toISOString(), from];
  if (filters.caseRef) {
    conditions.push("s.case_ref=?");
    params.push(filters.caseRef);
  }
  if (filters.search) {
    conditions.push(
      "(instr(lower(s.run_id||' '||s.case_ref||' '||s.command||' '||s.route||' '||s.article_ids||' '||s.code||' '||coalesce(t.code,'')),lower(?))>0 OR EXISTS (SELECT 1 FROM audit_events a WHERE a.run_id=s.run_id AND a.event_type LIKE 'agent.tool.%' AND instr(lower(a.code||' '||a.summary),lower(?))>0))"
    );
    params.push(filters.search,filters.search);
  }
  const base = `WITH runs AS (
 SELECT s.rowid AS pos, s.run_id AS runId,s.case_ref AS caseRef,s.command,s.route,s.created_at AS startedAt,
 s.code AS classification, t.elapsed_ms AS elapsedMs,t.code,
 CASE WHEN t.event_type='agent.failed' THEN 'failed'
 WHEN t.code='offline_fallback' THEN 'fallback'
 WHEN t.event_type='agent.completed' THEN 'completed'
 WHEN s.created_at<? THEN 'interrupted' ELSE 'running' END AS state
 FROM audit_events s LEFT JOIN audit_events t ON t.run_id=s.run_id AND t.event_type IN ('agent.completed','agent.failed')
 WHERE ${conditions.join(" AND ")})`;
  const summary = db.prepare(base + " SELECT state,count(*) AS n FROM runs GROUP BY state").all(...params) as {
    state: string;
    n: number;
  }[];
  const match = ["1=1"];
  if (filters.state === "attention") match.push("state IN ('failed','fallback','interrupted')");
  else if (filters.state !== "all") {
    match.push("state=?");
    params.push(filters.state);
  }
  if (filters.before) {
    match.push("pos<?");
    params.push(filters.before);
  }
  const rows = db
    .prepare(base + " SELECT * FROM runs WHERE " + match.join(" AND ") + " ORDER BY pos DESC LIMIT 26")
    .all(...params) as { pos: number }[];
  return {
    counts: Object.fromEntries(summary.map((s) => [s.state, s.n])),
    runs: rows.slice(0, 25),
    next: rows.length > 25 ? rows[24].pos : null
  };
}

// Deliberately exclude chat text, session identifiers and raw provider responses.
export function readRun(db: AppDatabase, id: string) {
  return db
    .prepare(
      `SELECT id,run_id AS runId,case_ref AS caseRef,command,route,elapsed_ms AS elapsedMs,
 code,event_type AS eventType,summary,article_ids AS articleIds,created_at AS createdAt
 FROM audit_events WHERE run_id=? ORDER BY rowid DESC`
    )
    .all(id);
}
