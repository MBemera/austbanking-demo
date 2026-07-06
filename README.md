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

## Quick start

```bash
npm install
npm run secure-settings   # creates secrets/settings.env (offline mode works with no key)
npm run seed              # loads the synthetic sample data
npm run dev               # open the local URL it prints
```

## Notes

- Synthetic data only. No real customer data, card numbers, or credentials.
- Secrets live in `secrets/settings.env` (owner-only, gitignored).
- See `CODE_NOTES.md` for a plain-language walkthrough of the code.

## Tests

```bash
npm test       # unit tests (vitest)
npm run smoke  # boots the server and runs an end-to-end check
```
