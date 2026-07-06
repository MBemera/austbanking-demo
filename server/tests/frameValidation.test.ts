import { describe, expect, it } from "vitest";
import { parseInboundFrame } from "../src/services/frameValidation.js";

describe("frame validation", () => {
  it("accepts a valid agent start frame", () => {
    const frame = parseInboundFrame(
      JSON.stringify({
        content: "Diagnose this masked NPP issue",
        skillId: "skill-diagnose-payment",
        type: "start"
      })
    );

    expect(frame.skillId).toBe("skill-diagnose-payment");
  });

  it("rejects oversized frames", () => {
    const oversizedContent = "a".repeat(17_000);

    expect(() =>
      parseInboundFrame(
        JSON.stringify({
          content: oversizedContent,
          skillId: "skill-diagnose-payment",
          type: "start"
        })
      )
    ).toThrow(/16 KB/);
  });
});
