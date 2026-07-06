// End-to-end smoke test: boots the real server against a throwaway database,
// exercises the HTTP API and the WebSocket agent, and verifies the diagnostic
// log file is written. Run with: npm run smoke
import { spawn } from "node:child_process";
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
  return spawn("npx", ["tsx", "server/src/index.ts"], {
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
    }, 15000);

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
      return;
    }

    const health = await readJson(`${base}/api/health`);
    check("health reports ok", health.body.ok === true);

    const bootstrap = await readJson(`${base}/api/bootstrap`);
    check("bootstrap returns 7 skills", bootstrap.body.skills?.length === 7);
    check("bootstrap returns cases", Array.isArray(bootstrap.body.cases) && bootstrap.body.cases.length >= 7);

    const banking = await readJson(`${base}/api/banking?caseId=CASE-OSKO-5501&query=Osko`);
    check("banking filter finds Osko transaction", banking.body.transactions.some((t) => t.id === "TXN-EVE-20260704-007"));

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
    check("document edit redacts sensitive data", edit.status === 200 && editBody.document.body.includes("[REDACTED_CARD_NUMBER]"));
    check("document edit records a revision", editBody.revisionCount === 1);

    const tokenResponse = await readJson(`${base}/api/client-token`);
    const frames = await runAgentOverWebSocket(tokenResponse.body.token, {
      type: "start",
      skillId: "skill-auto-diagnose",
      content: "/auto",
      caseId: "CASE-OSKO-5501"
    });
    const frameTypes = frames.map((frame) => frame.type);
    check("agent run streams meta/evidence/audit/delta/done", ["meta", "evidence", "audit", "delta", "done"].every((type) => frameTypes.includes(type)));

    const generalToken = await readJson(`${base}/api/client-token`);
    const generalFrames = await runAgentOverWebSocket(generalToken.body.token, {
      type: "start",
      skillId: "skill-ask",
      content: "Tell me about the AusBank business earnings and profit."
    });
    const generalAnswer = generalFrames.find((frame) => frame.type === "done")?.content ?? "";
    check("general business Q&A works with no case selected", generalFrames.some((frame) => frame.type === "done"));
    check("general answer stays on AusBank business topic", /AusBank/.test(generalAnswer) && /business/i.test(generalAnswer));

    await new Promise((resolve) => setTimeout(resolve, 200));
    const logLines = fs.existsSync(logFilePath)
      ? fs.readFileSync(logFilePath, "utf8").split("\n").filter((line) => line.trim().length > 0)
      : [];
    const logEntries = logLines.map((line) => JSON.parse(line));
    check("diagnostic log file is written", logEntries.length > 0);
    check("diagnostic log records http requests", logEntries.some((entry) => entry.message === "http.request"));
    check("diagnostic log records websocket agent run", logEntries.some((entry) => entry.message === "ws.agentRun"));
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
