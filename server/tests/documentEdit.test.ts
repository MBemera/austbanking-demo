import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../src/models/database.js";
import { loadBankDataFromDisk } from "../src/services/bankDataLoader.js";
import { editBankDocument } from "../src/services/documentEditService.js";
import { getBankDocument, listRecentAuditEvents, updateTaskStatus, listSupportTasks } from "../src/services/repository.js";
import { seedDatabase } from "../src/services/seedData.js";

const documentId = "DOC-AUS-OSKO-5501-TRACE";

let database: AppDatabase;
let databasePath: string;

beforeEach(() => {
  databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
  database = openDatabase(databasePath);
  seedDatabase(database);
});

afterEach(() => {
  database.close();
  fs.rmSync(databasePath, { force: true });
});

describe("editBankDocument", () => {
  it("saves an edit with revision history and an audit event", () => {
    const original = getBankDocument(database, documentId);
    const result = editBankDocument(database, {
      documentId,
      body: "Updated trace summary after operator review.",
      reason: "Corrected trace outcome wording"
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.document.body).toBe("Updated trace summary after operator review.");
    expect(result.document.locallyEdited).toBe(1);
    expect(result.document.contentHash).not.toBe(original?.contentHash);
    expect(result.revisionCount).toBe(1);

    const revision = database
      .prepare("SELECT previous_body AS previousBody, edit_reason AS editReason FROM document_revisions WHERE document_id = ?")
      .get(documentId) as { previousBody: string; editReason: string };
    expect(revision.previousBody).toBe(original?.body);
    expect(revision.editReason).toBe("Corrected trace outcome wording");

    const auditEvents = listRecentAuditEvents(database, 5);
    expect(auditEvents.some((event) => event.eventType === "document.edited" && event.summary.includes(documentId))).toBe(true);
  });

  it("redacts sensitive values before storing the edit", () => {
    const result = editBankDocument(database, {
      documentId,
      body: "Customer quoted card 4111 1111 1111 1111 and email bob@example.test in the call.",
      reason: "Added call notes"
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.document.body).not.toContain("4111 1111 1111 1111");
    expect(result.document.body).toContain("[REDACTED_CARD_NUMBER]");
    expect(result.document.body).toContain("[REDACTED_EMAIL]");
    expect(result.redactions).toContain("card_number");
    expect(result.redactions).toContain("email");
  });

  it("returns 404 for an unknown document", () => {
    const result = editBankDocument(database, {
      documentId: "DOC-DOES-NOT-EXIST",
      body: "text",
      reason: "testing"
    });

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.status).toBe(404);
  });

  it("keeps operator edits when bank data is reloaded from disk", () => {
    editBankDocument(database, {
      documentId,
      body: "Operator-corrected content that must survive reseeding.",
      reason: "Fix wrong rail reference"
    });

    const reload = loadBankDataFromDisk(database);

    expect(reload.skipped.some((entry) => entry.reason === "kept local operator edit")).toBe(true);
    expect(getBankDocument(database, documentId)?.body).toBe("Operator-corrected content that must survive reseeding.");
  });
});

describe("seedDatabase restart behaviour", () => {
  it("keeps operator task status across reseeding", () => {
    updateTaskStatus(database, "TASK-SEC-001", "done");

    seedDatabase(database);

    const task = listSupportTasks(database).find((entry) => entry.id === "TASK-SEC-001");
    expect(task?.status).toBe("done");
  });
});
