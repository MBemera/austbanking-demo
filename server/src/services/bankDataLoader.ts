import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AppDatabase } from "../models/database.js";
import type { Account, Transaction } from "../models/types.js";
import { buildContentHash } from "../utils/security.js";
import {
  isBankDocumentLocallyEdited,
  upsertAccount,
  upsertBankDocument as saveBankDocument,
  upsertTransaction
} from "./repository.js";

const ausBank = z.literal("AusBank");

const accountSchema = z.object({
  id: z.string().min(1).max(64),
  bank: ausBank,
  product: z.string().min(1).max(80),
  displayName: z.string().min(1).max(120),
  maskedNumber: z.string().min(4).max(32),
  status: z.string().min(1).max(40)
});

const transactionSchema = z.object({
  id: z.string().min(1).max(80),
  bank: ausBank,
  accountId: z.string().min(1).max(64),
  caseId: z.string().min(1).max(64).optional(),
  postedAt: z.string().datetime({ offset: true }),
  direction: z.enum(["credit", "debit"]),
  amountCents: z.number().int().nonnegative(),
  currency: z.literal("AUD"),
  rail: z.string().min(1).max(40),
  counterparty: z.string().min(1).max(160),
  description: z.string().min(1).max(300),
  status: z.string().min(1).max(40)
});

const documentIndexSchema = z.array(
  z.object({
    id: z.string().min(1).max(80),
    bank: ausBank,
    accountId: z.string().min(1).max(64).optional(),
    caseId: z.string().min(1).max(64).optional(),
    docType: z.string().min(1).max(80),
    title: z.string().min(1).max(180),
    reference: z.string().min(1).max(80),
    issuedAt: z.string().datetime({ offset: true }),
    summary: z.string().min(1).max(600),
    sensitivity: z.enum(["public", "internal", "confidential"]),
    path: z.string().min(1).max(240)
  })
);

type AccountInput = z.infer<typeof accountSchema>;
type TransactionInput = z.infer<typeof transactionSchema>;
type DocumentIndexEntry = z.infer<typeof documentIndexSchema>[number];

export type BankDataLoadResult = {
  accountsLoaded: number;
  documentsLoaded: number;
  skipped: Array<{ file: string; reason: string }>;
  transactionsLoaded: number;
};

export function loadBankDataFromDisk(database: AppDatabase, rootDirectory = process.cwd()): BankDataLoadResult {
  const result: BankDataLoadResult = {
    accountsLoaded: 0,
    documentsLoaded: 0,
    skipped: [],
    transactionsLoaded: 0
  };

  loadAccounts(database, rootDirectory, result);
  loadTransactions(database, rootDirectory, result);
  loadDocuments(database, rootDirectory, result);
  return result;
}

function loadAccounts(database: AppDatabase, rootDirectory: string, result: BankDataLoadResult): void {
  const sourcePath = path.join(rootDirectory, "knowledge", "accounts", "ausbank-accounts.json");
  const accounts = readJsonFile(sourcePath, z.array(accountSchema), rootDirectory, result);

  if (!accounts) {
    return;
  }

  for (const account of accounts) {
    upsertAccount(database, toAccount(account, rootDirectory, sourcePath));
    result.accountsLoaded += 1;
  }
}

function loadTransactions(database: AppDatabase, rootDirectory: string, result: BankDataLoadResult): void {
  const transactionsDirectory = path.join(rootDirectory, "knowledge", "transactions");

  if (!fs.existsSync(transactionsDirectory)) {
    return;
  }

  const fileNames = fs.readdirSync(transactionsDirectory).filter((fileName) => fileName.endsWith(".json")).sort();

  for (const fileName of fileNames) {
    loadTransactionFile(database, rootDirectory, result, path.join(transactionsDirectory, fileName));
  }
}

function loadTransactionFile(
  database: AppDatabase,
  rootDirectory: string,
  result: BankDataLoadResult,
  sourcePath: string
): void {
  const transactions = readJsonFile(sourcePath, z.array(transactionSchema), rootDirectory, result);

  if (!transactions) {
    return;
  }

  for (const transaction of transactions) {
    upsertTransaction(database, toTransaction(transaction, rootDirectory, sourcePath));
    result.transactionsLoaded += 1;
  }
}

function loadDocuments(database: AppDatabase, rootDirectory: string, result: BankDataLoadResult): void {
  const indexPath = path.join(rootDirectory, "knowledge", "documents", "ausbank-document-index.json");
  const documents = readJsonFile(indexPath, documentIndexSchema, rootDirectory, result);

  if (!documents) {
    return;
  }

  for (const document of documents) {
    loadDocument(database, rootDirectory, result, document);
  }
}

function loadDocument(
  database: AppDatabase,
  rootDirectory: string,
  result: BankDataLoadResult,
  document: DocumentIndexEntry
): void {
  if (isBankDocumentLocallyEdited(database, document.id)) {
    result.skipped.push({ file: document.path, reason: "kept local operator edit" });
    return;
  }

  const resolvedPath = resolveDocumentPath(rootDirectory, document.path, result);

  if (!resolvedPath) {
    return;
  }

  const body = readTextFile(resolvedPath, rootDirectory, result);

  if (!body) {
    return;
  }

  saveBankDocument(database, {
    ...document,
    body,
    contentHash: buildContentHash(body),
    sourcePath: toRepositoryPath(rootDirectory, resolvedPath)
  });
  result.documentsLoaded += 1;
}

function readJsonFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
  rootDirectory: string,
  result: BankDataLoadResult
): T | undefined {
  if (!fs.existsSync(filePath)) {
    result.skipped.push({ file: toRepositoryPath(rootDirectory, filePath), reason: "file is missing" });
    return undefined;
  }

  try {
    return schema.parse(JSON.parse(fs.readFileSync(filePath, "utf8")));
  } catch (error) {
    result.skipped.push({ file: toRepositoryPath(rootDirectory, filePath), reason: errorToMessage(error) });
    return undefined;
  }
}

function readTextFile(filePath: string, rootDirectory: string, result: BankDataLoadResult): string | undefined {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    result.skipped.push({ file: toRepositoryPath(rootDirectory, filePath), reason: errorToMessage(error) });
    return undefined;
  }
}

function resolveDocumentPath(
  rootDirectory: string,
  relativePath: string,
  result: BankDataLoadResult
): string | undefined {
  try {
    return resolveKnowledgePath(rootDirectory, relativePath);
  } catch (error) {
    result.skipped.push({ file: relativePath, reason: errorToMessage(error) });
    return undefined;
  }
}

function resolveKnowledgePath(rootDirectory: string, relativePath: string): string {
  const normalizedPath = path.normalize(relativePath);

  if (path.isAbsolute(normalizedPath) || normalizedPath.startsWith("..")) {
    throw new Error("document path must be relative to the repository");
  }

  const resolvedPath = path.resolve(rootDirectory, normalizedPath);
  const knowledgeRoot = path.resolve(rootDirectory, "knowledge");

  if (!resolvedPath.startsWith(`${knowledgeRoot}${path.sep}`)) {
    throw new Error("document path must stay under knowledge/");
  }

  return resolvedPath;
}

function toAccount(account: AccountInput, rootDirectory: string, sourcePath: string): Account {
  return {
    ...account,
    sourcePath: toRepositoryPath(rootDirectory, sourcePath)
  };
}

function toTransaction(transaction: TransactionInput, rootDirectory: string, sourcePath: string): Transaction {
  return {
    ...transaction,
    sourcePath: toRepositoryPath(rootDirectory, sourcePath)
  };
}

function toRepositoryPath(rootDirectory: string, filePath: string): string {
  return path.relative(rootDirectory, filePath).split(path.sep).join("/");
}

function errorToMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown load error";
}
