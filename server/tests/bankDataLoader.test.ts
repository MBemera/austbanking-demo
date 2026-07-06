import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/models/database.js";
import { loadBankDataFromDisk } from "../src/services/bankDataLoader.js";
import { listAccounts, listBankDocuments, listTransactions } from "../src/services/repository.js";

let databasePath: string;
let rootDirectory: string;

beforeEach(() => {
  rootDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "bank-data-loader-"));
  databasePath = path.join(rootDirectory, "test.sqlite");
});

afterEach(() => {
  fs.rmSync(rootDirectory, { force: true, recursive: true });
});

describe("loadBankDataFromDisk", () => {
  it("loads AusBank account, transaction and document files into SQLite", () => {
    const database = openDatabase(databasePath);
    const result = loadBankDataFromDisk(database, process.cwd());

    expect(result).toMatchObject({
      accountsLoaded: 4,
      documentsLoaded: 6,
      transactionsLoaded: 15
    });
    expect(result.skipped).toHaveLength(0);
    expect(listAccounts(database)[0].sourcePath).toBe("knowledge/accounts/ausbank-accounts.json");
    expect(listTransactions(database, { query: "Osko" })).toHaveLength(2);
    expect(listBankDocuments(database, { query: "CASE-OSKO-5501" })[0].sourcePath).toContain("documents/");

    database.close();
  });

  it("rejects banking files that are not from AusBank", () => {
    writeJson("knowledge/accounts/ausbank-accounts.json", [
      {
        id: "ACC-OTHER-1",
        bank: "OtherBank",
        product: "Everyday",
        displayName: "OtherBank Everyday",
        maskedNumber: "****1111",
        status: "active"
      }
    ]);

    const database = openDatabase(databasePath);
    const result = loadBankDataFromDisk(database, rootDirectory);

    expect(result.accountsLoaded).toBe(0);
    expect(result.skipped.some((entry) => entry.reason.includes("Invalid literal value"))).toBe(true);
    expect(listAccounts(database)).toHaveLength(0);

    database.close();
  });
});

function writeJson(relativePath: string, value: unknown): void {
  const filePath = path.join(rootDirectory, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value));
}
