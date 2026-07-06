import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/models/database.js";
import { insertAuditEvent, upsertAccount, upsertTransaction } from "../src/services/repository.js";

describe("database", () => {
  it("keeps audit events append-only", () => {
    const databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
    const database = openDatabase(databasePath);
    const event = insertAuditEvent(database, "session-test", "test.created", "created", ["KB-SEC-001"]);

    expect(() => {
      database.prepare("UPDATE audit_events SET summary = ? WHERE id = ?").run("changed", event.id);
    }).toThrow(/append-only/);

    database.close();
    fs.rmSync(databasePath, { force: true });
  });

  it("stores source paths for filesystem-backed banking rows", () => {
    const databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
    const database = openDatabase(databasePath);

    upsertAccount(database, {
      id: "ACC-TEST-1",
      bank: "AusBank",
      product: "Everyday",
      displayName: "AusBank Everyday",
      maskedNumber: "****1111",
      sourcePath: "knowledge/accounts/test.json",
      status: "active"
    });
    upsertTransaction(database, {
      accountId: "ACC-TEST-1",
      amountCents: 1000,
      bank: "AusBank",
      currency: "AUD",
      description: "Synthetic test transaction",
      direction: "credit",
      id: "TXN-TEST-1",
      postedAt: "2026-07-01T10:00:00+10:00",
      rail: "internal",
      sourcePath: "knowledge/transactions/test.json",
      status: "posted",
      counterparty: "AusBank"
    });

    const account = database.prepare("SELECT source_path AS sourcePath FROM accounts WHERE id = ?").get("ACC-TEST-1") as {
      sourcePath: string;
    };
    const transaction = database
      .prepare("SELECT source_path AS sourcePath FROM transactions WHERE id = ?")
      .get("TXN-TEST-1") as { sourcePath: string };

    expect(account.sourcePath).toBe("knowledge/accounts/test.json");
    expect(transaction.sourcePath).toBe("knowledge/transactions/test.json");

    database.close();
    fs.rmSync(databasePath, { force: true });
  });
});
