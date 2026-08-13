import fs from "node:fs";
import path from "node:path";
import { parseSimpleYaml } from "./yaml.js";
import type { AlertDestination, JsonlSourceConfig, RoutingDocument, WatcherConfig } from "./types.js";

export function loadWatcherConfig(configPath: string): WatcherConfig {
  const absoluteConfigPath = path.resolve(configPath);
  const base = path.dirname(absoluteConfigPath);
  const raw = asObject(parseSimpleYaml(fs.readFileSync(absoluteConfigPath, "utf8")), "watcher config");
  if (raw.version !== 1) throw new Error("Watcher config version must be 1");
  const sources = asObject(raw.sources ?? {}, "sources");
  const rules = asObject(raw.rules ?? {}, "rules");
  const probe = asObject(raw.keyProbe ?? {}, "keyProbe");
  const alerting = asObject(raw.alerting ?? {}, "alerting");

  return {
    version: 1,
    pollIntervalMs: positiveInt(raw.pollIntervalMs, 2000, "pollIntervalMs"),
    correlationWindowMs: positiveInt(raw.correlationWindowMs, 60000, "correlationWindowMs"),
    dedupeWindowMs: positiveInt(raw.dedupeWindowMs, 300000, "dedupeWindowMs"),
    routingConfig: resolvePath(base, requiredString(sources.routingConfig, "sources.routingConfig")),
    incidentLog: resolvePath(base, stringValue(raw.incidentLog, "./network-watcher-incidents.jsonl")),
    signalLog: resolvePath(base, stringValue(raw.signalLog, "./network-watcher-signals.jsonl")),
    readExistingJsonlOnStart: booleanValue(raw.readExistingJsonlOnStart, false),
    rules: {
      maxActiveKeysPerCustomer: positiveInt(rules.maxActiveKeysPerCustomer, 1, "rules.maxActiveKeysPerCustomer"),
      alertOnAnyConfigChange: booleanValue(rules.alertOnAnyConfigChange, true)
    },
    keyProbe: { mode: probe.mode === "aes-256-gcm" ? "aes-256-gcm" : "resolution-only" },
    logs: sourceList(sources.logs, base, "sources.logs"),
    traces: sourceList(sources.traces, base, "sources.traces"),
    alerts: alertList(alerting.destinations)
  };
}

export function loadRoutingDocument(filePath: string): RoutingDocument {
  const raw = asObject(parseSimpleYaml(fs.readFileSync(filePath, "utf8")), "routing config");
  if (!Array.isArray(raw.routes)) throw new Error("Routing config requires a routes array");
  const routes = raw.routes.map((entry, index) => {
    const value = asObject(entry, `routes[${index}]`);
    return {
      customerId: requiredString(value.customerId, `routes[${index}].customerId`),
      routeId: requiredString(value.routeId, `routes[${index}].routeId`),
      keyRef: requiredString(value.keyRef, `routes[${index}].keyRef`),
      enabled: booleanValue(value.enabled, true)
    };
  });
  return { routes };
}

function sourceList(value: unknown, base: string, label: string): JsonlSourceConfig[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value.map((item, index) => {
    const obj = asObject(item, `${label}[${index}]`);
    const fieldMap = obj.fieldMap == null ? undefined : asObject(obj.fieldMap, `${label}[${index}].fieldMap`);
    return {
      name: stringValue(obj.name, `${label}-${index + 1}`),
      path: resolvePath(base, requiredString(obj.path, `${label}[${index}].path`)),
      fieldMap: fieldMap ? Object.fromEntries(Object.entries(fieldMap).filter(([, v]) => typeof v === "string")) : undefined
    };
  });
}

function alertList(value: unknown): AlertDestination[] {
  if (value == null) return [{ type: "console" }];
  if (!Array.isArray(value)) throw new Error("alerting.destinations must be an array");
  return value.map((item, index) => {
    const obj = asObject(item, `alerting.destinations[${index}]`);
    const type = requiredString(obj.type, `alerting.destinations[${index}].type`);
    if (type === "console") return { type: "console" };
    if (type === "slack") return { type: "slack", webhookSecret: requiredString(obj.webhookSecret, "slack.webhookSecret") };
    if (type === "webhook") return { type: "webhook", url: requiredString(obj.url, "webhook.url"), tokenSecret: optionalString(obj.tokenSecret) };
    if (type === "email") return { type: "email", recipient: environmentString(requiredString(obj.recipient, "email.recipient"), "email.recipient"), endpoint: requiredString(obj.endpoint, "email.endpoint"), tokenSecret: optionalString(obj.tokenSecret) };
    throw new Error(`Unsupported alert destination type: ${type}`);
  });
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}
function requiredString(value: unknown, label: string): string { if (typeof value !== "string" || !value.trim()) throw new Error(`${label} must be a non-empty string`); return value.trim(); }
function optionalString(value: unknown): string | undefined { return typeof value === "string" && value.trim() ? value.trim() : undefined; }
function stringValue(value: unknown, fallback: string): string { return typeof value === "string" && value.trim() ? value.trim() : fallback; }
function booleanValue(value: unknown, fallback: boolean): boolean { return typeof value === "boolean" ? value : fallback; }
function positiveInt(value: unknown, fallback: number, label: string): number { if (value == null) return fallback; if (!Number.isInteger(value) || Number(value) <= 0) throw new Error(`${label} must be a positive integer`); return Number(value); }
function environmentString(value: string, label: string): string {
  const match = value.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/);
  if (!match) return value;
  const resolved = process.env[match[1]];
  if (!resolved?.trim()) throw new Error(`${label} references missing environment variable ${match[1]}`);
  return resolved.trim();
}
function resolvePath(base: string, value: string): string { return path.isAbsolute(value) ? value : path.resolve(base, value); }
