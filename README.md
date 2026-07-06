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

- Node.js 22 or newer (uses the built-in SQLite module).
- npm.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your local settings file from the example:

   ```bash
   cp .env.example secrets/settings.env
   ```

3. Lock the file to owner-only and load the sample data:

   ```bash
   npm run secure-settings   # sets secrets/settings.env to permissions 600
   npm run seed              # loads the synthetic sample data
   ```

4. Start the app and open the local URL it prints:

   ```bash
   npm run dev
   ```

The example file sets `ALLOW_MODEL_SIMULATION=true`, so the demo runs offline
with built-in canned answers and no API key.

## Add an OpenRouter API key (optional)

To use a real model instead of the offline answers:

1. Get a key from [openrouter.ai](https://openrouter.ai/keys).
2. Open `secrets/settings.env` and set your key:

   ```env
   OPENROUTER_API_KEY=sk-or-your-key-here
   ```

3. Set `BRIDGE_AUTH_TOKEN` to your own long random value (24+ characters):

   ```bash
   openssl rand -base64 32
   ```

4. Restart with `npm run dev`.

The key stays in `secrets/settings.env` on your machine only. It is never sent
to the browser and is gitignored, so it is never committed.

## Notes

- Synthetic data only. No real customer data, card numbers, or credentials.
- Secrets live in `secrets/settings.env` (owner-only, gitignored).
- See `CODE_NOTES.md` for a plain-language walkthrough of the code.

## Tests

```bash
npm test       # unit tests (vitest)
npm run smoke  # boots the server and runs an end-to-end check
```
