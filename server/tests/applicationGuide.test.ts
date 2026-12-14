import { it, expect } from "vitest";
import { openDatabase } from "../src/models/database.js";
import { seedDatabase } from "../src/services/seedData.js";
import { applicationGuide } from "../src/services/applicationGuide.js";
import { localContext } from "../src/services/localChat.js";
import { buildMessages } from "../src/services/openRouterClient.js";
import { buildDiagnosticContext } from "../src/services/diagnosticContext.js";
import { caseTools } from "../src/services/caseTools.js";
import {
  getSupportCase, listKnowledgeArticles, listSkills, listWorkflowSteps
} from "../src/services/repository.js";

it("grounds both model paths in the full catalogue and only the active case's records", () => {
  const db = openDatabase(":memory:");
  try {
    seedDatabase(db);
    const supportCase = getSupportCase(db, "CASE-DUP-4550")!;
    const skills = listSkills(db);
    const articles = listKnowledgeArticles(db);
    const skill = skills.find(s => s.command === "/ask")!;
    const diagnosticContext = buildDiagnosticContext(db, supportCase, []);
    diagnosticContext.relatedCases = [];
    diagnosticContext.documents = diagnosticContext.documents.filter(d => d.caseId === supportCase.id);
    diagnosticContext.transactions = diagnosticContext.transactions.filter(t => t.caseId === supportCase.id);
    const input = {
      application: applicationGuide(db, supportCase).instructions,
      supportCase, diagnosticContext, skill, articles, priorMessages: [], workflowSteps: [],
      redactedPrompt: "What happened?", classification: "public", redactionLabels: []
    };
    expect(articles).toHaveLength(6);
    expect(skills).toHaveLength(7);
    for (const context of [localContext(input), buildMessages(input).map(m => m.content).join("\n")]) {
      for (const {command, id} of skills) {
        expect(context).toContain(command);
        for (const step of listWorkflowSteps(db, id)) expect(context).toContain(step.title);
      }
      for (const tool of Object.keys(caseTools)) expect(context).toContain(tool);
      for (const article of articles) expect(context).toContain(article.id);
      for (const page of ["Cases", "Coach", "Review", "Records", "Logs", "Analytics", "Controls", "Settings"])
        expect(context).toContain(page);
      expect(context).toContain("Card operations");
      expect(context).not.toContain("CASE-CARD-7712");
      expect(context).not.toContain("DIGITAL-GOODS-INTL");
    }
  } finally {
    db.close();
  }
});
