# Code Notes for Beginners

This file explains the codebase in plain language.

## Big Picture

The app has two halves:

1. `server/` runs on your machine. It owns secrets, the database, redaction and model calls.
2. `web/` runs in the browser. It shows the chat, cases, evidence, audit trail and tasks.

The browser never receives the OpenRouter API key.

## Request Flow

```text
User clicks Send
→ web/src/hooks/useAgentSocket.ts opens a WebSocket
→ server/src/controllers/wsBridge.ts validates the /ws path, socket token and message
→ server/src/services/agentService.ts redacts and classifies the prompt
→ server/src/services/repository.ts loads prior session messages (multi-turn memory)
→ server/src/services/diagnosticContext.ts loads safe database context
→ server/src/services/knowledgeSearch.ts chooses evidence articles
→ server/src/services/openRouterClient.ts calls GLM 5.2 or local simulation with history
→ server/src/services/repository.ts writes messages and audit events
→ UI streams the response and evidence back to the screen
```

## Interactivity and Memory

Each conversation has one `sessionId`. The browser holds it in a ref and sends
it back on every turn (`web/src/hooks/useAgentSocket.ts`). The server reads the
last dozen messages for that session from SQLite
(`listSessionMessages` in `server/src/services/repository.ts`) and includes them
in the model call, so follow-up questions keep context. Sockets are closed after
each run finishes to avoid leaks.

## Loading Cases From the Filesystem

`server/src/services/caseLoader.ts` reads `knowledge/cases/*.json` at boot. Each
file is treated as untrusted: it is schema-validated with zod, and every
free-text field is run through `redactSensitiveText` before it reaches the
database. Invalid files are skipped and logged, not fatal. Real customer case
files dropped into `knowledge/cases/` are gitignored by default; only the
synthetic sample cases are tracked.

To add a case, drop a JSON file in `knowledge/cases/` with the fields
`id, title, channel, productArea, severity, status, summary, safeEvidence` and
restart the server.

## Important Server Files

`server/src/config/settings.ts`

Loads `.env` and `secrets/settings.env`. It rejects `secrets/settings.env` unless the file mode is `600`. This protects local API keys from other users on the same machine.

`server/src/utils/security.ts`

Small security helper functions:

- constant-time token comparison
- sensitive text redaction
- support text classification
- SHA-256 content hashing

`server/src/models/database.ts`

Creates the SQLite schema. The `audit_events` table has triggers that reject updates and deletes, so audit events are append-only.

`server/src/services/seedData.ts`

Creates synthetic banking-support data:

- skills
- workflow steps
- knowledge articles
- support cases
- control tasks

`server/src/services/agentService.ts`

Coordinates one copilot run. It is the main business logic file, but it stays small by calling helper modules.

`server/src/services/diagnosticContext.ts`

Loads database facts for autonomous diagnosis. This is deliberately narrow: fixed read-only queries only, no arbitrary SQL from the model or browser.

`server/src/services/openRouterClient.ts`

The only file that knows how to call OpenRouter. If no API key is configured and simulation is allowed, it produces a local deterministic answer.

`server/src/controllers/wsBridge.ts`

Protects the WebSocket bridge with:

- one-time client tokens
- static local bridge token fallback
- message size limit
- per-connection rate limit
- schema validation

## Important Web Files

`web/src/App.tsx`

Connects all UI panels. It loads bootstrap data once, tracks the selected case and selected skill, then passes data into small components.

`web/src/hooks/useAgentSocket.ts`

Owns the browser WebSocket. UI components do not need to know WebSocket details.

`web/src/components/ChatPanel.tsx`

Shows the conversation and prompt box.

`web/src/components/EvidencePanel.tsx`

Shows the knowledge articles used by the latest answer.

`web/src/components/TaskBoard.tsx`

Shows control tasks and lets you cycle status from `todo` to `doing` to `done`.

## RadSim Rules Used Here

- Small files with one clear job.
- Explicit names like `redactSensitiveText` and `searchKnowledgeArticles`.
- Early returns for invalid states.
- No hidden client-side model calls.
- Prepared SQLite statements only.
- Synthetic test data only.
- No axios and no `plain-crypto-js`.

## Safe Places to Change First

To add a new skill:

1. Add a row in `server/src/services/seedData.ts`.
2. Add workflow steps in the same file.
3. Add an icon mapping in `web/src/components/SkillDock.tsx`.

To change autonomous diagnosis:

1. Read `server/src/services/diagnosticContext.ts`.
2. Add a small repository function in `server/src/services/repository.ts`.
3. Keep it read-only and parameterized.
4. Add a test before using it in the agent.

To add a new synthetic case:

1. Preferred: add a JSON file to `knowledge/cases/` (see "Loading Cases From the Filesystem").
2. Or add a baseline case in `seedCases` inside `server/src/services/seedData.ts` and run `npm run seed`.

To add knowledge:

1. Add a Markdown file to `knowledge/brain/`.
2. Register it in `articleSeeds` inside `server/src/services/seedData.ts`.
3. Run `npm run seed`.
