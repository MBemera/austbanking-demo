import { expect, it } from "vitest";
import { directAnswer } from "../src/services/localChat.js";
import type { SupportCase } from "../src/models/types.js";

const item = {
  id: "CASE-CARD-7712", title: "Disputed purchase", severity: "high",
  safeEvidence: "A$184.22 • 2 July • disputed"
} as SupportCase;

it("answers separate questions from the active case", () => {
  expect(directAnswer("Hello", item)).toContain("Hi!");
  expect(directAnswer("How much was the purchase?", item)).toContain("A$184.22");
  expect(directAnswer("And when?", item)).toContain("2 July");
  expect(directAnswer("What should I check first?", item)).toContain("Fraud response");
});
it("leaves ambiguous and open-ended questions to the chat model", () => {
  expect(directAnswer("How much?", { ...item, safeEvidence: "A$10.00 or A$20.00" })).toBeUndefined();
  expect(directAnswer("How much was refunded?", item)).toBeUndefined();
  expect(directAnswer("And when?")).toBeUndefined();
});
