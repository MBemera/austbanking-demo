import { describe, expect, it } from "vitest";

describe("web shell", () => {
  it("has a working test runner", () => {
    expect("AusBank Support Copilot").toContain("Support");
  });
});
