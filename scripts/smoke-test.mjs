// End-to-end smoke test: boots the real server against a throwaway database,
// exercises the HTTP API and the WebSocket agent, and verifies the diagnostic
// log file is written. Run with: npm run smoke
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = 8799;
const base = `http://127.0.0.1:${port}`;
const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "cleanroom-smoke-"));
const databasePath = path.join(workDirectory, "smoke.sqlite");
const logFilePath = path.join(workDirectory, "server.log");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${name}`);
    return;
  }

  failed += 1;
  console.log(`FAIL  ${name} ${detail}`);
}

function startServer() {
  return spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      ALLOW_MODEL_SIMULATION: "true",
      OPENROUTER_API_KEY: "",
      BRIDGE_AUTH_TOKEN: "smoke-test-bridge-token-0123456789",
      DATABASE_PATH: databasePath,
      LOG_FILE: logFilePath,
      HTTP_PORT: String(port)
    },
    stdio: "ignore"
  });
}

async function waitForHealth(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`);

      if (response.ok) {
        return true;
      }
    } catch {
      // server not up yet
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  return false;
}

async function readJson(url) {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
}

function runAgentOverWebSocket(token, startFrame) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
    const frames = [];
    const timer = setTimeout(() => {
      socket.close();
      resolve(frames);
    }, startFrame.skillId === "skill-ask" ? 60000 : 15000);

    socket.on("open", () => {
      socket.send(JSON.stringify(startFrame));
    });
    socket.on("message", (data) => {
      const frame = JSON.parse(data.toString());
      frames.push(frame);

      if (frame.type === "done" || frame.type === "error") {
        clearTimeout(timer);
        socket.close();
        resolve(frames);
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function main() {
  const server = startServer();

  try {
    const healthy = await waitForHealth();
    check("server becomes healthy", healthy);

    if (!healthy) {
      throw new Error("Server did not start");
    }

    const health = await readJson(`${base}/api/health`);
    check("health reports ok", health.body.ok === true);

    const bootstrap = await readJson(`${base}/api/bootstrap`);
    check("bootstrap returns 7 skills", bootstrap.body.skills?.length === 7);
    check("bootstrap returns cases", Array.isArray(bootstrap.body.cases) && bootstrap.body.cases.length >= 3);

    const banking = await readJson(`${base}/api/banking?caseId=CASE-OSKO-5501&query=Osko`);
    check(
      "banking filter finds Osko transaction",
      banking.body.transactions.some((t) => t.id === "TXN-EVE-20260704-007")
    );

    const traversal = await fetch(`${base}/api/source-file?path=../secrets/settings.env`);
    check("path traversal is blocked", traversal.status === 400);

    const task = await fetch(`${base}/api/tasks/TASK-UI-004/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "doing" })
    });
    check("task status update works", task.status === 200);

    const edit = await fetch(`${base}/api/banking/documents/DOC-AUS-OSKO-5501-TRACE`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Smoke test note with card 4111 1111 1111 1111.", reason: "smoke test edit" })
    });
    const editBody = await edit.json();
    check(
      "document edit redacts sensitive data",
      edit.status === 200 && editBody.document.body.includes("[REDACTED_CARD_NUMBER]")
    );
    check("document edit records a revision", editBody.revisionCount === 1);

    const tokenResponse = await readJson(`${base}/api/client-token`);
    const frames = await runAgentOverWebSocket(tokenResponse.body.token, {
      type: "start",
      skillId: "skill-auto-diagnose",
      content: "/auto",
      caseId: "CASE-OSKO-5501"
    });
    const frameTypes = frames.map((frame) => frame.type);
    check(
      "agent run streams meta/evidence/audit/delta/done",
      ["meta", "evidence", "audit", "delta", "done"].every((type) => frameTypes.includes(type))
    );

    const generalToken = await readJson(`${base}/api/client-token`);
    const generalFrames = await runAgentOverWebSocket(generalToken.body.token, {
      type: "start",
      skillId: "skill-ask",
      content: "Tell me about the AusBank business earnings and profit."
    });
    const generalAnswer = generalFrames.find((frame) => frame.type === "done")?.content ?? "";
    check(
      "general business Q&A works with no case selected",
      generalFrames.some((frame) => frame.type === "done")
    );
    check(
      "general answer stays on AusBank business topic",
      /AusBank/.test(generalAnswer) && /business/i.test(generalAnswer)
    );

    async function review(id, decision, checks, note = "Checked the masked case evidence.") {
      return (
        await fetch(base + "/api/cases/" + id + "/review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision, checks, note })
        })
      ).status;
    }
    const both = [true, true];
    check("empty note rejected", (await review("CASE-DUP-4550", "resolved", both, " ")) === 400);
    check("sensitive note rejected", (await review("CASE-DUP-4550", "resolved", both, "PIN 1234")) === 400);
    check("incomplete review rejected", (await review("CASE-DUP-4550", "resolved", [true, false])) === 409);
    check("urgent closure blocked", (await review("CASE-CARD-7712", "resolved", both)) === 409);
    check("urgent escalation recorded", (await review("CASE-CARD-7712", "escalated", both)) === 200);
    check("resolution recorded", (await review("CASE-DUP-4550", "resolved", both)) === 200);
    check(
      "resolution survives reload",
      (await readJson(base + "/api/cases/CASE-DUP-4550")).body.status === "resolved"
    );
    check("approved note survives reload", (await readJson(base + "/api/cases/CASE-DUP-4550")).body.approval?.note === "Checked the masked case evidence.");
    check("duplicate blocked", (await review("CASE-DUP-4550", "resolved", both)) === 409);
    check("can reopen", (await review("CASE-DUP-4550", "reopened", [])) === 200);
    const proofs = [fs.readFileSync("verification/Workflow.lean", "utf8")];
    // Exhaust the HTTP decision matrix and have Lean check the observed results.
    for (const urgent of [false, true]) {
      const id = urgent ? "CASE-CARD-7712" : "CASE-DUP-4550";
      let closed = urgent;
      for (const before of [false, true])
        for (const checked of [false, true])
          for (const decision of ["resolved", "escalated", "reopened"]) {
            if (closed !== before) {
              const setup = await review(id, before ? "escalated" : "reopened", both);
              if (setup !== 200) throw Error("Could not set review state");
              closed = before;
            }
            const result = await review(id, decision, checked ? both : [false, true]);
            if (![200, 409].includes(result)) throw Error("Unexpected review status");
            const kind = { resolved: "resolve", escalated: "escalate", reopened: "reopen" }[decision];
            proofs.push(
              "example : mayRecord " +
                urgent +
                " " +
                before +
                " " +
                checked +
                " ." +
                kind +
                " = " +
                (result === 200) +
                " := by decide"
            );
            if (result === 200) closed = decision !== "reopened";
          }
    }
    const reviewCount = proofs.length - 1;
    async function observe(skill, caseId, content, guard, usePlan = false) {
      const auth = await readJson(base + "/api/client-token");
      const frames = await runAgentOverWebSocket(auth.body.token, {
        type: "start",
        skillId: skill.id,
        caseId,
        content,
        usePlan
      });
      const events = frames.map((f) => {
        if (f.type !== "audit") return f.type;
        if (f.event.eventType === "agent.routed")
          return /^(ChatGPT|OpenRouter)/.test(f.event.summary) ? "external" : "localRoute";
        if (f.event.eventType.startsWith("agent.tool.")) return "tool";
        return f.event.eventType.slice(6);
      });
      const failed = usePlan && !guard;
      check(
        skill.command + " " + caseId,
        events.at(-1) === (failed ? "error" : "done") &&
          (!guard || events.includes("localRoute")) &&
          !JSON.stringify(frames).includes("834217")
      );
      if (
        !events.every((e) =>
          [
            "meta",
            "evidence",
            "started",
            "external",
            "localRoute",
            "tool",
            "delta",
            "completed",
            "done",
            "failed",
            "error"
          ].includes(e)
        )
      )
        throw Error("Unexpected event");
      proofs.push("example : accepts " + guard + " [" + events.join(",") + "] = true := by decide");
    }
    for (const skill of bootstrap.body.skills) {
      const guard = ["/handoff", "/redact"].includes(skill.command);
      await observe(
        skill,
        "CASE-OSKO-5501",
        skill.command === "/redact" ? "OTP 834217" : "Review the payment",
        guard
      );
    }
    const auto = bootstrap.body.skills.find((s) => s.command === "/auto");
    await observe(auto, "CASE-DUP-4550", "Handle this case", false);
    await observe(auto, "CASE-CARD-7712", "Handle this case", true, true);
    await observe(auto, "CASE-CARD-7712", "Review the dispute", true, true);
    await observe(auto, "CASE-OSKO-5501", "Suspected scam", true, true);
    await observe(auto, "CASE-OSKO-5501", "OTP 834217", true, true);
    await observe(auto, "CASE-OSKO-5501", "Review the payment", false, true);
    const attention = await readJson(base + "/api/runs?state=attention&search=osko");
    const failure = attention.body.runs[0];
    check(
      "expired session appears in filtered attention queue",
      failure?.code === "session_expired" && attention.body.runs.length === 1
    );
    const trace = await readJson(base + "/api/runs/" + failure.runId);
    check(
      "trace groups ordered events for one run",
      trace.body.map((e) => e.eventType).join(",") === "agent.failed,agent.routed,agent.started" &&
        trace.body.every((e, i, rows) => e.runId === failure.runId && (!i || e.elapsedMs <= rows[i - 1].elapsedMs))
    );
    check(
      "trace omits prompts and session IDs",
      !JSON.stringify(trace.body).includes("Review the payment") && trace.body.every((e) => !("sessionId" in e))
    );
    check("invalid log filters rejected", (await fetch(base + "/api/runs?hours=invalid")).status === 400);
    const saved = await readJson(base + "/api/bootstrap");
    check(
      "audit events survive reload",
      saved.body.auditEvents.some((e) => e.eventType === "agent.failed")
    );
    if (process.argv.includes("--lean")) {
      const file = path.join(workDirectory, "Observed.lean");
      fs.writeFileSync(file, proofs.join("\n"));
      execFileSync("lean", [file], { stdio: "inherit" });
      check(
        "Lean verified " + (proofs.length - 1 - reviewCount) + " traces and " + reviewCount + " review decisions",
        true
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
    const logLines = fs.existsSync(logFilePath)
      ? fs
          .readFileSync(logFilePath, "utf8")
          .split("\n")
          .filter((line) => line.trim().length > 0)
      : [];
    const logEntries = logLines.map((line) => JSON.parse(line));
    check(
      "same event IDs in server log and trace",
      trace.body.every((e) => logEntries.some((row) => row.eventId === e.id && row.runId === failure.runId))
    );
    check("sensitive input excluded from diagnostics", !logLines.some((line) => line.includes("834217")));
    check("diagnostic log file is written", logEntries.length > 0);
    check(
      "diagnostic log records http requests",
      logEntries.some((entry) => entry.message === "http.request")
    );
    check(
      "diagnostic log records websocket agent run",
      logEntries.some((entry) => entry.message === "ws.agentRun")
    );
  } finally {
    server.kill("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.rmSync(workDirectory, { force: true, recursive: true });
  }

  console.log(`\nSMOKE TEST: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error("Smoke test crashed:", error);
  process.exit(1);
});
