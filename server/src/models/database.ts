import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export type AppDatabase = DatabaseSync;

export function openDatabase(databasePath: string): AppDatabase {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });

  const database = new DatabaseSync(databasePath);
  migrateDatabase(database);
  return database;
}

export function migrateDatabase(database: AppDatabase): void {
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS signed_notes (
      event_id TEXT PRIMARY KEY REFERENCES audit_events(id),
      note TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      command TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      system_prompt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflow_steps (
      id TEXT PRIMARY KEY,
      skill_id TEXT NOT NULL REFERENCES skills(id),
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      instruction TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_articles (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      domain TEXT NOT NULL,
      summary TEXT NOT NULL,
      body TEXT NOT NULL,
      source_list TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      source_path TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_cases (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      channel TEXT NOT NULL,
      product_area TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      safe_evidence TEXT NOT NULL,
      account_id TEXT,
      source_path TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      bank TEXT NOT NULL,
      product TEXT NOT NULL,
      display_name TEXT NOT NULL,
      masked_number TEXT NOT NULL,
      status TEXT NOT NULL,
      source_path TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      bank TEXT NOT NULL,
      account_id TEXT NOT NULL,
      case_id TEXT,
      posted_at TEXT NOT NULL,
      direction TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      rail TEXT NOT NULL,
      counterparty TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      source_path TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_documents (
      id TEXT PRIMARY KEY,
      bank TEXT NOT NULL,
      account_id TEXT,
      case_id TEXT,
      doc_type TEXT NOT NULL,
      title TEXT NOT NULL,
      reference TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      summary TEXT NOT NULL,
      body TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      source_path TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS transactions_account_idx ON transactions(account_id);
    CREATE INDEX IF NOT EXISTS transactions_case_idx ON transactions(case_id);
    CREATE INDEX IF NOT EXISTS bank_documents_account_idx ON bank_documents(account_id);
    CREATE INDEX IF NOT EXISTS bank_documents_case_idx ON bank_documents(case_id);

    CREATE TABLE IF NOT EXISTS document_revisions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      previous_summary TEXT NOT NULL,
      previous_body TEXT NOT NULL,
      edit_reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS document_revisions_document_idx ON document_revisions(document_id);

    CREATE TRIGGER IF NOT EXISTS document_revisions_no_update
    BEFORE UPDATE ON document_revisions
    BEGIN
      SELECT RAISE(ABORT, 'document_revisions are append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS document_revisions_no_delete
    BEFORE DELETE ON document_revisions
    BEGIN
      SELECT RAISE(ABORT, 'document_revisions are append-only');
    END;

    CREATE TABLE IF NOT EXISTS support_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      owner TEXT NOT NULL,
      due_at TEXT NOT NULL,
      status TEXT NOT NULL,
      control_family TEXT NOT NULL,
      notes TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      article_ids TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS audit_events_no_update
    BEFORE UPDATE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events are append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
    BEFORE DELETE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'audit_events are append-only');
    END;
  `);

  for (const column of ["run_id", "case_ref", "command", "route", "code"])
    addColumnIfMissing(database, "audit_events", column, "TEXT");
  addColumnIfMissing(database, "audit_events", "elapsed_ms", "INTEGER");
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS audit_run_step ON audit_events(run_id,event_type) WHERE run_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS audit_event_type ON audit_events(event_type);
    CREATE INDEX IF NOT EXISTS audit_session ON audit_events(session_id);
  `);
  addColumnIfMissing(database, "support_cases", "account_id", "TEXT");
  addColumnIfMissing(database, "support_cases", "source_path", "TEXT NOT NULL DEFAULT 'seed:legacy'");
  addColumnIfMissing(database, "knowledge_articles", "source_path", "TEXT NOT NULL DEFAULT 'seed:legacy'");
  addColumnIfMissing(database, "accounts", "source_path", "TEXT NOT NULL DEFAULT 'seed:legacy'");
  addColumnIfMissing(database, "transactions", "source_path", "TEXT NOT NULL DEFAULT 'seed:legacy'");
  addColumnIfMissing(database, "bank_documents", "locally_edited", "INTEGER NOT NULL DEFAULT 0");
}

function addColumnIfMissing(database: AppDatabase, table: string, column: string, definition: string): void {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  const exists = columns.some((entry) => entry.name === column);

  if (!exists) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
