import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppSettings } from "../src/config/settings.js";
import { createHttpApp } from "../src/controllers/httpRoutes.js";
import { openDatabase, type AppDatabase } from "../src/models/database.js";
import { loadCasesFromDisk } from "../src/services/caseLoader.js";
import { ClientTokenService } from "../src/services/clientTokenService.js";
import { seedDatabase } from "../src/services/seedData.js";

type BankingSearchResponse = {
  documents: Array<{ id: string }>;
  transactions: Array<{ id: string }>;
};

type BootstrapResponse = {
  banking?: unknown;
  auditEvents: unknown[];
  cases: Array<{ id: string; safeEvidence?: unknown; sourcePath?: unknown }>;
  skills: Array<{ id: string; systemPrompt?: unknown }>;
};

type SupportCaseResponse = {
  id: string;
  safeEvidence: string;
  sourcePath: string;
};

type DocumentResponse = {
  body: string;
  sourcePath: string;
};

type SourceFileResponse = {
  content: string;
  path: string;
  sizeBytes: number;
};

let database: AppDatabase;
let databasePath: string;

beforeEach(() => {
  databasePath = path.join(os.tmpdir(), `support-copilot-${crypto.randomUUID()}.sqlite`);
  database = openDatabase(databasePath);
  seedDatabase(database);
  loadCasesFromDisk(database);
});

afterEach(() => {
  database.close();
  fs.rmSync(databasePath, { force: true });
});

describe("http routes", () => {
  it("exposes searchable AusBank data and openable document bodies", async () => {
    const server = http.createServer(
      createHttpApp({
        clientTokenService: new ClientTokenService(),
        database,
        settings: buildTestSettings()
      })
    );
    const baseUrl = await listen(server);

    try {
      const bootstrap = await readJson<BootstrapResponse>(`${baseUrl}/api/bootstrap`);
      expect(bootstrap.banking).toBeUndefined();
      expect(bootstrap.cases.length).toBeGreaterThan(0);
      expect(bootstrap.cases[0].safeEvidence).toBeUndefined();
      expect(bootstrap.cases[0].sourcePath).toBeUndefined();
      expect(bootstrap.skills[0].systemPrompt).toBeUndefined();
      expect(bootstrap.auditEvents).toEqual([]);

      const bootstrapResponse = await fetch(`${baseUrl}/api/bootstrap`);
      expect(bootstrapResponse.headers.get("cache-control")).toBe("no-store");

      const supportCase = await readJson<SupportCaseResponse>(`${baseUrl}/api/cases/CASE-OSKO-5501`);
      expect(supportCase.id).toBe("CASE-OSKO-5501");
      expect(supportCase.safeEvidence).toContain("Rail: NPP/Osko");
      expect(supportCase.sourcePath).toBe("knowledge/cases/CASE-OSKO-5501.json");

      const search = await readJson<BankingSearchResponse>(`${baseUrl}/api/banking?caseId=CASE-OSKO-5501&query=Osko`);
      expect(search.transactions.some((transaction) => transaction.id === "TXN-EVE-20260704-007")).toBe(true);
      expect(search.documents.some((document) => document.id === "DOC-AUS-OSKO-5501-TRACE")).toBe(true);

      const document = await readJson<DocumentResponse>(`${baseUrl}/api/banking/documents/DOC-AUS-OSKO-5501-TRACE`);
      expect(document.body).toContain("AusBank NPP Osko Trace Summary");
      expect(document.sourcePath).toBe("knowledge/documents/ausbank-osko-trace-case-5501.md");

      const sourceFile = await readJson<SourceFileResponse>(
        `${baseUrl}/api/source-file?path=knowledge/cases/CASE-OSKO-5501.json`
      );
      expect(sourceFile.path).toBe("knowledge/cases/CASE-OSKO-5501.json");
      expect(sourceFile.content).toContain("CASE-OSKO-5501");
      expect(sourceFile.sizeBytes).toBeGreaterThan(0);

      const blockedSourceResponse = await fetch(`${baseUrl}/api/source-file?path=secrets/settings.env`);
      expect(blockedSourceResponse.status).toBe(400);
    } finally {
      await close(server);
    }
  });

  it("handles bad requests without leaking internals", async () => {
    const server = http.createServer(
      createHttpApp({
        clientTokenService: new ClientTokenService(),
        database,
        settings: buildTestSettings()
      })
    );
    const baseUrl = await listen(server);

    try {
      const missingSource = await fetch(`${baseUrl}/api/source-file?path=knowledge/does-not-exist.md`);
      const missingSourceBody = (await missingSource.json()) as { error: string };
      expect(missingSource.status).toBe(400);
      expect(missingSourceBody.error).toBe("Source file not found");
      expect(missingSourceBody.error).not.toContain("/Users");

      const unknownTask = await fetch(`${baseUrl}/api/tasks/TASK-DOES-NOT-EXIST/status`, {
        body: JSON.stringify({ status: "done" }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      expect(unknownTask.status).toBe(404);

      const malformedJson = await fetch(`${baseUrl}/api/tasks/TASK-UI-004/status`, {
        body: "{not json",
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      expect(malformedJson.status).toBe(400);
      expect(malformedJson.headers.get("content-type")).toContain("application/json");
      const malformedBody = (await malformedJson.json()) as { error: string };
      expect(malformedBody.error).toBe("Invalid request");

      const unknownCase = await fetch(`${baseUrl}/api/cases/CASE-DOES-NOT-EXIST`);
      expect(unknownCase.status).toBe(404);
    } finally {
      await close(server);
    }
  });
});

function buildTestSettings(): AppSettings {
  return {
    allowModelSimulation: true,
    bridgeAuthToken: "test-bridge-token-value-123456",
    databasePath,
    httpHost: "127.0.0.1",
    httpPort: 0,
    openRouterApiKey: "",
    openRouterBaseUrl: "https://openrouter.ai/api/v1",
    openRouterModel: "test-model",
    openRouterProvider: {
      allow_fallbacks: false,
      data_collection: "deny",
      require_parameters: true,
      zdr: true
    },
    settingsFileMode: "missing"
  };
}

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("Test server did not expose a TCP address");
  }

  return `http://127.0.0.1:${address.port}`;
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`GET ${url} failed with ${response.status}`);
  }

  return (await response.json()) as T;
}
