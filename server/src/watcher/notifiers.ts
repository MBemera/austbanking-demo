import type { AlertDestination, Incident, Notifier } from "./types.js";
import { SecretProviderRegistry } from "./secrets.js";

export function buildNotifiers(destinations: AlertDestination[], secrets: SecretProviderRegistry): Notifier[] {
  return destinations.map((destination) => {
    if (destination.type === "console") return new ConsoleNotifier();
    if (destination.type === "slack") return new SlackNotifier(destination.webhookSecret, secrets);
    if (destination.type === "webhook") return new WebhookNotifier(destination.url, destination.tokenSecret, secrets);
    return new EmailWebhookNotifier(destination.recipient, destination.endpoint, destination.tokenSecret, secrets);
  });
}

class ConsoleNotifier implements Notifier {
  readonly name = "console";
  async send(incident: Incident): Promise<void> { console.warn(`[network-watcher] ${incident.severity.toUpperCase()} ${incident.title}: ${incident.summary}`); }
}

class SlackNotifier implements Notifier {
  readonly name = "slack";
  constructor(private readonly webhookSecret: string, private readonly secrets: SecretProviderRegistry) {}
  async send(incident: Incident): Promise<void> {
    const url = await this.secrets.resolve(this.webhookSecret);
    await postJson(url, { text: formatText(incident) });
  }
}

class WebhookNotifier implements Notifier {
  readonly name = "webhook";
  constructor(private readonly url: string, private readonly tokenSecret: string | undefined, private readonly secrets: SecretProviderRegistry) {}
  async send(incident: Incident): Promise<void> { await postJson(this.url, incident, await bearer(this.tokenSecret, this.secrets)); }
}

class EmailWebhookNotifier implements Notifier {
  readonly name = "email";
  constructor(private readonly recipient: string, private readonly endpoint: string, private readonly tokenSecret: string | undefined, private readonly secrets: SecretProviderRegistry) {}
  async send(incident: Incident): Promise<void> {
    await postJson(this.endpoint, { to: this.recipient, subject: `[Network Watcher] ${incident.severity.toUpperCase()}: ${incident.title}`, text: formatText(incident), incident }, await bearer(this.tokenSecret, this.secrets));
  }
}

async function bearer(reference: string | undefined, secrets: SecretProviderRegistry): Promise<Record<string, string>> {
  return reference ? { Authorization: `Bearer ${await secrets.resolve(reference)}` } : {};
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<void> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Notifier HTTP request failed with ${response.status}`);
}

function formatText(incident: Incident): string {
  const refs = [incident.customerId && `customer=${incident.customerId}`, incident.routeId && `route=${incident.routeId}`, incident.keyRef && `keyRef=${incident.keyRef}`, incident.traceId && `trace=${incident.traceId}`].filter(Boolean).join(" ");
  return `${incident.severity.toUpperCase()} ${incident.title}\n${incident.summary}${refs ? `\n${refs}` : ""}\nincident=${incident.incidentId}`;
}
