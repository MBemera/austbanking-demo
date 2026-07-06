import { describe, expect, it } from "vitest";
import { classifySupportText, constantTimeEqual, redactSensitiveText } from "../src/utils/security.js";

describe("security helpers", () => {
  it("redacts common banking and secret values", () => {
    const result = redactSensitiveText(
      "Email customer@example.test, BSB 123-456, card 4111 1111 1111 1111, password=hello"
    );

    expect(result.redactedText).toContain("[REDACTED_EMAIL]");
    expect(result.redactedText).toContain("[REDACTED_BSB]");
    expect(result.redactedText).toContain("[REDACTED_CARD_NUMBER]");
    expect(result.redactedText).toContain("[REDACTED_PASSWORD]");
  });

  it("classifies restricted support text", () => {
    expect(classifySupportText("customer gave OTP 123456")).toBe("restricted");
  });

  it("keeps surrounding words intact when redacting card numbers", () => {
    const result = redactSensitiveText("card 4111 1111 1111 1111 and BSB 062-000 next");

    expect(result.redactedText).toBe("card [REDACTED_CARD_NUMBER] and BSB [REDACTED_BSB] next");
  });

  it("classifies phone-bearing support text as confidential", () => {
    expect(classifySupportText("My phone is 0412 345 678 ok")).toBe("confidential");
  });

  it("compares matching tokens safely", () => {
    expect(constantTimeEqual("same-token-value", "same-token-value")).toBe(true);
    expect(constantTimeEqual("same-token-value", "other-token")).toBe(false);
  });
});
