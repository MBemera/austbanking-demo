import crypto from "node:crypto";
import type { AppDatabase } from "../../models/database.js";
import type { AuditEvent, ChatMessage } from "../../models/types.js";

// Live conversation state: chat sessions, messages and the append-only audit trail.
export function createSession(database: AppDatabase, title: string): string {
  const sessionId = crypto.randomUUID();
  database
    .prepare("INSERT INTO sessions (id, title, created_at) VALUES (?, ?, ?)")
    .run(sessionId, title, new Date().toISOString());
  return sessionId;
}

export function ensureSession(database: AppDatabase, sessionId: string | undefined, title: string): string {
  if (!sessionId) {
    return createSession(database, title);
  }

  const existingSession = database.prepare("SELECT id FROM sessions WHERE id = ?").get(sessionId);

  if (existingSession) {
    return sessionId;
  }

  database
    .prepare("INSERT INTO sessions (id, title, created_at) VALUES (?, ?, ?)")
    .run(sessionId, title, new Date().toISOString());
  return sessionId;
}

export function insertMessage(
  database: AppDatabase,
  sessionId: string,
  role: ChatMessage["role"],
  content: string
): void {
  database
    .prepare("INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), sessionId, role, content, new Date().toISOString());
}

export function listSessionMessages(database: AppDatabase, sessionId: string, limit: number): ChatMessage[] {
  const recentMessages = database
    .prepare(
      `SELECT id, session_id AS sessionId, role, content, created_at AS createdAt
       FROM messages WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
    )
    .all(sessionId, limit) as ChatMessage[];

  return recentMessages.reverse();
}

export function insertAuditEvent(
  database: AppDatabase,
  sessionId: string,
  eventType: string,
  summary: string,
  articleIds: string[],
  trace?: Required<Pick<AuditEvent, "runId" | "caseRef" | "command" | "route" | "elapsedMs" | "code">>
): AuditEvent {
  const event: AuditEvent = {
    id: crypto.randomUUID(),
    ...trace,
    sessionId,
    eventType,
    summary,
    articleIds: articleIds.join(","),
    createdAt: new Date().toISOString()
  };

  database
    .prepare(
      "INSERT INTO audit_events (id, session_id, event_type, summary, article_ids, created_at,run_id,case_ref,command,route,elapsed_ms,code) VALUES (?, ?, ?, ?, ?, ?,?,?,?,?,?,?)"
    )
    .run(
      event.id,
      event.sessionId,
      event.eventType,
      event.summary,
      event.articleIds,
      event.createdAt,
      event.runId ?? null,
      event.caseRef ?? null,
      event.command ?? null,
      event.route ?? null,
      event.elapsedMs ?? null,
      event.code ?? null
    );

  return event;
}

export function listRecentAuditEvents(database: AppDatabase, limit: number): AuditEvent[] {
  return database
    .prepare(
      `SELECT id, session_id AS sessionId, event_type AS eventType, summary,
        article_ids AS articleIds, created_at AS createdAt,run_id AS runId,case_ref AS caseRef,command,route,elapsed_ms AS elapsedMs,code
       FROM audit_events ORDER BY created_at DESC, rowid DESC LIMIT ?`
    )
    .all(limit) as AuditEvent[];
}
