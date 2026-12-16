import { expect, it, vi } from "vitest";
import { threads } from "../src/threads/service.js";
import { openDatabase } from "../src/models/database.js";
import { seedDatabase } from "../src/services/seedData.js";
import { ClientTokenService } from "../src/services/clientTokenService.js";
import type { AppSettings } from "../src/config/settings.js";

const setup = () => {
  const database = openDatabase(":memory:");
  seedDatabase(database);
  const service = threads({
    database,
    clientTokenService: new ClientTokenService(),
    settings: {
      allowModelSimulation: true,
      openRouterApiKey: "",
    } as AppSettings,
  });
  const create = (name: string) =>
    service.change({ op: "new", caseId: "CASE-DUP-4550", name });
  const id = create("First"),
    to = create("Second");
  return { ...service, database, id, to, create };
};
it("separates files even on the same case and blocks onward grants and unsupported actions", () => {
  const { database, change, state, id, to, create } = setup();
  const third = create("Third");
  change({ op: "save", id, body: "Review sample only" });
  const file = state().threads[0].files[0].id;
  expect(state().threads[1].files).toHaveLength(0);
  change({ op: "share", id, to, file });
  expect(state().threads[1].files).toHaveLength(1);
  expect(() => change({ op: "share", id: to, to: third, file })).toThrow();
  expect(() =>
    change({ op: "ask", id, q: "hello", command: "unsupported" }),
  ).toThrow();
  expect(() => change({ op: "handoff", id, to: id, note: "test" })).toThrow();
  expect(() => change({ op: "approve", id })).toThrow();
  expect(state().threads[2].files).toHaveLength(0);
  database.close();
});
it("does not persist restricted input or enable mail implicitly", () => {
  const { database, change, state, id } = setup();
  change({ op: "ask", id, q: "OTP 123456" });
  expect(JSON.stringify(state())).not.toContain("123456");
  expect(state().threads[0].mail).toBe(0);
  database.close();
});
it("validates cron, fires once per due time and scopes cancellation to its owner", async () => {
  const { database, change, state, id, to, tick, start } = setup();
  const stop = start();
  expect(() =>
    change({ op: "schedule", id, task: "shell", cron: "* * * * *" }),
  ).toThrow();
  expect(() =>
    change({ op: "schedule", id, task: "report", cron: "bad" }),
  ).toThrow();
  change({ op: "schedule", id, task: "report", cron: "0 9 * * 1-5" });
  const job = state().jobs[0];
  change({ op: "cancel", id: to, job: job.id });
  tick(job.due - 1);
  expect(state().events).toHaveLength(0);
  tick(job.due);
  tick(job.due);
  expect(state().events).toHaveLength(1);
  expect(state().events[0].cid).toBe(id);
  change({ op: "cancel", id, job: job.id });
  expect(state().jobs).toHaveLength(0);
  stop();
  database.close();
});
it.runIf(process.env.AUSBANK_INTEGRATION === "1")(
  "executes two real workers, handoff and scheduled report",
  async () => {
    const { database, change, state, id, to, tick, start } = setup();
    const stop = start();
    try {
      change({ op: "ask", id, q: "/docs" });
      change({ op: "handoff", id, to, note: "Check the settlement reference" });
      change({ op: "schedule", id, task: "report", cron: "0 9 * * 1-5" });
      tick(state().jobs[0].due);
      await vi.waitFor(
        () => expect(state().events.every((e) => e.answer)).toBe(true),
        { timeout: 30000 },
      );
      expect(state().events[0].answer).toContain("KB-");
      expect(state().events[1].answer).toContain("Handoff received");
      expect(state().threads[0].files).toHaveLength(1);
      expect(state().threads[1].files).toHaveLength(0);
    } finally {
      stop();
      database.close();
    }
  },
  35000,
);
