import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CorrelationBuffer } from "./correlation.js";
import { loadRoutingDocument } from "./config.js";
import { JsonlTailer } from "./jsonl.js";
import { buildNotifiers } from "./notifiers.js";
import { KeyProbe } from "./probe.js";
import { configChangeIncident, correlatedRuntimeIncident, evaluateRouting } from "./rules.js";
import { SecretProviderRegistry } from "./secrets.js";
import type { Incident, Notifier, RoutingDocument, RoutingEntry, Signal, WatcherConfig } from "./types.js";

export class NetworkWatcher {
  private lastRoutingHash: string | null = null;
  private lastRoutingDocument: RoutingDocument | null = null;
  private readonly correlation: CorrelationBuffer;
  private readonly logs: JsonlTailer[];
  private readonly traces: JsonlTailer[];
  private readonly notifiers: Notifier[];
  private readonly probe: KeyProbe;
  private readonly recentlySent = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;

  constructor(private readonly config: WatcherConfig, secrets: SecretProviderRegistry) {
    this.correlation = new CorrelationBuffer(config.correlationWindowMs);
    this.logs = config.logs.map((source) => new JsonlTailer(source, "log", config.readExistingJsonlOnStart));
    this.traces = config.traces.map((source) => new JsonlTailer(source, "trace", config.readExistingJsonlOnStart));
    this.notifiers = buildNotifiers(config.alerts, secrets);
    this.probe = new KeyProbe(secrets, config.keyProbe.mode);
  }

  async runOnce(): Promise<Incident[]> {
    const incidents: Incident[] = [];
    const hash = fileHash(this.config.routingConfig);
    const changed = this.lastRoutingHash != null && hash !== this.lastRoutingHash;
    let routing: RoutingDocument | null = null;

    try {
      routing = loadRoutingDocument(this.config.routingConfig);
      if (changed) {
        const change = configSignal(this.lastRoutingHash!, hash, this.config.routingConfig);
        this.recordSignal(change);
        this.correlation.add(change);
        for (const scoped of routingChangeSignals(this.lastRoutingDocument, routing)) {
          this.recordSignal(scoped);
          this.correlation.add(scoped);
        }
        if (this.config.rules.alertOnAnyConfigChange) incidents.push(configChangeIncident(change));
      }
      incidents.push(...await evaluateRouting(routing, this.config.rules.maxActiveKeysPerCustomer, this.probe));
    } catch (error) {
      if (changed) {
        const change = configSignal(this.lastRoutingHash!, hash, this.config.routingConfig);
        this.recordSignal(change);
        this.correlation.add(change);
        if (this.config.rules.alertOnAnyConfigChange) incidents.push(configChangeIncident(change));
      }
      incidents.push(parseFailureIncident(this.config.routingConfig, error));
    }

    this.lastRoutingHash = hash;
    if (routing) this.lastRoutingDocument = routing;

    const runtimeSignals = [...this.logs.flatMap((tailer) => tailer.readNew()), ...this.traces.flatMap((tailer) => tailer.readNew())];
    for (const signal of runtimeSignals) {
      this.recordSignal(signal);
      const related = this.correlation.add(signal);
      const incident = correlatedRuntimeIncident(signal, related);
      if (incident) incidents.push(incident);
    }

    const emitted: Incident[] = [];
    for (const incident of incidents) {
      if (this.shouldEmit(incident)) {
        this.recordIncident(incident);
        await this.notify(incident);
        emitted.push(incident);
      }
    }
    return emitted;
  }

  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    await this.runOnce();
    this.scheduleNextScan();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private scheduleNextScan(): void {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      try {
        await this.runOnce();
      } catch (error) {
        console.error("[network-watcher] scan failed", error);
      } finally {
        this.timer = null;
        this.scheduleNextScan();
      }
    }, this.config.pollIntervalMs);
  }

  private shouldEmit(incident: Incident): boolean {
    const now = Date.now();
    const previous = this.recentlySent.get(incident.incidentId);
    if (previous && now - previous < this.config.dedupeWindowMs) return false;
    this.recentlySent.set(incident.incidentId, now);
    return true;
  }

  private async notify(incident: Incident): Promise<void> {
    const results = await Promise.allSettled(this.notifiers.map((notifier) => notifier.send(incident)));
    results.forEach((result, index) => { if (result.status === "rejected") console.error(`[network-watcher] notifier ${this.notifiers[index].name} failed`, result.reason); });
  }

  private recordSignal(signal: Signal): void { appendJsonl(this.config.signalLog, signal); }
  private recordIncident(incident: Incident): void { appendJsonl(this.config.incidentLog, incident); }
}

function fileHash(filePath: string): string {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String((error as { code?: unknown }).code ?? "unknown") : "unknown";
    return `unavailable:${code}`;
  }
}
function appendJsonl(filePath: string, value: unknown): void { fs.mkdirSync(path.dirname(filePath), { recursive: true }); fs.appendFileSync(filePath, `${JSON.stringify(value)}\n`, { encoding: "utf8", mode: 0o600 }); }
function configSignal(beforeHash: string, afterHash: string, filePath: string): Signal { return { id: `sig_${crypto.randomUUID()}`, source: "config", kind: "routing-config-changed", time: new Date().toISOString(), message: "Monitored routing configuration changed", metadata: { file: path.basename(filePath), beforeHash, afterHash } }; }
function parseFailureIncident(filePath: string, error: unknown): Incident {
  const message = error instanceof Error ? error.message : String(error);
  const time = new Date().toISOString();
  return { incidentId: `inc_${crypto.createHash("sha256").update(`routing-parse:${message}`).digest("hex").slice(0, 16)}`, ruleId: "routing-config-invalid", severity: "critical", title: "Routing configuration is invalid", summary: message, firstSeenAt: time, evidence: [{ id: `sig_${crypto.randomUUID()}`, source: "config", kind: "routing-config-invalid", time, message, metadata: { file: path.basename(filePath) } }] };
}

function routingChangeSignals(previous: RoutingDocument | null, current: RoutingDocument): Signal[] {
  if (!previous) return [];
  const before = new Map(previous.routes.map((route) => [routeIdentity(route), route]));
  const after = new Map(current.routes.map((route) => [routeIdentity(route), route]));
  const changed: RoutingEntry[] = [];
  for (const [identity, route] of after) if (!before.has(identity)) changed.push(route);
  for (const [identity, route] of before) if (!after.has(identity)) changed.push(route);
  const seen = new Set<string>();
  return changed.filter((route) => {
    const key = `${route.customerId}|${route.routeId}|${route.keyRef}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((route) => ({
    id: `sig_${crypto.randomUUID()}`,
    source: "config" as const,
    kind: "routing-config-changed",
    time: new Date().toISOString(),
    message: `Routing entry changed for ${route.routeId}`,
    customerId: route.customerId,
    routeId: route.routeId,
    keyRef: route.keyRef
  }));
}

function routeIdentity(route: RoutingEntry): string {
  return `${route.customerId}|${route.routeId}|${route.keyRef}|${route.enabled !== false}`;
}
