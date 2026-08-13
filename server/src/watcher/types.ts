export type SignalSource = "config" | "log" | "trace" | "probe";
export type IncidentSeverity = "info" | "warning" | "high" | "critical";

export type Signal = {
  id: string;
  source: SignalSource;
  kind: string;
  time: string;
  message: string;
  customerId?: string;
  routeId?: string;
  keyRef?: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
};

export type IncidentEvidence = Pick<Signal, "id" | "source" | "kind" | "time" | "message" | "customerId" | "routeId" | "keyRef" | "traceId"> & {
  metadata?: Record<string, unknown>;
};

export type Incident = {
  incidentId: string;
  ruleId: string;
  severity: IncidentSeverity;
  title: string;
  summary: string;
  firstSeenAt: string;
  customerId?: string;
  routeId?: string;
  keyRef?: string;
  traceId?: string;
  evidence: IncidentEvidence[];
};

export type RoutingEntry = {
  customerId: string;
  routeId: string;
  keyRef: string;
  enabled?: boolean;
};

export type RoutingDocument = {
  routes: RoutingEntry[];
};

export type FieldMap = {
  time?: string;
  customerId?: string;
  routeId?: string;
  keyRef?: string;
  traceId?: string;
  message?: string;
  level?: string;
  status?: string;
};

export type JsonlSourceConfig = {
  name: string;
  path: string;
  fieldMap?: FieldMap;
};

export type AlertDestination =
  | { type: "console" }
  | { type: "slack"; webhookSecret: string }
  | { type: "webhook"; url: string; tokenSecret?: string }
  | { type: "email"; recipient: string; endpoint: string; tokenSecret?: string };

export type WatcherConfig = {
  version: 1;
  pollIntervalMs: number;
  correlationWindowMs: number;
  dedupeWindowMs: number;
  routingConfig: string;
  incidentLog: string;
  signalLog: string;
  readExistingJsonlOnStart: boolean;
  rules: {
    maxActiveKeysPerCustomer: number;
    alertOnAnyConfigChange: boolean;
  };
  keyProbe: {
    mode: "resolution-only" | "aes-256-gcm";
  };
  logs: JsonlSourceConfig[];
  traces: JsonlSourceConfig[];
  alerts: AlertDestination[];
};

export interface SecretProvider {
  readonly scheme: string;
  resolve(reference: string): Promise<string>;
}

export interface Notifier {
  readonly name: string;
  send(incident: Incident): Promise<void>;
}
