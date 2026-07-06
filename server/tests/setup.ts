import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Keep test runs from writing into the real logs/server.log.
// The logger reads LOG_FILE when it is first imported, so this must run before any test module.
if (!process.env.LOG_FILE) {
  const testLogDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "cleanroom-test-logs-"));
  process.env.LOG_FILE = path.join(testLogDirectory, "test.log");
}
