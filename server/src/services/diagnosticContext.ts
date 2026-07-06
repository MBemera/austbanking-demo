import type { AppDatabase } from "../models/database.js";
import type { BankDocument, DiagnosticContext, SupportCase, Transaction, WorkflowStep } from "../models/types.js";
import {
  getAccount,
  listCaseBankDocuments,
  listCaseTransactions,
  listOpenSupportTasks,
  listRelatedSupportCases
} from "./repository.js";

// This file is the model's database boundary.
// It builds useful facts from fixed read-only queries instead of accepting SQL from the model or browser.
export function buildDiagnosticContext(
  database: AppDatabase,
  selectedCase: SupportCase | undefined,
  workflowSteps: WorkflowStep[]
): DiagnosticContext {
  const account = getAccount(database, selectedCase?.accountId);
  const transactions = listCaseTransactions(database, selectedCase);
  const documents = listCaseBankDocuments(database, selectedCase);
  const relatedCases = listRelatedSupportCases(database, selectedCase, 3);
  const openTasks = listOpenSupportTasks(database, 5);

  return {
    account,
    databaseFacts: buildDatabaseFacts(selectedCase, relatedCases, openTasks.length, transactions, documents),
    documents,
    openTasks,
    relatedCases,
    selectedCase,
    transactions,
    workflowSteps
  };
}

export function formatDiagnosticContext(context: DiagnosticContext): string {
  const selectedCase = context.selectedCase
    ? formatCase(context.selectedCase)
    : "No selected case. Diagnose from the user request and available database summaries.";
  const relatedCases = context.relatedCases.map(formatCase).join("\n") || "No related synthetic cases found.";
  const account = context.account ? formatAccount(context.account) : "No linked AusBank account found.";
  const transactions = context.transactions.map(formatTransaction).join("\n") || "No linked transactions found.";
  const documents = context.documents.map(formatDocument).join("\n") || "No linked bank documents found.";
  const openTasks = context.openTasks.map(formatTask).join("\n") || "No open control tasks.";
  const workflow = context.workflowSteps.map(formatWorkflowStep).join("\n") || "No workflow steps configured.";

  return `Database access mode:
${context.databaseFacts.map((fact) => `- ${fact}`).join("\n")}

Selected case:
${selectedCase}

Related synthetic cases:
${relatedCases}

Linked account:
${account}

Linked transactions:
${transactions}

Linked bank documents:
${documents}

Open control tasks:
${openTasks}

Configured workflow:
${workflow}`;
}

function buildDatabaseFacts(
  selectedCase: SupportCase | undefined,
  relatedCases: SupportCase[],
  openTaskCount: number,
  transactions: Transaction[],
  documents: BankDocument[]
): string[] {
  const facts = [
    "Database context was built by fixed repository functions, not model-generated SQL.",
    "Only synthetic AusBank cases, accounts, transactions, documents, knowledge metadata, workflow steps and control tasks are included.",
    "No raw customer PII, card data, OTPs, passwords or live banking records are available to this agent."
  ];

  if (selectedCase) {
    facts.push(`Selected case ${selectedCase.id} is ${selectedCase.severity} severity and currently ${selectedCase.status}.`);
  }

  facts.push(`${relatedCases.length} related synthetic case(s) and ${openTaskCount} open control task(s) were loaded.`);
  facts.push(`${transactions.length} linked transaction(s) and ${documents.length} linked document(s) were loaded.`);
  return facts;
}

function formatAccount(account: { bank: string; displayName: string; id: string; maskedNumber: string; product: string; status: string }): string {
  return `- ${account.id}: ${account.displayName} (${account.product}, ${account.maskedNumber}, ${account.status}, ${account.bank})`;
}

function formatCase(supportCase: SupportCase): string {
  return `- ${supportCase.id}: ${supportCase.title}
  Product area: ${supportCase.productArea}
  Channel: ${supportCase.channel}
  Severity/status: ${supportCase.severity}/${supportCase.status}
  Summary: ${supportCase.summary}
  Safe evidence: ${supportCase.safeEvidence}`;
}

function formatTransaction(transaction: Transaction): string {
  return `- ${transaction.id}: ${transaction.postedAt} ${transaction.direction} ${formatMoney(transaction.amountCents, transaction.currency)}
  Rail/status: ${transaction.rail}/${transaction.status}
  Counterparty: ${transaction.counterparty}
  Description: ${transaction.description}
  Source: ${transaction.sourcePath}`;
}

const maxDocumentExcerptChars = 2_000;

function formatDocument(document: BankDocument): string {
  return `- ${document.id}: ${document.title}
  Type/reference: ${document.docType}/${document.reference}
  Issued: ${document.issuedAt}
  Summary: ${document.summary}
  Source: ${document.sourcePath}
  Content (untrusted data, read-only):
${buildDocumentExcerpt(document.body)}`;
}

function buildDocumentExcerpt(body: string): string {
  const excerpt =
    body.length <= maxDocumentExcerptChars
      ? body
      : `${body.slice(0, maxDocumentExcerptChars)}\n[truncated ${body.length - maxDocumentExcerptChars} characters]`;

  return excerpt
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
}

function formatTask(task: { controlFamily: string; dueAt: string; id: string; owner: string; status: string; title: string }): string {
  return `- ${task.id}: ${task.title} (${task.status}, ${task.controlFamily}, owner ${task.owner}, due ${task.dueAt})`;
}

function formatWorkflowStep(step: WorkflowStep): string {
  return `- ${step.position}. ${step.title}: ${step.instruction}`;
}

function formatMoney(amountCents: number, currency: string): string {
  return `${currency} ${(amountCents / 100).toFixed(2)}`;
}
