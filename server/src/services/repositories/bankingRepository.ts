import crypto from "node:crypto";
import type { AppDatabase } from "../../models/database.js";
import type { Account, BankDocument, DocumentRevision, SupportCase, Transaction } from "../../models/types.js";
import { getSupportCase } from "./caseRepository.js";

export type BankingQuery = {
  accountId?: string;
  caseId?: string;
  limit?: number;
  query?: string;
};

export type BankingData = {
  accounts: Account[];
  documents: BankDocument[];
  transactions: Transaction[];
};

type QueryValue = number | string;

// Synthetic banking records: accounts, transactions, documents and their edit revisions.
export function upsertAccount(database: AppDatabase, account: Account): void {
  database
    .prepare(
      `INSERT OR REPLACE INTO accounts
        (id, bank, product, display_name, masked_number, status, source_path)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      account.id,
      account.bank,
      account.product,
      account.displayName,
      account.maskedNumber,
      account.status,
      account.sourcePath
    );
}

export function upsertTransaction(database: AppDatabase, transaction: Transaction): void {
  database
    .prepare(
      `INSERT OR REPLACE INTO transactions
        (id, bank, account_id, case_id, posted_at, direction, amount_cents, currency,
          rail, counterparty, description, status, source_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      transaction.id,
      transaction.bank,
      transaction.accountId,
      transaction.caseId ?? null,
      transaction.postedAt,
      transaction.direction,
      transaction.amountCents,
      transaction.currency,
      transaction.rail,
      transaction.counterparty,
      transaction.description,
      transaction.status,
      transaction.sourcePath
    );
}

export function upsertBankDocument(database: AppDatabase, document: BankDocument): void {
  database
    .prepare(
      `INSERT OR REPLACE INTO bank_documents
        (id, bank, account_id, case_id, doc_type, title, reference, issued_at,
          summary, body, sensitivity, content_hash, source_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      document.id,
      document.bank,
      document.accountId ?? null,
      document.caseId ?? null,
      document.docType,
      document.title,
      document.reference,
      document.issuedAt,
      document.summary,
      document.body,
      document.sensitivity,
      document.contentHash,
      document.sourcePath
    );
}

export function listAccounts(database: AppDatabase): Account[] {
  return database
    .prepare(
      `SELECT id, bank, product, display_name AS displayName, masked_number AS maskedNumber,
        status, source_path AS sourcePath
       FROM accounts ORDER BY product, id`
    )
    .all() as Account[];
}

export function getAccount(database: AppDatabase, accountId: string | undefined): Account | undefined {
  if (!accountId) {
    return undefined;
  }

  return database
    .prepare(
      `SELECT id, bank, product, display_name AS displayName, masked_number AS maskedNumber,
        status, source_path AS sourcePath
       FROM accounts WHERE id = ?`
    )
    .get(accountId) as Account | undefined;
}

export function listTransactions(database: AppDatabase, query: BankingQuery = {}): Transaction[] {
  const limit = clampQueryLimit(query.limit);
  const { conditions, values } = buildBankingConditions(query, [
    "id",
    "bank",
    "rail",
    "counterparty",
    "description",
    "status",
    "source_path"
  ]);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  return database
    .prepare(
      `SELECT id, bank, account_id AS accountId, case_id AS caseId, posted_at AS postedAt,
        direction, amount_cents AS amountCents, currency, rail, counterparty, description,
        status, source_path AS sourcePath
       FROM transactions
       ${whereClause}
       ORDER BY posted_at DESC, id
       LIMIT ?`
    )
    .all(...values, limit) as Transaction[];
}

export function listBankDocuments(database: AppDatabase, query: BankingQuery = {}): BankDocument[] {
  const limit = clampQueryLimit(query.limit);
  const { conditions, values } = buildBankingConditions(query, [
    "id",
    "bank",
    "doc_type",
    "title",
    "reference",
    "summary",
    "body",
    "sensitivity",
    "source_path"
  ]);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  return database
    .prepare(
      `SELECT id, bank, account_id AS accountId, case_id AS caseId, doc_type AS docType,
        title, reference, issued_at AS issuedAt, summary, body, sensitivity,
        content_hash AS contentHash, source_path AS sourcePath
       FROM bank_documents
       ${whereClause}
       ORDER BY issued_at DESC, id
       LIMIT ?`
    )
    .all(...values, limit) as BankDocument[];
}

export function getBankDocument(database: AppDatabase, documentId: string): BankDocument | undefined {
  return database
    .prepare(
      `SELECT id, bank, account_id AS accountId, case_id AS caseId, doc_type AS docType,
        title, reference, issued_at AS issuedAt, summary, body, sensitivity,
        content_hash AS contentHash, source_path AS sourcePath,
        locally_edited AS locallyEdited
       FROM bank_documents WHERE id = ?`
    )
    .get(documentId) as BankDocument | undefined;
}

export function isBankDocumentLocallyEdited(database: AppDatabase, documentId: string): boolean {
  const row = database
    .prepare("SELECT locally_edited AS locallyEdited FROM bank_documents WHERE id = ?")
    .get(documentId) as { locallyEdited: number } | undefined;

  return row?.locallyEdited === 1;
}

export function updateBankDocumentContent(
  database: AppDatabase,
  documentId: string,
  summary: string,
  body: string,
  contentHash: string
): boolean {
  const result = database
    .prepare("UPDATE bank_documents SET summary = ?, body = ?, content_hash = ?, locally_edited = 1 WHERE id = ?")
    .run(summary, body, contentHash, documentId);

  return result.changes > 0;
}

export function insertDocumentRevision(
  database: AppDatabase,
  documentId: string,
  previousSummary: string,
  previousBody: string,
  editReason: string
): DocumentRevision {
  const revision: DocumentRevision = {
    id: crypto.randomUUID(),
    documentId,
    previousSummary,
    previousBody,
    editReason,
    createdAt: new Date().toISOString()
  };

  database
    .prepare(
      `INSERT INTO document_revisions (id, document_id, previous_summary, previous_body, edit_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(revision.id, revision.documentId, revision.previousSummary, revision.previousBody, revision.editReason, revision.createdAt);

  return revision;
}

export function countDocumentRevisions(database: AppDatabase, documentId: string): number {
  const row = database
    .prepare("SELECT COUNT(*) AS revisionCount FROM document_revisions WHERE document_id = ?")
    .get(documentId) as { revisionCount: number };

  return row.revisionCount;
}

export function queryBankingData(database: AppDatabase, query: BankingQuery = {}): BankingData {
  return {
    accounts: listMatchingAccounts(database, query),
    documents: listBankDocuments(database, query),
    transactions: listTransactions(database, query)
  };
}

export function listCaseBankDocuments(database: AppDatabase, supportCase: SupportCase | undefined): BankDocument[] {
  if (!supportCase) {
    return listBankDocuments(database, { limit: 4 });
  }

  return listBankDocuments(database, {
    accountId: supportCase.accountId,
    caseId: supportCase.id,
    limit: 6
  });
}

export function listCaseTransactions(database: AppDatabase, supportCase: SupportCase | undefined): Transaction[] {
  if (!supportCase) {
    return listTransactions(database, { limit: 6 });
  }

  return listTransactions(database, {
    accountId: supportCase.accountId,
    caseId: supportCase.id,
    limit: 8
  });
}

function listMatchingAccounts(database: AppDatabase, query: BankingQuery): Account[] {
  if (query.accountId) {
    const account = getAccount(database, query.accountId);
    return account ? [account] : [];
  }

  if (query.caseId) {
    const linkedCase = getSupportCase(database, query.caseId);
    const account = getAccount(database, linkedCase?.accountId);
    return account ? [account] : [];
  }

  const searchQuery = query.query?.trim().toLowerCase();

  if (!searchQuery) {
    return listAccounts(database);
  }

  return database
    .prepare(
      `SELECT id, bank, product, display_name AS displayName, masked_number AS maskedNumber,
        status, source_path AS sourcePath
       FROM accounts
       WHERE lower(id || ' ' || bank || ' ' || product || ' ' || display_name || ' ' || masked_number || ' ' || status || ' ' || source_path) LIKE ?
       ORDER BY product, id
       LIMIT ?`
    )
    .all(`%${searchQuery}%`, clampQueryLimit(query.limit)) as Account[];
}

function buildBankingConditions(
  query: BankingQuery,
  searchableColumns: string[]
): { conditions: string[]; values: QueryValue[] } {
  const conditions: string[] = [];
  const values: QueryValue[] = [];

  if (query.accountId) {
    conditions.push("account_id = ?");
    values.push(query.accountId);
  }

  if (query.caseId) {
    conditions.push("(case_id = ? OR account_id = (SELECT account_id FROM support_cases WHERE id = ?))");
    values.push(query.caseId, query.caseId);
  }

  const searchQuery = query.query?.trim().toLowerCase();

  if (searchQuery) {
    conditions.push(`lower(${searchableColumns.join(" || ' ' || ")}) LIKE ?`);
    values.push(`%${searchQuery}%`);
  }

  return { conditions, values };
}

function clampQueryLimit(limit: number | undefined): number {
  if (!limit) {
    return 25;
  }

  return Math.min(Math.max(limit, 1), 100);
}
