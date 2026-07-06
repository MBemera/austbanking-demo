import { describe, expect, it } from "vitest";
import { resolveCommand } from "../src/lib/commands";
import type { Skill, SupportCase } from "../src/lib/types";

const skills: Skill[] = [
  { id: "skill-ask", command: "/ask", name: "Ask", description: "", riskLevel: "low" },
  { id: "skill-auto", command: "/auto", name: "Auto", description: "", riskLevel: "medium" },
  { id: "skill-diagnose", command: "/diagnose", name: "Diagnose", description: "", riskLevel: "medium" }
];

const askSkill = skills[0];

const supportCase: SupportCase = {
  id: "CASE-1",
  title: "Test case",
  channel: "app",
  productArea: "payments",
  severity: "medium",
  status: "triage",
  summary: "summary",
  safeEvidence: "masked",
  sourcePath: "knowledge/cases/CASE-1.json"
};

describe("resolveCommand", () => {
  it("uses the selected skill for plain text", () => {
    const result = resolveCommand("payment failed", skills, askSkill, supportCase);

    expect(result).toMatchObject({ ok: true, skill: askSkill, content: "payment failed" });
  });

  it("routes a typed command to its skill with the body as content", () => {
    const result = resolveCommand("/diagnose the payment failed", skills, askSkill, supportCase);

    expect(result).toMatchObject({
      ok: true,
      skill: { command: "/diagnose" },
      content: "the payment failed",
      display: "/diagnose the payment failed"
    });
  });

  it("supplies a default instruction when a command has no body but a case is selected", () => {
    const result = resolveCommand("/auto", skills, askSkill, supportCase);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.skill.command).toBe("/auto");
      expect(result.content.length).toBeGreaterThan(0);
    }
  });

  it("rejects a bodiless command when no case is selected", () => {
    const result = resolveCommand("/auto", skills, askSkill, undefined);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.note).toContain("/auto");
    }
  });

  it("matches commands case-insensitively", () => {
    const result = resolveCommand("/DIAGNOSE check this", skills, askSkill, supportCase);

    expect(result).toMatchObject({ ok: true, skill: { command: "/diagnose" } });
  });

  it("returns a helpful note for an unknown command", () => {
    const result = resolveCommand("/sherlock investigate", skills, askSkill, supportCase);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.note).toContain("Unknown command");
      expect(result.note).toContain("/ask");
    }
  });
});
