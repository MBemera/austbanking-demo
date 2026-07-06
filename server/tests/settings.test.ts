import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSettings } from "../src/config/settings.js";

const managedEnvKeys = [
  "ALLOW_MODEL_SIMULATION",
  "BRIDGE_AUTH_TOKEN",
  "DATABASE_PATH",
  "HTTP_HOST",
  "HTTP_PORT",
  "OPENROUTER_ALLOW_FALLBACKS",
  "OPENROUTER_API_KEY",
  "OPENROUTER_BASE_URL",
  "OPENROUTER_DATA_COLLECTION",
  "OPENROUTER_MODEL",
  "OPENROUTER_REQUIRE_PARAMETERS",
  "OPENROUTER_ZDR"
];

const validBridgeToken = "test-bridge-token-abcdef0123456789";

let savedEnvValues: Record<string, string | undefined>;
let temporaryRoots: string[];

beforeEach(() => {
  savedEnvValues = {};
  temporaryRoots = [];

  for (const key of managedEnvKeys) {
    savedEnvValues[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of managedEnvKeys) {
    if (savedEnvValues[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnvValues[key];
    }
  }

  for (const root of temporaryRoots) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

function writeSettingsRoot(lines: string[], mode = 0o600): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "settings-test-"));
  temporaryRoots.push(root);
  fs.mkdirSync(path.join(root, "secrets"));

  const settingsPath = path.join(root, "secrets", "settings.env");
  fs.writeFileSync(settingsPath, lines.join("\n"));
  fs.chmodSync(settingsPath, mode);
  return root;
}

describe("loadSettings booleans", () => {
  it('parses "false" as false for every boolean flag', () => {
    const root = writeSettingsRoot([
      `BRIDGE_AUTH_TOKEN=${validBridgeToken}`,
      "OPENROUTER_API_KEY=sk-test-key",
      "ALLOW_MODEL_SIMULATION=false",
      "OPENROUTER_ALLOW_FALLBACKS=false",
      "OPENROUTER_REQUIRE_PARAMETERS=false",
      "OPENROUTER_ZDR=false"
    ]);

    const settings = loadSettings(root);

    expect(settings.allowModelSimulation).toBe(false);
    expect(settings.openRouterProvider.allow_fallbacks).toBe(false);
    expect(settings.openRouterProvider.require_parameters).toBe(false);
    expect(settings.openRouterProvider.zdr).toBe(false);
  });

  it('parses "true" as true', () => {
    const root = writeSettingsRoot([
      `BRIDGE_AUTH_TOKEN=${validBridgeToken}`,
      "ALLOW_MODEL_SIMULATION=true",
      "OPENROUTER_ALLOW_FALLBACKS=true"
    ]);

    const settings = loadSettings(root);

    expect(settings.allowModelSimulation).toBe(true);
    expect(settings.openRouterProvider.allow_fallbacks).toBe(true);
  });

  it("keeps secure defaults when boolean values are empty", () => {
    const root = writeSettingsRoot([
      `BRIDGE_AUTH_TOKEN=${validBridgeToken}`,
      "ALLOW_MODEL_SIMULATION=true",
      "OPENROUTER_ALLOW_FALLBACKS=",
      "OPENROUTER_ZDR="
    ]);

    const settings = loadSettings(root);

    expect(settings.openRouterProvider.allow_fallbacks).toBe(false);
    expect(settings.openRouterProvider.zdr).toBe(true);
  });

  it("rejects boolean values that are not true or false", () => {
    const root = writeSettingsRoot([
      `BRIDGE_AUTH_TOKEN=${validBridgeToken}`,
      "ALLOW_MODEL_SIMULATION=banana"
    ]);

    expect(() => loadSettings(root)).toThrow(/must be true or false/);
  });
});

describe("loadSettings fail-closed checks", () => {
  it("refuses to run without an API key when simulation is off", () => {
    const root = writeSettingsRoot([
      `BRIDGE_AUTH_TOKEN=${validBridgeToken}`,
      "ALLOW_MODEL_SIMULATION=false"
    ]);

    expect(() => loadSettings(root)).toThrow(/OPENROUTER_API_KEY is required/);
  });

  it("rejects settings files that are not chmod 600", () => {
    const root = writeSettingsRoot(
      [`BRIDGE_AUTH_TOKEN=${validBridgeToken}`, "ALLOW_MODEL_SIMULATION=true"],
      0o644
    );

    expect(() => loadSettings(root)).toThrow(/chmod 600/);
  });

  it("rejects a missing bridge token", () => {
    const root = writeSettingsRoot(["ALLOW_MODEL_SIMULATION=true"]);

    expect(() => loadSettings(root)).toThrow();
  });

  it("rejects a bridge token shorter than 24 characters", () => {
    const root = writeSettingsRoot(["BRIDGE_AUTH_TOKEN=short", "ALLOW_MODEL_SIMULATION=true"]);

    expect(() => loadSettings(root)).toThrow();
  });

  it("rejects the example placeholder bridge token", () => {
    const root = writeSettingsRoot([
      "BRIDGE_AUTH_TOKEN=replace-with-a-long-random-local-token",
      "ALLOW_MODEL_SIMULATION=true"
    ]);

    expect(() => loadSettings(root)).toThrow(/placeholder/);
  });
});
