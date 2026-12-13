import { describe, it, expect } from "vitest";
import { initial, isCoachCommand, mark, restore, shouldWelcome, steps } from "../src/lib/jobCoach";
describe("job coach", () => {
  it("welcomes fresh browsers without interrupting run links or sign-in", () => {
    expect(shouldWelcome(restore(null), "", "")).toBe(true);
    expect(shouldWelcome(initial, "#run=abc", "")).toBe(false);
    expect(shouldWelcome(initial, "", "?plan=ready")).toBe(false);
  });
  it("ignores invalid progress and never retains free text", () => {
    expect(restore("{")).toEqual(initial);
    expect(restore(JSON.stringify({ ...initial, step: "unknown" }))).toEqual(initial);
    expect(restore(JSON.stringify({ ...initial, revisit: ["Verify", "secret"], prompt: "private" }))).toEqual({
      ...initial,
      revisit: ["Verify"]
    });
  });
  it("keeps the learner on a missed step and remembers only unique topics", () => {
    const p = mark(initial, true);
    const retry = mark(mark(p, false), false);
    expect(retry.step).toBe("Prioritise");
    expect(retry.revisit).toEqual(["Prioritise"]);
    const paused = restore(JSON.stringify({ ...retry, paused: true }));
    expect(shouldWelcome(paused, "", "")).toBe(false);
    expect(mark(paused, true).step).toBe("Analyse");
  });
  it("stops automatic prompts after completion", () => {
    const done = steps.slice(1).reduce((p) => mark(p, true), initial);
    expect(done.step).toBe("Finished");
    expect(shouldWelcome(done, "", "")).toBe(false);
  });
  it("keeps coach commands local without capturing unrelated prompts", () => {
    expect(isCoachCommand(" /COACH ")).toBe(true);
    expect(isCoachCommand("/guide")).toBe(true);
    expect(isCoachCommand("/coachwork")).toBe(false);
    expect(isCoachCommand("/risk review")).toBe(false);
  });
});
