import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The logger reads LOG_FILE at import time, so each test imports a fresh copy
// with a unique log path via Vitest's module cache reset.
let logFilePath: string;
let logDirectory: string;

beforeEach(() => {
  logDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "logger-test-"));
  logFilePath = path.join(logDirectory, "diagnostic.log");
  process.env.LOG_FILE = logFilePath;
});

afterEach(() => {
  delete process.env.LOG_FILE;
  fs.rmSync(logDirectory, { force: true, recursive: true });
});

async function loadFreshLogger() {
  const cacheBuster = `../src/utils/logger.js?test=${crypto.randomUUID()}`;
  return import(cacheBuster);
}

function readLogLines(): Array<Record<string, unknown>> {
  if (!fs.existsSync(logFilePath)) {
    return [];
  }

  return fs
    .readFileSync(logFilePath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

describe("logger", () => {
  it("writes one structured JSON line per entry", async () => {
    const { logger } = await loadFreshLogger();

    logger.info("startup", { port: 8787 });
    logger.warn("slow query", { durationMs: 42 });
    logger.error("boom", { errorName: "TestError" });

    await new Promise((resolve) => setTimeout(resolve, 20));
    const lines = readLogLines();

    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ level: "info", message: "startup", port: 8787 });
    expect(lines[1]).toMatchObject({ level: "warn", message: "slow query", durationMs: 42 });
    expect(lines[2]).toMatchObject({ level: "error", message: "boom", errorName: "TestError" });
    expect(typeof lines[0].time).toBe("string");
  });

  it("captures console output after installProcessLogging", async () => {
    const { installProcessLogging } = await loadFreshLogger();
    const originalLog = console.log;
    const originalWarn = console.warn;
    const originalError = console.error;

    installProcessLogging();
    console.log("plain message");
    console.error("failure detail");

    console.log = originalLog;
    console.warn = originalWarn;
    console.error = originalError;

    await new Promise((resolve) => setTimeout(resolve, 20));
    const lines = readLogLines();
    const messages = lines.map((line) => line.message);

    expect(messages).toContain("plain message");
    expect(messages).toContain("failure detail");
    expect(lines.some((line) => line.source === "console")).toBe(true);
  });

  it("exposes the resolved log file path", async () => {
    const { getLogFilePath } = await loadFreshLogger();
    expect(getLogFilePath()).toBe(logFilePath);
  });
});
