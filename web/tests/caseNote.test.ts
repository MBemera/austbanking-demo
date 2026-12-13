import { expect, it } from "vitest";
import { card } from "../src/lib/jobCoach";
import { prepareNote, reviseNote } from "../src/lib/caseNote";

it("keeps urgent routing and evidence visible when condensed", () => {
  const note = prepareNote(card);
  expect(note).toContain(card.summary);
  const short = reviseNote(note, "Make it shorter", card);
  expect(short).toContain(card.safeEvidence);
  expect(short).toContain("Urgent review by " + card.protocol!.owner);
});
it("amends the operator's version and declines unknown edits", () => {
  expect(reviseNote("My draft", "add Follow up", card)).toBe("My draft\n\nFollow up");
  expect(reviseNote("My draft", "replace My with New", card)).toBe("New draft");
  expect(reviseNote("My draft", "approve it", card)).toBeUndefined();
});
