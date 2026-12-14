import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/models/database.js";
import { loadCasesFromDisk } from "../src/services/caseLoader.js";
import { buildDiagnosticContext, formatDiagnosticContext } from "../src/services/diagnosticContext.js";
import { getSupportCase, listWorkflowSteps } from "../src/services/repository.js";
import { seedDatabase } from "../src/services/seedData.js";

describe("diagnostic context", () => {
  it("loads read-only database facts for a selected case", () => {
    const databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
    const database = openDatabase(databasePath);
    seedDatabase(database);

    const supportCase = getSupportCase(database, "CASE-SCAM-3450");
    const workflowSteps = listWorkflowSteps(database, "skill-auto-diagnose");
    const context = buildDiagnosticContext(database, supportCase, workflowSteps);
    const formattedContext = formatDiagnosticContext(context);

    expect(context.selectedCase?.id).toBe("CASE-SCAM-3450");
    expect(context.databaseFacts[0]).toContain("fixed repository functions");
    expect(formattedContext).toContain("Related synthetic cases");

    database.close();
    fs.rmSync(databasePath, { force: true });
  });

  it("links selected case context to AusBank account, transactions and documents", () => {
    const databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
    const database = openDatabase(databasePath);
    seedDatabase(database);
    loadCasesFromDisk(database);

    const supportCase = getSupportCase(database, "CASE-OSKO-5501");
    const workflowSteps = listWorkflowSteps(database, "skill-auto-diagnose");
    const context = buildDiagnosticContext(database, supportCase, workflowSteps);
    const formattedContext = formatDiagnosticContext(context);

    expect(context.account?.id).toBe("ACC-EVE-4821");
    expect(context.transactions.some((transaction) => transaction.id === "TXN-EVE-20260704-007")).toBe(true);
    expect(context.documents.some((document) => document.id === "DOC-AUS-OSKO-5501-TRACE")).toBe(true);
    expect(formattedContext).toContain("Linked bank documents");
    expect(formattedContext).toContain("Content (untrusted data, read-only):");
    expect(formattedContext).toContain("AusBank NPP Osko Trace Summary");

    database.close();
    fs.rmSync(databasePath, { force: true });
  });
});
