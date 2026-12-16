# austbanking demo

A demo banking support app, rebuilt from handwritten notes.

It is a read-only helper for a made-up bank ("AusBank"). It answers support
questions, works through sample cases, shows the evidence behind each answer,
hides sensitive text, and keeps an audit trail. It uses only synthetic data.
It never moves money, changes customer accounts, or touches real customer data. Operators can edit demo documents, track controls and record review decisions.

## Persistent threads

After installing dependencies and configuring the local settings below, run `bash scripts/threads.sh` and open [Threads](http://127.0.0.1:5173/threads.html). The [thread guide](harness/README.md) covers the pinned RadSim runtime, tmux, shared documents, read-only email, scheduling, handoffs and operator permissions. The regular banking desk remains available at the root URL.

## Working a case

The queue, agent and review open together on desktops at least 1220 pixels wide. Use Back to chat to focus on the conversation. Narrower displays start in chat and keep review one click away.

Start with Coach for a guided practice case. In Cases, choose **Analyse case**, open the sources on the reply and check the suggested steps against the evidence. **Trace** opens the run in Logs. Return with **Open case** to draft a handoff and record the review. On a phone, switch between Queue, Agent and Review.

Use Ctrl+K or ⌘K to find cases, pages and skills. Type `/` in chat to pick a skill with the arrow keys and Enter. Drafts and unfinished checklists stay with each case until you reload the page. Recording a decision saves it to the demo database.

### What the agent knows

The app supplies the local and connected models with the six approved articles in relevance order, the workspace guide, skills and workflow stages, read-only tool descriptions and case playbooks. The selected case determines which records and checks apply. Article lists show available references, not a claim that every answer used every article.

Try “Where do I find traces?”, “List skills”, “What tools are available?” and “Show me the playbooks”. These lookups work offline. For an offline article lookup, type its ID, for example `KB-SUP-001`. The model cannot see unsaved screen edits or operate a control merely because it knows how to explain it.

### Agent tools and human review

Try **Two matching card entries** and ask “Compare both fares. Did both settle?” Reply “Yes please” when offered a draft. Open **Trace** to inspect the individual checks. In **Review draft**, request “Make it shorter”, compare the suggested revision and verify both checks before signing. The agent cannot approve a decision, contact a customer or change an account.

**Handle this case** runs the automatic workflow. The offline demo uses fixed checks and draft templates. Eligible ChatGPT and OpenRouter turns can request case tools and use the results over up to five model turns. The optional local model can request the same reads by name. Ordinary skill selections apply to one turn. Explicit handoffs, restricted input and urgent cases stay local. An eligible automatic assessment can go to the configured provider before a draft is staged locally.

The tool list is fixed. Tools accept no case IDs, database queries or write instructions. Each read runs once per request and repeat calls reuse its result. Search Logs by tool name, including `inspect_records`, `reconcile_evidence`, `assess_risk`, `consult_guidance` and `stage_draft`. Times in the trace are measured from the start of the run.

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
- **Model** — Optional ChatGPT plan access or OpenRouter. A built-in offline mode runs the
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

## Learn the support role

On the first ordinary visit in a browser profile, **How to do this job** offers
seven practice steps. Run links and sign-in returns bypass the welcome screen.
Choose **Coach**, select **/coach** from the chat command list or type `/coach`
to resume. Pause saves the current step. Restarting a step resets its temporary
controls. The recap lists decisions to revisit and offers another attempt.

The lesson uses fixed synthetic examples with a practice trace and checklist.
It makes no model requests and saves no case decisions. Only the step, pause
state, missed topics and hint preference persist in browser storage. This demo
has no separate operator identities. Shared browser profiles share progress.

Choose **Work a case with hints** to continue in the normal demo, where the
configured provider and audit trail apply. Hints respond to analysis, failed
runs, evidence checks and handoffs. A new analysis requires a fresh evidence
check. Operators still make the final decision. Toggle hints in Settings.

## Work a case

Search Cases by reference, subject or priority. Select **Analyse case**, inspect
the evidence in Records and tick the two protocol checks. Resolve routine reviews
or record an escalation for urgent cases. Reopening keeps the previous decision
in the audit trail. Drafts and escalations stay in the demo. No messages are sent.
Rotate the trace and select a node to inspect its timestamp and routing decision.
The case trace shows the latest run in the current chat. Records and Analytics
use up to 100 recent audit entries. Analytics covers the latest 100 transactions
across all accounts, including pending and disputed entries.

## Investigate a run

Open **Logs → Needs attention** to see failed runs, offline fallbacks and runs
with no terminal event after three minutes. An interrupted label is a time-based
signal. It clears if a late completion arrives. The first page refreshes every
eight seconds while visible with Live enabled. Older pages stay still.

Search by case, command, provider, classification, knowledge ID, outcome code or
run ID. The event timeline and 3D nodes share a selection. Times are cumulative
milliseconds since the request began. Open the source links to read current
knowledge files. **Open case** restores the command without replaying the prompt.
**Copy trace link** works on the same local installation. After reconnecting
ChatGPT, choose **Return to trace** in Settings.

Export JSON for one run or match its run ID and event IDs in the local server
log. Exports contain case references, routing, classifications and evidence IDs.
Keep them private. They exclude prompts, responses, session IDs and credentials.
The run index covers new accepted agent requests. Older events without run IDs
remain in SQLite and appear in the recent audit list within its 100-event limit.

## Connect an eligible ChatGPT plan

Run the demo locally at http://127.0.0.1:5173 with the example offline setting
enabled. Choose **Settings → Sign in with ChatGPT** and approve plan access.
Use the same computer and browser for the callback. This single-user demo uses
[OpenAI public client registration](https://developers.openai.com/siwc/token-sharing-open-source)
and the Agents SDK with the first listed account model. It uses the Responses API
directly and grants no shell or Codex workspace tools. Authorisation is optional.

The access token stays in server memory for up to one hour. Sign in again on
expiry or restart. Disconnect clears the local session. Manage the grant in
ChatGPT settings. A host ID, issued client ID and subject persist in the ignored
owner-only file `secrets/plan.json`. Keep this installation private to one user.
The app sends screened prompts, recent history and synthetic context for eligible
runs. Detected restricted values, urgent cases, redaction and handoffs run locally.
Filtering is heuristic. Never use real data. The demo retains local SQLite history.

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
npm run smoke  # HTTP and WebSocket checks with disposable SQLite
npm run verify # same checks plus Lean 4.19.0 on PATH (see lean-toolchain)
```


For browser checks, stop the local demo to free ports 5173 and 8787. With Python Playwright installed, run `python -m playwright install chromium` and then `python scripts/check-workspace.py`. This starts temporary services with a disposable database and exercises the workspace and first-run coaching at three screen widths.

The verification script translates observed frames and review outcomes into
Lean examples checked against `verification/Workflow.lean`. The proofs cover
the abstract routing and review rules. They do not establish correctness of
arbitrary TypeScript executions or model answers. Provider tests simulate
OAuth, signed identity tokens and streamed responses without spending plan usage.

### Optional offline chat on Linux x64

For local conversations, install the CPU runtime under `~/.local/share/ausbank-chat` with
`npm install --prefix "$HOME/.local/share/ausbank-chat" --ignore-scripts node-llama-cpp@3.22.4 @node-llama-cpp/linux-x64@3.22.4`.
Save Qwen's Qwen2.5-1.5B-Instruct-GGUF Q4_K_M file there as `qwen.gguf`
(SHA-256 `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`).
Set `LOCAL_CHAT=true` alongside `ALLOW_MODEL_SIMULATION=true` in `secrets/settings.env` and restart the API.
With no connected provider, Ask uses the local model and case facts. Other skills retain their demo workflows.
The local model sees up to three recent turns in the same chat. It can make mistakes. Check statements
against the evidence before signing off. Use synthetic data only.
