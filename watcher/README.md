# Network Watcher

A small defensive monitoring subsystem for the Aus Banking demo. It watches routing configuration, tails JSONL logs and traces, correlates related signals, validates key references and emits neutral incident alerts.

## What it detects

- any change to the monitored routing configuration, identified by SHA-256 before and after hashes
- more active key references for a customer than policy allows
- one route mapped to multiple active keys
- key references that cannot be resolved or fail the configured probe
- runtime errors in logs or traces that correlate with a recent configuration change
- malformed routing configuration

It does not assign blame or infer intent. Incidents describe observed state and evidence only.

## Run

Copy `watcher.example.yaml` to `watcher.yaml`, set the required secret references in your chosen provider, then run:

```bash
npx tsx server/src/cli/network-watcher.ts scan --config watcher/watcher.yaml
npx tsx server/src/cli/network-watcher.ts daemon --config watcher/watcher.yaml
```

The daemon polls continuously. The scan command is suitable for cron, CI or an independent periodic safety sweep. Run `npm run watcher:selftest` for the watcher-specific test suite.

## Secret storage

YAML contains references such as `env:PDP_KEY_CUST_001`, never secret values. `SecretProviderRegistry` is intentionally provider-agnostic. The demo ships only `EnvSecretProvider`. A deployment can register an adapter for Vault, AWS Secrets Manager, Azure Key Vault, GCP Secret Manager, an HSM-backed service or an internal bank secret platform without changing rule or correlation logic.

`resolution-only` confirms that a key reference can be resolved. `aes-256-gcm` additionally performs an in-memory encrypt/decrypt round trip for base64-encoded 32-byte demo keys. A real PDP/HSM integration should replace that probe with the bank's supported non-destructive key health operation.

## Alerting

Alert transports implement the `Notifier` interface. Included adapters are console, Slack incoming webhook, generic HTTP webhook and a vendor-neutral email webhook. Email delivery is intentionally delegated to an organisation's mail gateway instead of embedding SMTP credentials and policy in this demo. The email `recipient` can be literal or an environment reference such as `${WATCHER_ALERT_EMAIL}`.

## Logs and traces

JSONL sources can provide `customerId`, `routeId`, `keyRef` and `traceId`. Optional `fieldMap` entries map internal field names to those logical identifiers. Only error or failed events are promoted into watcher signals. The correlation layer links them with recent config-change signals inside `correlationWindowMs`.

## Records and privacy

Incident and signal records contain IDs, references, timestamps, hashes and messages. Secret values are never persisted. Runtime files should be protected as operational security logs and sent to the organisation's normal log retention platform in a real deployment.

## Extension points

The stable interfaces are `SecretProvider`, `Notifier`, `KeyProbe`, JSONL field mapping and the rule functions. These keep bank-specific integrations at the edges while preserving the monitoring algorithm.
