import { prepareNote, reviseNote } from "../lib/caseNote";
import { useState, useEffect } from "react";
import { ArrowUpRight, ShieldCheck, RotateCcw } from "lucide-react";
import type {
  AuditEvent,
  BootstrapData,
  SupportCase,
  SupportTask,
  SupportCaseSummary,
  Transaction
} from "../lib/types";

export function Review({
  item,
  note, edit, back, prepare, suggestion, clearSuggestion,
  busy,
  progress,
  record
}: {
  progress?: { checks: boolean[]; set: (checks: boolean[]) => void };
  record: (status: string, checks: boolean[]) => Promise<void>;
  item: SupportCase;
  note: string;
  prepare?: () => void;
  suggestion?: string;
  clearSuggestion?: () => void;
  edit: (text: string) => void;
  back: () => void;
  busy: boolean;
}) {
  const [local, setLocal] = useState<boolean[]>([]);
  const { checks, set } = progress ?? { checks: local, set: setLocal };
  const [saving, save] = useState(false);
  const [instruction, ask] = useState("");
  const [manualProposal, setManualProposal] = useState<string>();
  const proposal = suggestion ?? manualProposal;
  function suggest(value?: string) {
    clearSuggestion?.();
    setManualProposal(value);
  }
  const [error, warn] = useState("");
  const closed = ["escalated", "resolved"].includes(item.status);
  const p = item.protocol;
  if (!p) return null;
  return (
    <section className="panel review">
      <div className="between">
        <div className="kicker"><ShieldCheck size={16} />{closed ? "Signed off" : "Your review"}</div>
        <button className="backChat" onClick={back}>Back to chat</button>
      </div>
      <h2>{item.title}</h2>
      <p>{item.safeEvidence}</p>
      {closed ? (
        <div className="signedNote">{item.approval?.note ?? "Previously reviewed"}
          {item.approval && <small>Signed off {new Date(item.approval.signedAt).toLocaleString()}</small>}
        </div>
      ) : (
        <div className="noteEditor">
          <strong>Case note</strong>
          <textarea aria-label="Case note" placeholder="Write your note or let the agent prepare it…" maxLength={8000}
            value={note} disabled={busy || saving || proposal !== undefined}
            onChange={e => { edit(e.target.value); warn(""); }} />
          {!note.trim() ? <button className="solid" disabled={busy} onClick={prepare ?? (() => edit(prepareNote(item)))}>{busy ? "Checking records…" : "Handle this case"}</button>
          : proposal !== undefined ? (
            <div className="proposal">
              <strong>Suggested revision</strong>
              <p>{proposal}</p>
              <button className="solid" onClick={() => { edit(proposal); suggest(undefined); ask(""); }}>Use revision</button>
              <button onClick={() => { suggest(undefined); ask(""); }}>Keep original</button>
            </div>
          ) : (
            <form onSubmit={e => {
              e.preventDefault();
              const next = reviseNote(note, instruction, item);
              if (!next || next === note || next.length > 8000) {
                warn("Try “make it shorter”, “use bullets”, “add …” or “replace X with Y”. You can also edit the note directly.");
                return;
              }
              warn("");
              suggest(next);
            }}>
              <input aria-label="Ask for changes" maxLength={500} disabled={saving} value={instruction}
                onChange={e => { ask(e.target.value); warn(""); }} placeholder="Ask for changes, e.g. “Make it shorter”" />
              <button disabled={saving || !instruction.trim()}>Suggest edits</button>
            </form>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <strong>{p.urgent ? "Urgent referral" : "Review"} · {p.owner}</strong>
      {p.steps.map((step, i) => (
        <label key={step}>
          <input
            type="checkbox"
            disabled={saving || closed}
            checked={closed || !!checks[i]}
            onChange={() => set(p.steps.map((_, j) => (i === j ? !checks[i] : !!checks[j])))}
          />
          {step}
        </label>
      ))}
      <button
        className="solid"
        disabled={busy || saving || (!closed && (!note.trim() || note.length > 8000 || !!instruction.trim() || proposal !== undefined || checks.filter(Boolean).length !== p.steps.length))}
        onClick={async () => {
          save(true);
          try {
            await record(closed ? "reopened" : p.urgent ? "escalated" : "resolved", checks);
            if (closed && item.approval) edit(item.approval.note);
            warn("");
            set([]);
          } catch (err) {
            warn(err instanceof Error ? err.message : "Could not save your review.");
          } finally {
            save(false);
          }
        }}
      >
        {closed ? "Reopen review" : p.urgent ? "Sign off and escalate" : "Sign off and resolve"}
      </button>
      <small>
        {closed ? item.status : checks.filter(Boolean).length + " of " + p.steps.length + " reviewed"} · Demo only.
        Nothing sent.
      </small>
    </section>
  );
}

export function Trace({
  events,
  activeId,
  onSelect
}: {
  events: AuditEvent[];
  activeId?: string;
  onSelect?: (id: string) => void;
}) {
  const [angle, rotate] = useState(25),
    [selected, select] = useState("");
  const recent = events
    .filter((e) => e.runId === events[0]?.runId)
    .slice(0, 6)
    .reverse();
  const active = recent.find((e) => e.id === (activeId ?? selected)) ?? recent.at(-1);
  if (!active)
    return (
      <section className="panel review">
        <h2>Run trace</h2>
        <p>Analyse a case to see the checks and routing decisions here.</p>
      </section>
    );
  return (
    <section className="panel review trace">
      <div className="line">
        <h2>Run trace</h2>
        <button aria-label="Reset rotation" onClick={() => rotate(25)}>
          <RotateCcw size={15} />
        </button>
      </div>
      <div className="stage">
        <div className="space" style={{ transform: "rotateX(-16deg) rotateY(" + angle + "deg)" }}>
          {recent.map((e, i) => {
            const phi = i * 1.25,
              x = Math.sin(phi) * 65,
              z = Math.cos(phi) * 65,
              y = (i - (recent.length - 1) / 2) * Math.min(61, 145 / Math.max(1, recent.length - 1));
            const prev = (i - 1) * 1.25,
              dx = Math.sin(prev) * 65 - x,
              dz = Math.cos(prev) * 65 - z,
              dy = -Math.min(61, 145 / Math.max(1, recent.length - 1));
            const len = Math.hypot(dx, dy, dz);
            return (
              <div key={e.id} style={{ transform: "translate3d(" + x + "px," + y + "px," + z + "px)" }}>
                {i > 0 && (
                  <i
                    style={{
                      width: len,
                      transform: "rotateY(" + Math.atan2(-dz, dx) + "rad) rotateZ(" + Math.asin(dy / len) + "rad)"
                    }}
                  />
                )}
                <button
                  aria-label={e.summary}
                  aria-pressed={active.id === e.id}
                  onClick={() => (onSelect ?? select)(e.id)}
                  style={{ transform: "rotateY(" + -angle + "deg) rotateX(16deg)" }}
                >
                  {i + 1}
                </button>
              </div>
            );
          })}
        </div>
      </div>
      <input
        aria-label="Rotate trace"
        type="range"
        min="-180"
        max="180"
        value={angle}
        onChange={(e) => rotate(+e.target.value)}
      />
      <strong>
        {active.eventType.replace("agent.", "")} · {new Date(active.createdAt).toLocaleTimeString("en-AU")}
      </strong>
      <p>{active.summary}</p>
      <small>{active.articleIds.split(",").join(" · ")}</small>
    </section>
  );
}

export function Analytics({
  inspect,
  data,
  tasks,
  events,
  open
}: {
  data: BootstrapData;
  tasks: SupportTask[];
  events: AuditEvent[];
  inspect: () => void;
  open: (c: SupportCaseSummary) => void;
}) {
  const [rows, set] = useState<Transaction[]>(),
    [severity, filter] = useState("all");
  useEffect(() => {
    fetch("/api/banking?limit=100")
      .then((r) => r.json())
      .then((d) => set(d.transactions))
      .catch(() => set([]));
  }, []);
  const list = data.cases.filter((c) => severity === "all" || c.severity === severity);
  const counts = new Map<string, number>();
  for (const row of rows ?? []) counts.set(row.rail, 1 + (counts.get(row.rail) ?? 0));
  return (
    <div className="report">
      <div className="line">
        <h1>Operations overview</h1>
        <button onClick={inspect}>Inspect runs →</button>
      </div>
      <p>All synthetic cases and controls · Latest {events.length} audit events</p>
      <div className="stats">
        {[
          [
            "High priority open",
            data.cases.filter((c) => c.severity === "high" && !["resolved", "escalated"].includes(c.status)).length
          ],
          ["Open controls", tasks.filter((t) => t.status !== "done").length],
          ["Runs completed", events.filter((e) => e.eventType === "agent.completed").length],
          ["Failed runs", events.filter((e) => e.eventType === "agent.failed").length]
        ].map(([n, v]) => (
          <section className="panel review" key={n}>
            {n}
            <h1>{v}</h1>
          </section>
        ))}
      </div>
      <div className="split">
        <section className="panel review">
          <div className="line">
            <h2>Case queue · {list.length}</h2>
            <select aria-label="Filter priority" value={severity} onChange={(e) => filter(e.target.value)}>
              {["all", "high", "medium", "low"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          {list.map((c) => (
            <button className="case-row" key={c.id} onClick={() => open(c)}>
              <span className={"severity " + c.severity} />
              {c.title} · {c.status}
              <ArrowUpRight size={14} />
            </button>
          ))}
        </section>
        <section className="panel review">
          <h2>Transaction mix</h2>
          <p>{rows?.length ?? "Loading"} records · Up to 100 latest entries, all statuses</p>
          {[...counts]
            .sort((a, b) => b[1] - a[1])
            .map(([rail, count]) => (
              <div key={rail}>
                <div className="line">
                  {rail}
                  <b>{count}</b>
                </div>
                <meter min="0" max={rows?.length} value={count} />
              </div>
            ))}
        </section>
      </div>
    </div>
  );
}

export function Settings({
  hints,
  toggleHints,
  coach,
  back,
  data,
  model,
  compact,
  toggle
}: {
  data: BootstrapData;
  model: string;
  compact: boolean;
  hints: boolean;
  toggleHints: () => void;
  coach: () => void;
  back?: () => void;
  toggle: () => void;
}) {
  const [error, set] = useState(
    location.search.includes("plan=failed") ? "Plan access was not granted. Check eligibility and retry." : ""
  );
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (model)
      fetch("/api/plan")
        .then((r) => r.json())
        .then((d) => setExpired(!d.connected))
        .catch(() => set("Unable to check plan access."));
  }, [model]);
  async function connect() {
    try {
      const response = await fetch("/api/plan/" + (model && !expired ? "disconnect" : "start"), {
        method: "POST",
        headers: { "X-AusBank": "plan" }
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      location.assign(result.url ?? "/");
    } catch {
      set("Open the app at http://127.0.0.1:5173 and try again.");
    }
  }
  return (
    <div className="report">
      <div className="line">
        <h1>Settings</h1>
        {back && <button onClick={back}>Return to trace →</button>}
      </div>
      <div className="split">
        <section className="panel review">
          <h2>{model ? "ChatGPT · " + model : "ChatGPT plan"}</h2>
          <p>
            Connect an eligible plan to send screened questions, conversation history and synthetic evidence to
            OpenAI. Usage counts towards your plan. Sensitive prompts and urgent cases stay local.
          </p>
          <button className="solid" onClick={connect}>
            {expired ? "Reconnect ChatGPT" : model ? "Disconnect" : "Sign in with ChatGPT"}
          </button>
          {error && <p role="alert">{error}</p>}
          <small>
            Session lasts up to one hour. Disconnecting returns to{" "}
            {data.model.simulation ? "offline mode" : "OpenRouter"}.
          </small>
        </section>
        <section className="panel review">
          <h2>Workspace</h2>
          <button className="link" onClick={coach}>
            How to do this job
          </button>
          <label>
            <input type="checkbox" checked={hints} onChange={toggleHints} />
            Show coach hints while working cases
          </label>
          <label>
            <input type="checkbox" checked={compact} onChange={toggle} />
            Compact case list
          </label>
          <p>Default provider · {data.model.simulation ? (data.model.localChat ? "Local chat" : "Offline simulation") : data.model.name}</p>
          <p>Local bridge · {data.security.bridge}</p>
          <p>Demo only. Use synthetic data. Agents cannot change accounts or send payments.</p>
        </section>
      </div>
    </div>
  );
}
