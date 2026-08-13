import crypto from "node:crypto";
import type { Incident, RoutingDocument, Signal } from "./types.js";
import { KeyProbe } from "./probe.js";

export async function evaluateRouting(document: RoutingDocument, maxActiveKeysPerCustomer: number, probe: KeyProbe): Promise<Incident[]> {
  const incidents: Incident[] = [];
  const active = document.routes.filter((route) => route.enabled !== false);
  const grouped = new Map<string, typeof active>();
  for (const route of active) grouped.set(route.customerId, [...(grouped.get(route.customerId) ?? []), route]);

  for (const [customerId, routes] of grouped) {
    const keys = [...new Set(routes.map((route) => route.keyRef))];
    if (keys.length > maxActiveKeysPerCustomer) {
      incidents.push(makeIncident("duplicate-customer-key-mapping", "critical", "Multiple active keys mapped to one customer", `Customer ${customerId} has ${keys.length} active key references. Expected at most ${maxActiveKeysPerCustomer}.`, {
        customerId,
        evidence: routes.map((route) => signal("config", "routing-entry", `Active route ${route.routeId} uses ${route.keyRef}`, route))
      }));
    }
  }

  for (const route of active) {
    const result = await probe.probe(route.keyRef);
    if (!result.ok) {
      incidents.push(makeIncident("key-probe-failed", "critical", "Configured key failed health probe", `Route ${route.routeId} for customer ${route.customerId} points to a key reference that did not pass the configured probe: ${result.reason}`, {
        customerId: route.customerId,
        routeId: route.routeId,
        keyRef: route.keyRef,
        evidence: [signal("probe", "key-probe-failed", result.reason, route)]
      }));
    }
  }

  const routeMap = new Map<string, Set<string>>();
  for (const route of active) {
    const identity = `${route.customerId}|${route.routeId}`;
    routeMap.set(identity, new Set([...(routeMap.get(identity) ?? []), route.keyRef]));
  }
  for (const [identity, keys] of routeMap) {
    if (keys.size <= 1) continue;
    const [customerId, routeId] = identity.split("|", 2);
    const matching = active.filter((route) => route.customerId === customerId && route.routeId === routeId);
    incidents.push(makeIncident("route-key-conflict", "critical", "Route maps to multiple keys", `Route ${routeId} for customer ${customerId} has multiple active key references.`, {
      customerId,
      routeId,
      evidence: matching.map((route) => signal("config", "routing-entry", `Route ${routeId} uses ${route.keyRef}`, route))
    }));
  }
  return incidents;
}

export function configChangeIncident(change: Signal): Incident {
  return makeIncident("routing-config-changed", "warning", "Routing configuration changed", "The monitored routing configuration changed. The watcher will revalidate mappings and key health. No user attribution is made.", { evidence: [change] });
}

export function correlatedRuntimeIncident(runtime: Signal, related: Signal[]): Incident | null {
  if (runtime.kind !== "runtime-error") return null;
  const configSignals = related.filter((item) => item.kind === "routing-config-changed");
  if (configSignals.length === 0) return null;
  return makeIncident("config-change-with-runtime-errors", "high", "Runtime errors correlated with a configuration change", "A runtime error shares routing identifiers with a recent monitored configuration change. Review the route and key state.", {
    customerId: runtime.customerId,
    routeId: runtime.routeId,
    keyRef: runtime.keyRef,
    traceId: runtime.traceId,
    evidence: [...configSignals, runtime]
  });
}

function makeIncident(ruleId: string, severity: Incident["severity"], title: string, summary: string, extra: Partial<Incident>): Incident {
  const firstSeenAt = new Date().toISOString();
  const fingerprint = JSON.stringify([ruleId, extra.customerId, extra.routeId, extra.keyRef, extra.traceId, extra.evidence?.map((e) => [e.kind, e.customerId, e.routeId, e.keyRef])]);
  return { incidentId: `inc_${crypto.createHash("sha256").update(fingerprint).digest("hex").slice(0, 16)}`, ruleId, severity, title, summary, firstSeenAt, evidence: [], ...extra };
}

function signal(source: Signal["source"], kind: string, message: string, route: { customerId: string; routeId: string; keyRef: string }): Signal {
  const time = new Date().toISOString();
  return { id: `sig_${crypto.randomUUID()}`, source, kind, time, message, customerId: route.customerId, routeId: route.routeId, keyRef: route.keyRef };
}
