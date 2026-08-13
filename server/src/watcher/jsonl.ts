import fs from "node:fs";
import crypto from "node:crypto";
import type { JsonlSourceConfig, Signal, SignalSource } from "./types.js";

export class JsonlTailer {
  private offset: number | null = null;
  constructor(private readonly config: JsonlSourceConfig, private readonly source: Extract<SignalSource, "log" | "trace">, private readonly readExistingOnStart: boolean) {}

  readNew(): Signal[] {
    if (!fs.existsSync(this.config.path)) return [];
    const stat = fs.statSync(this.config.path);
    if (this.offset == null) {
      this.offset = this.readExistingOnStart ? 0 : stat.size;
      if (!this.readExistingOnStart) return [];
    }
    const currentOffset = this.offset ?? 0;
    if (stat.size < currentOffset) this.offset = 0;
    const effectiveOffset = this.offset ?? 0;
    if (stat.size === effectiveOffset) return [];
    const length = stat.size - effectiveOffset;
    const fd = fs.openSync(this.config.path, "r");
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, effectiveOffset);
    fs.closeSync(fd);
    this.offset = stat.size;
    return buffer.toString("utf8").split(/\r?\n/).filter(Boolean).flatMap((line: string) => this.normalize(line));
  }

  private normalize(line: string): Signal[] {
    let value: Record<string, unknown>;
    try { value = JSON.parse(line) as Record<string, unknown>; } catch { return []; }
    const map = this.config.fieldMap ?? {};
    const pick = (logical: keyof typeof map, fallbacks: string[]): string | undefined => {
      const configured = map[logical];
      const names = configured ? [configured, ...fallbacks] : fallbacks;
      for (const name of names) { const found = value[name]; if (typeof found === "string" && found) return found; }
      return undefined;
    };
    const level = pick("level", ["level", "severity"]);
    const status = pick("status", ["status", "result"]);
    const message = pick("message", ["message", "msg", "error"]) ?? `${this.config.name} event`;
    const isError = [level, status].some((item) => item && ["error", "failed", "failure", "critical"].includes(item.toLowerCase()));
    if (!isError) return [];
    return [{
      id: `sig_${crypto.randomUUID()}`,
      source: this.source,
      kind: "runtime-error",
      time: pick("time", ["time", "timestamp"]) ?? new Date().toISOString(),
      message,
      customerId: pick("customerId", ["customerId", "customer_id", "customer"]),
      routeId: pick("routeId", ["routeId", "route_id", "route"]),
      keyRef: pick("keyRef", ["keyRef", "key_ref", "keyId", "key_id"]),
      traceId: pick("traceId", ["traceId", "trace_id", "requestId", "request_id"]),
      metadata: { sourceName: this.config.name }
    }];
  }
}
