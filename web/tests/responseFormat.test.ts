import { describe, expect, it } from "vitest";
import { formatAgentResponse } from "../src/lib/responseFormat";

describe("formatAgentResponse", () => {
  it("removes markdown clutter from streamed agent text", () => {
    const blocks = formatAgentResponse(`## Result
| Issue | Next step |
| --- | --- |
| PayID mismatch | Verify masked payee details |
* Do not ask for OTPs
2. Escalate scam signals`);

    expect(blocks).toEqual([
      { id: "heading-0", type: "heading", text: "Result" },
      { id: "paragraph-1", type: "paragraph", text: "Issue - Next step" },
      { id: "paragraph-2", type: "paragraph", text: "PayID mismatch - Verify masked payee details" },
      { id: "list-3", type: "list", items: ["Do not ask for OTPs", "Escalate scam signals"] }
    ]);
  });

  it("removes emoji from agent output", () => {
    const blocks = formatAgentResponse("Safe answer: ✅ keep the case read-only.");

    expect(blocks).toEqual([
      { id: "paragraph-0", type: "paragraph", text: "Safe answer: keep the case read-only." }
    ]);
  });
});
