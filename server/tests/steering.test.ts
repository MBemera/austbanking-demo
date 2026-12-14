import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { openDatabase, type AppDatabase } from "../src/models/database.js";
import { loadSettings } from "../src/config/settings.js";
import { runAgent, type AgentFrame } from "../src/services/agentService.js";
import { seedDatabase } from "../src/services/seedData.js";
import { listRuns, filterSchema } from "../src/services/runLog.js";

let db: AppDatabase;
beforeEach(() => {
  db = openDatabase(":memory:");
  seedDatabase(db);
  vi.stubEnv("BRIDGE_AUTH_TOKEN", crypto.randomUUID());
  vi.stubEnv("ALLOW_MODEL_SIMULATION", "true");
  vi.stubEnv("OPENROUTER_API_KEY", "");
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function run(content: string, caseId = "CASE-DUP-4550", usePlan = false, sessionId?: string) {
  const frames: AgentFrame[] = [];
  for await (const f of runAgent(
    db,
    loadSettings(),
    { caseId, content, usePlan, skillId: "skill-ask", sessionId },
    usePlan ? { token: "fake", model: "demo", expires: Date.now() + 60000 } : undefined
  ))
    frames.push(f);
  return {
    frames,
    tools: frames.flatMap((f) =>
      f.type === "audit" && f.event.eventType.startsWith("agent.tool.") ? [f.event.code] : []
    ),
    end: frames.at(-1)!
  };
}
it("checks evidence, accepts a contextual follow-up and leaves sign-off to the operator", async () => {
  const first = await run("Compare these records");
  expect(first.tools).toEqual(["inspect_records", "reconcile_evidence", "assess_risk"]);
  if (first.end.type !== "done") throw Error();
  const next = await run("yes please", undefined, false, first.end.sessionId);
  expect(next.end).toMatchObject({ draft: expect.stringContaining("1 posted, 1 pending") });
  expect(listRuns(db, filterSchema.parse({ search: "stage_draft" })).counts).toEqual({ completed: 1 });
  const approval = await run("Sign off");
  expect(approval.tools).toEqual([]);
  expect(approval.end).toMatchObject({ content: expect.stringContaining("Only you") });
});
it("keeps restricted input and urgent cases off provider connections", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const masked = await run("OTP 834217", undefined, true);
  expect(masked.tools).toEqual([]);
  expect(JSON.stringify(masked.frames)).not.toContain("834217");
  const urgent = await run("Draft a customer reply", "CASE-CARD-7712", true);
  expect(urgent.tools).toContain("stage_draft");
  expect(fetch).not.toHaveBeenCalled();
});
it("runs an SDK-requested tool and passes the result to a second model turn", async () => {
  const calls: any[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    const output =
      calls.length === 1
        ? [
            {
              type: "function_call",
              name: "reconcile_evidence",
              arguments: "{}",
              id: "fc_1",
              call_id: "call_1",
              status: "completed"
            }
          ]
        : [
            {
              type: "message",
              role: "assistant",
              id: "msg_1",
              status: "completed",
              content: [{ type: "output_text", text: "Only one posted fare.", annotations: [] }]
            }
          ];
    const events = [
      { type: "response.output_item.added", output_index: 0, item: output[0] },
      { type: "response.output_item.done", output_index: 0, item: output[0] },
      {
        type: "response.completed",
        response: {
          id: "resp_" + calls.length,
          status: "completed",
          output,
          model: "demo",
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }
      }
    ];
    return new Response(events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
      headers: { "Content-Type": "text/event-stream" }
    });
  });
  const result = await run("How many fares settled?", undefined, true);
  expect(calls[0].instructions).toContain("Review & sign off");
  expect(calls[0].instructions).toContain("/investigate");
  const context = JSON.stringify(calls[0].input);
  for (const id of ["KB-SUP-001", "KB-BUS-001", "KB-PAY-001", "KB-SEC-001", "KB-DATA-001", "KB-CDR-001"])
    expect(context).toContain(id);
  expect(context).not.toContain("DIGITAL-GOODS-INTL");
  expect(calls[0].tools.map((t: any) => t.name)).toEqual([
    "inspect_records",
    "reconcile_evidence",
    "assess_risk",
    "consult_guidance"
  ]);
  expect(calls).toHaveLength(2);
  expect(calls[1].input).toContainEqual(
    expect.objectContaining({
      type: "function_call_output",
      output: expect.stringContaining("1 posted, 1 pending")
    })
  );
  expect(result.end).toMatchObject({ type: "done", content: "Only one posted fare." });
  expect(result.tools).toEqual(["inspect_records", "reconcile_evidence"]);
});
it("rejects attempts to provide arbitrary case IDs to a tool", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "fake");
  vi.stubEnv("ALLOW_MODEL_SIMULATION", "false");
  vi.stubGlobal("fetch", async () =>
    Response.json({
      choices: [
        {
          message: {
            tool_calls: [
              {
                id: "1",
                type: "function",
                function: { name: "inspect_records", arguments: '{"caseId":"CASE-CARD-7712"}' }
              }
            ]
          }
        }
      ]
    })
  );
  const result = await run("What happened?");
  expect(result.tools).toEqual([]);
  expect(result.end.type).toBe("error");
});
it("gives OpenRouter the requested guidance and excludes intermediate text", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "fake");
  const calls: any[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    const message =
      calls.length === 1
        ? {
            content: "internal",
            tool_calls: [{ id: "1", type: "function", function: { name: "consult_guidance", arguments: "{}" } }]
          }
        : { content: "Review the guidance." };
    return Response.json({ choices: [{ message }] });
  });
  const result = await run("Which guidance applies?");
  expect(result.tools).toEqual(["consult_guidance"]);
  expect(calls[1].messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringContaining("KB-") });
  expect(result.end).toMatchObject({ type: "done", content: "Review the guidance." });
});

it("answers operator questions and opens individual approved articles offline", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const [question, expected] of [
    ["Where do I find traces?", "More tools → Logs"],
    ["List skills", "/investigate"],
    ["What tools are available?", "reconcile_evidence"],
    ["Show me the playbooks", "Privacy response"],
    ["How do I edit a draft?", "Make it shorter"],
    ["KB-SUP-001", "Support Diagnostics"]
  ]) {
    const result = await run(question);
    expect(result.end).toMatchObject({ type: "done", content: expect.stringContaining(expected) });
    expect(result.tools).toEqual([]);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("screens sensitive requests before giving workflow help", async () => {
  const result = await run("List skills OTP 834217");
  expect(result.end).toMatchObject({ content: expect.stringContaining("Remove sensitive details") });
  expect(JSON.stringify(result.frames)).not.toContain("834217");
});
