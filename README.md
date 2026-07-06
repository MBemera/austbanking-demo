# austbanking demo

A demo banking support app, rebuilt from handwritten notes.

It is a read-only helper for a made-up bank ("AusBank"). It answers support
questions, works through sample cases, shows the evidence behind each answer,
hides sensitive text, and keeps an audit trail. It uses only synthetic data.
It never moves money, changes records, or touches real customer data.

## Features

- **Ask** — answer support questions from the built-in knowledge.
- **Auto** — work through a selected sample case using the local database.
- **Diagnose** — triage a payment issue and suggest safe next checks.
- **Investigate** — build case notes from the sample case data.
- **Redact** — remove sensitive values from pasted text.
- **Risk** — map notes to basic security and privacy checks.
- **Handoff** — write a short note to pass a case to a person.
- **Evidence panel** — every answer lists the sources it used.
- **Audit trail** — each run is recorded and cannot be edited.

## Design

- **Frontend** — React 18 + Vite. Panels for chat, cases, bank data, evidence,
  and tasks.
- **Backend** — Node + Express on your own machine. It holds the settings,
  the database, redaction, and model calls.
- **Model** — OpenRouter for the real path; a built-in offline mode runs the
  demo without a key.
- **Link** — the browser talks to the server over a token-checked WebSocket on
  localhost. The browser never sees the API key.
- **Storage** — local SQLite with synthetic data. The audit table is
  append-only.
- **Safety** — sensitive text is redacted, knowledge is treated as data (not
  instructions), and database reads use fixed, parameterized queries.

## Requirements

- Node.js 22.13 or newer (the server uses the built-in `node:sqlite` module,
  which is not available without a flag on older versions). Node 24 LTS works
  too. Check with `node --version`.
- npm (comes with Node).
- macOS or Linux. On Windows, run everything inside
  [WSL](https://learn.microsoft.com/windows/wsl/install) — the server checks
  that the settings file has Unix `600` permissions, which Windows filesystems
  cannot set.

## Setup

1. Clone the repo and install dependencies:

   ```bash
   git clone https://github.com/MBemera/austbanking-demo.git
   cd austbanking-demo
   npm install
   ```

2. Create your local settings file from the example (the `secrets/` folder is
   gitignored, so you create it yourself):

   ```bash
   mkdir -p secrets
   cp .env.example secrets/settings.env
   ```

3. Set `BRIDGE_AUTH_TOKEN` in `secrets/settings.env` to your own random value.
   This is required — the server refuses to start while the example
   placeholder is still there. Generate one:

   ```bash
   openssl rand -base64 32
   ```

   Then edit `secrets/settings.env` and paste it in:

   ```env
   BRIDGE_AUTH_TOKEN=paste-the-generated-value-here
   ```

4. Lock the file to owner-only and load the sample data:

   ```bash
   npm run secure-settings   # sets secrets/settings.env to permissions 600
   npm run seed              # loads the synthetic sample data
   ```

5. Start the app and open [http://127.0.0.1:5173](http://127.0.0.1:5173):

   ```bash
   npm run dev
   ```

The example file sets `ALLOW_MODEL_SIMULATION=true`, so the demo runs offline
with built-in canned answers — no API key needed.

## Add an OpenRouter API key (optional)

To use a real model instead of the offline answers:

1. Get a key from [openrouter.ai](https://openrouter.ai/keys).
2. Open `secrets/settings.env` and set your key:

   ```env
   OPENROUTER_API_KEY=sk-or-your-key-here
   ```

3. Restart with `npm run dev`.

The key stays in `secrets/settings.env` on your machine only. It is never sent
to the browser and is gitignored, so it is never committed.

## Troubleshooting

- **`BRIDGE_AUTH_TOKEN still uses the example placeholder`** — finish setup
  step 3: generate a random value and put it in `secrets/settings.env`.
- **`secrets/settings.env must be chmod 600`** — run `npm run secure-settings`
  (or `chmod 600 secrets/settings.env`). On Windows this only works inside WSL.
- **`No such file or directory` when copying `.env.example`** — create the
  folder first with `mkdir -p secrets`.
- **`Cannot find module 'node:sqlite'` or an experimental-module error** —
  your Node is too old. Upgrade to Node 22.13+ or the current LTS.
- **Port already in use** — another process holds 8787 (API) or 5173 (web).
  Stop it, or change `HTTP_PORT` in `secrets/settings.env`.

## Notes

- Synthetic data only. No real customer data, card numbers, or credentials.
- Secrets live in `secrets/settings.env` (owner-only, gitignored).
- See `CODE_NOTES.md` for a plain-language walkthrough of the code.

## Tests

```bash
npm test       # unit tests (vitest)
npm run smoke  # boots the server and runs an end-to-end check
```
