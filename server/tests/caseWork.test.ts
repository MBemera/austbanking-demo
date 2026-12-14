import { expect, it } from "vitest";
import { openDatabase } from "../src/models/database.js";
import { buildDiagnosticContext } from "../src/services/diagnosticContext.js";
import { caseAction, prepareCase } from "../src/services/caseWork.js";
import { getSupportCase } from "../src/services/repository.js";
import { seedDatabase } from "../src/services/seedData.js";

it("recognises delegation and distinguishes questions from instructions", () => {
  expect(caseAction("Can you do those tasks for me?")).toBe("prepare");
  expect(caseAction("Please handle this case")).toBe("prepare");
  expect(caseAction("Check the evidence and draft a customer reply")).toBe("reply");
  expect(caseAction("Check the evidence")).toBe("check");
  expect(caseAction("What can you do?")).toBe("help");
  expect(caseAction("yes please", true)).toBe("prepare");
  expect(caseAction("yes please")).toBeUndefined();
  expect(caseAction("Don't draft a reply")).toBeUndefined();
  expect(caseAction("Can you sign off?")).toBe("approval");
});

it("compares linked evidence, flags discrepancies and leaves decisions to the user", () => {
  const db = openDatabase(":memory:");
  try {
    seedDatabase(db);
    const item = getSupportCase(db, "CASE-CARD-7712")!;
    const context = buildDiagnosticContext(db, item, []);
    expect(prepareCase(item, context, "check").draft).toBeUndefined();
    const result = prepareCase(item, context, "reply");
    expect(result.draft).toContain("Proposed customer reply");
    expect(result.draft).toContain("Reference and amount match");
    expect(result.draft).not.toContain("Spotify");
    context.documents.find(d => d.caseId === item.id)!.body = "Amount: AUD 1.00";
    expect(prepareCase(item, context, "prepare").draft).toContain("could not be matched");
    expect(prepareCase({ ...item, status: "escalated" }, context, "prepare").draft).toBeUndefined();
    expect(getSupportCase(db, item.id)?.status).toBe(item.status);
    const duplicate = getSupportCase(db, "CASE-DUP-4550")!;
    expect(prepareCase(duplicate, buildDiagnosticContext(db, duplicate, []), "prepare").draft).toContain("1 posted, 1 pending");
  } finally {
    db.close();
  }
});
