import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseSimpleYaml } from "../src/watcher/yaml.js";
import { loadRoutingDocument, loadWatcherConfig } from "../src/watcher/config.js";
import { EnvSecretProvider, SecretProviderRegistry } from "../src/watcher/secrets.js";
import { KeyProbe } from "../src/watcher/probe.js";
import { evaluateRouting } from "../src/watcher/rules.js";
import { CorrelationBuffer } from "../src/watcher/correlation.js";
import { buildNotifiers } from "../src/watcher/notifiers.js";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "network-watcher-"));

test("parses nested YAML arrays and objects", () => {
  const parsed = parseSimpleYaml("routes:\n  - customerId: C1\n    routeId: R1\n    keyRef: env:KEY1\n") as any;
  assert.equal(parsed.routes[0].customerId, "C1");
  assert.equal(parsed.routes[0].keyRef, "env:KEY1");
});

test("loads watcher paths relative to the YAML file", () => {
  const dir = temp();
  fs.writeFileSync(path.join(dir, "watcher.yaml"), "version: 1\nsources:\n  routingConfig: ./routes.yaml\n");
  const config = loadWatcherConfig(path.join(dir, "watcher.yaml"));
  assert.equal(config.routingConfig, path.join(dir, "routes.yaml"));
  assert.equal(config.alerts[0].type, "console");
});

test("detects multiple active keys for one customer", async () => {
  const dir = temp();
  const routePath = path.join(dir, "routes.yaml");
  fs.writeFileSync(routePath, "routes:\n  - customerId: C1\n    routeId: R1\n    keyRef: env:KEY1\n  - customerId: C1\n    routeId: R2\n    keyRef: env:KEY2\n");
  process.env.KEY1 = "one";
  process.env.KEY2 = "two";
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const incidents = await evaluateRouting(loadRoutingDocument(routePath), 1, new KeyProbe(secrets, "resolution-only"));
  assert.ok(incidents.some((item) => item.ruleId === "duplicate-customer-key-mapping"));
});

test("detects an unresolved key reference", async () => {
  delete process.env.MISSING_PDP_KEY;
  const dir = temp();
  const routePath = path.join(dir, "routes.yaml");
  fs.writeFileSync(routePath, "routes:\n  - customerId: C1\n    routeId: R1\n    keyRef: env:MISSING_PDP_KEY\n");
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const incidents = await evaluateRouting(loadRoutingDocument(routePath), 1, new KeyProbe(secrets, "resolution-only"));
  assert.ok(incidents.some((item) => item.ruleId === "key-probe-failed"));
});

test("correlates signals by route identity", () => {
  const buffer = new CorrelationBuffer(60000);
  const now = new Date().toISOString();
  buffer.add({ id: "1", source: "config", kind: "routing-config-changed", time: now, message: "changed", routeId: "R1" });
  const related = buffer.add({ id: "2", source: "trace", kind: "runtime-error", time: now, message: "failed", routeId: "R1" });
  assert.equal(related.length, 1);
  assert.equal(related[0].id, "1");
});

test("AES probe accepts a valid base64 256-bit key", async () => {
  process.env.AES_TEST_KEY = Buffer.alloc(32, 7).toString("base64");
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const result = await new KeyProbe(secrets, "aes-256-gcm").probe("env:AES_TEST_KEY");
  assert.equal(result.ok, true);
});

test("end to end change correlation emits one config alert and one correlated runtime alert", async () => {
  const { NetworkWatcher } = await import("../src/watcher/engine.js");
  const dir = temp();
  const routes = path.join(dir, "routes.yaml");
  const log = path.join(dir, "server.jsonl");
  fs.writeFileSync(routes, "routes:\n  - customerId: C1\n    routeId: R1\n    keyRef: env:KEY_A\n");
  fs.writeFileSync(log, "");
  process.env.KEY_A = "alpha";
  process.env.KEY_B = "beta";
  const config: any = {
    version: 1, pollIntervalMs: 1000, correlationWindowMs: 60000, dedupeWindowMs: 300000,
    routingConfig: routes, incidentLog: path.join(dir, "incidents.jsonl"), signalLog: path.join(dir, "signals.jsonl"),
    readExistingJsonlOnStart: false, rules: { maxActiveKeysPerCustomer: 1, alertOnAnyConfigChange: true },
    keyProbe: { mode: "resolution-only" }, logs: [{ name: "server", path: log }], traces: [], alerts: []
  };
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const watcher = new NetworkWatcher(config, secrets);
  assert.equal((await watcher.runOnce()).length, 0);
  fs.writeFileSync(routes, "routes:\n  - customerId: C1\n    routeId: R1\n    keyRef: env:KEY_B\n");
  fs.appendFileSync(log, `${JSON.stringify({ level: "error", message: "encryption failed", customerId: "C1", routeId: "R1", keyRef: "env:KEY_B", traceId: "T1" })}\n`);
  const incidents = await watcher.runOnce();
  assert.ok(incidents.some((item: any) => item.ruleId === "routing-config-changed"));
  assert.ok(incidents.some((item: any) => item.ruleId === "config-change-with-runtime-errors"));
});

test("deduplicates a persistent failed key probe", async () => {
  const { NetworkWatcher } = await import("../src/watcher/engine.js");
  const dir = temp();
  const routes = path.join(dir, "routes.yaml");
  fs.writeFileSync(routes, "routes:\n  - customerId: C1\n    routeId: R1\n    keyRef: env:DOES_NOT_EXIST\n");
  delete process.env.DOES_NOT_EXIST;
  const config: any = {
    version: 1, pollIntervalMs: 1000, correlationWindowMs: 60000, dedupeWindowMs: 300000,
    routingConfig: routes, incidentLog: path.join(dir, "incidents.jsonl"), signalLog: path.join(dir, "signals.jsonl"),
    readExistingJsonlOnStart: false, rules: { maxActiveKeysPerCustomer: 1, alertOnAnyConfigChange: true },
    keyProbe: { mode: "resolution-only" }, logs: [], traces: [], alerts: []
  };
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const watcher = new NetworkWatcher(config, secrets);
  assert.equal((await watcher.runOnce()).filter((i: any) => i.ruleId === "key-probe-failed").length, 1);
  assert.equal((await watcher.runOnce()).filter((i: any) => i.ruleId === "key-probe-failed").length, 0);
});

test("same route id for different customers does not create a route conflict", async () => {
  const dir = temp();
  const routePath = path.join(dir, "routes.yaml");
  fs.writeFileSync(routePath, "routes:\n  - customerId: C1\n    routeId: PAYMENTS\n    keyRef: env:C1_KEY\n  - customerId: C2\n    routeId: PAYMENTS\n    keyRef: env:C2_KEY\n");
  process.env.C1_KEY = "one";
  process.env.C2_KEY = "two";
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const incidents = await evaluateRouting(loadRoutingDocument(routePath), 1, new KeyProbe(secrets, "resolution-only"));
  assert.equal(incidents.some((item) => item.ruleId === "route-key-conflict"), false);
});

test("missing routing config produces a critical incident instead of crashing", async () => {
  const { NetworkWatcher } = await import("../src/watcher/engine.js");
  const dir = temp();
  const config: any = {
    version: 1, pollIntervalMs: 1000, correlationWindowMs: 60000, dedupeWindowMs: 300000,
    routingConfig: path.join(dir, "missing-routes.yaml"), incidentLog: path.join(dir, "incidents.jsonl"), signalLog: path.join(dir, "signals.jsonl"),
    readExistingJsonlOnStart: false, rules: { maxActiveKeysPerCustomer: 1, alertOnAnyConfigChange: true },
    keyProbe: { mode: "resolution-only" }, logs: [], traces: [], alerts: []
  };
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const incidents = await new NetworkWatcher(config, secrets).runOnce();
  assert.equal(incidents.some((item: any) => item.ruleId === "routing-config-invalid" && item.severity === "critical"), true);
});


test("email recipient can be supplied through an environment variable", () => {
  const dir = temp();
  process.env.WATCHER_TEST_EMAIL = "ops@example.invalid";
  fs.writeFileSync(path.join(dir, "watcher.yaml"), "version: 1\nsources:\n  routingConfig: ./routes.yaml\nalerting:\n  destinations:\n    - type: email\n      recipient: ${WATCHER_TEST_EMAIL}\n      endpoint: https://mail.example.invalid/alerts\n");
  const config = loadWatcherConfig(path.join(dir, "watcher.yaml"));
  assert.equal((config.alerts[0] as any).recipient, "ops@example.invalid");
});

test("Slack notifier resolves its webhook through the secret provider", async () => {
  process.env.WATCHER_SLACK_TEST = "https://hooks.example.invalid/test";
  const secrets = new SecretProviderRegistry().register(new EnvSecretProvider());
  const originalFetch = globalThis.fetch;
  let request: { url?: string; body?: string } = {};
  globalThis.fetch = (async (input: any, init?: any) => {
    request = { url: String(input), body: String(init?.body ?? "") };
    return { ok: true, status: 200 } as Response;
  }) as typeof fetch;
  try {
    const [notifier] = buildNotifiers([{ type: "slack", webhookSecret: "env:WATCHER_SLACK_TEST" }], secrets);
    await notifier.send({ incidentId: "inc_test", ruleId: "test", severity: "warning", title: "Test", summary: "Test alert", firstSeenAt: new Date().toISOString(), evidence: [] });
    assert.equal(request.url, "https://hooks.example.invalid/test");
    assert.match(request.body ?? "", /Network Watcher|WARNING|Test alert/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
