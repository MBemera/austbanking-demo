import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { openDatabase, type AppDatabase } from "../src/models/database.js";
import { insertAuditEvent } from "../src/services/repository.js";
import { listRuns, readRun, filterSchema } from "../src/services/runLog.js";
import { seedDatabase } from "../src/services/seedData.js";
import { runAgent } from "../src/services/agentService.js";
import { loadSettings } from "../src/config/settings.js";

let db: AppDatabase;
beforeEach(() => {
  db = openDatabase(":memory:");
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
function addRun(code = "ok") {
  const runId = crypto.randomUUID();
  const meta = {
    runId,
    caseRef: "CASE-OSKO-5501",
    command: "/auto",
    route: "OpenRouter",
    elapsedMs: 1,
    code: "internal"
  };
  insertAuditEvent(db, "shared", "agent.started", "started", ["KB-PAY-001"], meta);
  if (code !== "running")
    insertAuditEvent(db, "shared", code === "timeout" ? "agent.failed" : "agent.completed", "end", [], {
      ...meta,
      elapsedMs: 20,
      code
    });
  return runId;
}
it("pages by start row across concurrent inserts and keeps turns separate", () => {
  insertAuditEvent(db, "shared", "agent.started", "legacy", []);
  const first = addRun();
  for (let i = 0; i < 25; i++) addRun();
  const top = listRuns(db, filterSchema.parse({}));
  expect(top.counts.completed).toBe(26);
  expect(top.runs).toHaveLength(25);
  addRun();
  const next = listRuns(db, filterSchema.parse({ before: top.next }));
  expect(next.runs).toMatchObject([{ runId: first }]);
  expect(readRun(db, first)).toHaveLength(2);
  expect(listRuns(db, filterSchema.parse({ search: "kb-pay" })).counts.completed).toBe(27);
  expect(listRuns(db, filterSchema.parse({ search: "%" })).runs).toEqual([]);
});
it("distinguishes in-flight requests, stale traces, failures and fallbacks", () => {
  vi.useFakeTimers();
  addRun("running");
  vi.advanceTimersByTime(3601_000);
  addRun("running");
  addRun("timeout");
  addRun("offline_fallback");
  addRun();
  const result = listRuns(db, filterSchema.parse({ state: "attention" }));
  expect(result.counts).toEqual({ completed: 1, failed: 1, fallback: 1, interrupted: 1, running: 1 });
  expect(result.runs).toHaveLength(3);
  expect(listRuns(db, filterSchema.parse({ hours: "1" })).runs).toHaveLength(4);
  expect(filterSchema.safeParse({ hours: "forever" }).success).toBe(false);
});
it("discards partial provider text and records the offline fallback", async () => {
  seedDatabase(db);
  vi.stubEnv("ALLOW_MODEL_SIMULATION", "true");
  vi.stubEnv("BRIDGE_AUTH_TOKEN", crypto.randomUUID());
  vi.stubEnv("OPENROUTER_API_KEY", "fake-key");
  vi.stubGlobal("fetch", async () => new Response('data: {"choices":[{"delta":{"content":"PARTIAL"}}]}\n\n'));
  const frames = [];
  for await (const frame of runAgent(db, loadSettings(), {
    caseId: "CASE-OSKO-5501",
    skillId: "skill-auto-diagnose",
    content: "Review"
  }))
    frames.push(frame);
  expect(frames.at(-1)).toMatchObject({ type: "done", content: expect.stringContaining("local simulation") });
  expect(JSON.stringify(frames)).not.toContain("PARTIAL");
  expect(listRuns(db, filterSchema.parse({})).counts).toEqual({ fallback: 1 });
});
