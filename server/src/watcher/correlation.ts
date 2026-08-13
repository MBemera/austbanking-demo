import type { Signal } from "./types.js";

export class CorrelationBuffer {
  private signals: Signal[] = [];
  constructor(private readonly windowMs: number) {}

  add(signal: Signal): Signal[] {
    const now = Date.parse(signal.time);
    this.signals = this.signals.filter((candidate) => now - Date.parse(candidate.time) <= this.windowMs);
    this.signals.push(signal);
    return this.related(signal);
  }

  related(signal: Signal): Signal[] {
    return this.signals.filter((candidate) => candidate.id !== signal.id && sharesIdentity(candidate, signal));
  }
}

function sharesIdentity(a: Signal, b: Signal): boolean {
  return Boolean(
    (a.traceId && b.traceId && a.traceId === b.traceId) ||
    (a.routeId && b.routeId && a.routeId === b.routeId) ||
    (a.customerId && b.customerId && a.customerId === b.customerId) ||
    (a.keyRef && b.keyRef && a.keyRef === b.keyRef)
  );
}
