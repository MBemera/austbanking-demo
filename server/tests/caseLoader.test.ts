import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/models/database.js";
import { loadCasesFromDisk } from "../src/services/caseLoader.js";
import { getSupportCase, listSupportCases } from "../src/services/repository.js";

let rootDirectory: string;
let databasePath: string;

beforeEach(() => {
  rootDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "case-loader-"));
  databasePath = path.join(rootDirectory, "test.sqlite");
  fs.mkdirSync(path.join(rootDirectory, "knowledge", "cases"), { recursive: true });
});

afterEach(() => {
  fs.rmSync(rootDirectory, { force: true, recursive: true });
});

function writeCaseFile(fileName: string, content: unknown): void {
  fs.writeFileSync(
    path.join(rootDirectory, "knowledge", "cases", fileName),
    typeof content === "string" ? content : JSON.stringify(content)
  );
}

describe("loadCasesFromDisk", () => {
  it("loads valid case files into the database", () => {
    writeCaseFile("valid.json", {
      id: "CASE-TEST-1",
      title: "Test payment case",
      channel: "internet banking",
      productArea: "payments",
      severity: "medium",
      status: "triage",
      summary: "A safe synthetic payment support case.",
      safeEvidence: "Rail: NPP. Masked evidence only.",
      accountId: "ACC-EVE-4821"
    });

    const database = openDatabase(databasePath);
    const result = loadCasesFromDisk(database, rootDirectory);

    expect(result.loaded).toHaveLength(1);
    expect(getSupportCase(database, "CASE-TEST-1")?.title).toBe("Test payment case");
    expect(getSupportCase(database, "CASE-TEST-1")?.accountId).toBe("ACC-EVE-4821");
    expect(getSupportCase(database, "CASE-TEST-1")?.sourcePath).toBe("knowledge/cases/valid.json");
    database.close();
  });

  it("redacts sensitive values before storing case fields", () => {
    writeCaseFile("sensitive.json", {
      id: "CASE-TEST-2",
      title: "Note with email customer@example.test",
      channel: "secure message",
      productArea: "kyc",
      severity: "medium",
      status: "triage",
      summary: "Customer card 4111 1111 1111 1111 appeared in a draft note.",
      safeEvidence: "BSB 062-000 must not survive ingestion."
    });

    const database = openDatabase(databasePath);
    loadCasesFromDisk(database, rootDirectory);
    const storedCase = getSupportCase(database, "CASE-TEST-2");

    expect(storedCase?.title).toContain("[REDACTED_EMAIL]");
    expect(storedCase?.summary).toContain("[REDACTED_CARD_NUMBER]");
    expect(storedCase?.summary).not.toContain("4111 1111 1111 1111");
    expect(storedCase?.safeEvidence).toContain("[REDACTED_BSB]");
    database.close();
  });

  it("skips invalid files without aborting the load", () => {
    writeCaseFile("broken.json", "{ not valid json");
    writeCaseFile("wrong-shape.json", { id: "CASE-TEST-3" });
    writeCaseFile("good.json", {
      id: "CASE-TEST-4",
      title: "Valid case",
      channel: "app",
      productArea: "payments",
      severity: "low",
      status: "waiting",
      summary: "Loads fine.",
      safeEvidence: "Masked."
    });

    const database = openDatabase(databasePath);
    const result = loadCasesFromDisk(database, rootDirectory);

    expect(result.loaded).toHaveLength(1);
    expect(result.skipped).toHaveLength(2);
    expect(listSupportCases(database)).toHaveLength(1);
    database.close();
  });

  it("returns an empty result when the cases directory is absent", () => {
    fs.rmSync(path.join(rootDirectory, "knowledge", "cases"), { recursive: true });
    const database = openDatabase(databasePath);
    const result = loadCasesFromDisk(database, rootDirectory);

    expect(result.loaded).toHaveLength(0);
    expect(result.skipped).toHaveLength(0);
    database.close();
  });
});
