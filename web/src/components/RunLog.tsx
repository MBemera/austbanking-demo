import { useEffect, useRef, useState } from "react";
import { Activity, ArrowUpRight, Copy, Download, RefreshCw, Search } from "lucide-react";
import type { AuditEvent, BootstrapData } from "../lib/types";
import { Trace } from "./Workbench";
import "./runLog.css";

type Run = {
  runId: string;
  caseRef: string;
  command: string;
  route: string;
  startedAt: string;
  elapsedMs: number | null;
  state: string;
  code: string | null;
  classification: string;
};
type Page = { counts: Record<string, number>; runs: Run[]; next: number | null };
type Props = {
  data: BootstrapData;
  initial: string;
  open: (ref: string, command: string) => void;
  settings: (id: string) => void;
  source: (path: string) => void;
};
const names: Record<string, string> = {
  all: "All runs",
  attention: "Needs attention",
  failed: "Failed",
  fallback: "Fallback",
  running: "Running",
  completed: "Completed",
  interrupted: "Interrupted"
};
const time = (iso: string) =>
  new Date(iso).toLocaleString("en-AU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
const ms = (n: number | null) => (n === null ? "—" : n < 1000 ? n + " ms" : (n / 1000).toFixed(2) + " s");
const advice: Record<string, string> = {
  session_expired: "ChatGPT is disconnected. Sign in again in Settings, then return to the case.",
  timeout: "The model took too long. Check connectivity and retry with a shorter question.",
  provider_error: "No usable answer came back. Check provider access in Settings before retrying.",
  offline_fallback:
    "The provider failed. This answer came from the offline simulation. Verify the evidence before relying on it.",
  interrupted:
    "No final event arrived within three minutes. Check the server log using the run ID before retrying."
};
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const r = await fetch(path, { signal });
  if (!r.ok) throw Error();
  return r.json();
}

export function RunLog({ data, initial, open, settings, source }: Props) {
  const [query, setQuery] = useState(initial),
    [state, setState] = useState("all"),
    [hours, setHours] = useState("0");
  const [cursors, move] = useState<number[]>([]),
    [page, setPage] = useState<Page>(),
    [selected, select] = useState("");
  const [live, toggle] = useState(true),
    [tick, refresh] = useState(0),
    [failed, fail] = useState(false);
  const details = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams({ state, hours, search: query });
  if (cursors.length) params.set("before", String(cursors.at(-1)));
  const url = "/api/runs?" + params;
  function reset() {
    move([]);
    select("");
    setPage(undefined);
    refresh((n) => n + 1);
    if (location.hash) history.replaceState(null, "", location.pathname);
  }
  function clear() {
    reset();
    setQuery("");
    setState("all");
    setHours("0");
  }
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        read<Page>(url, controller.signal)
          .then((result) => {
            setPage(result);
            fail(false);
          })
          .catch(() => {
            if (!controller.signal.aborted) fail(true);
          }),
      180
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [url, tick]);
  useEffect(() => {
    if (!live || cursors.length) return;
    const timer = setInterval(() => {
      if (!document.hidden) refresh((n) => n + 1);
    }, 8000);
    return () => clearInterval(timer);
  }, [live, cursors.length]);
  const current = page?.runs.find((r) => r.runId === selected) ?? page?.runs[0];
  useEffect(() => {
    if (details.current) details.current.scrollTop = 0;
  }, [current?.runId]);
  const counts = page?.counts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const attention = (counts.failed ?? 0) + (counts.interrupted ?? 0) + (counts.fallback ?? 0);
  return (
    <div className="logbook">
      <div className="line">
        <h1>Logs &amp; traces</h1>
        <div className="logActions">
          <label>
            <input type="checkbox" checked={live} onChange={() => toggle(!live)} />
            Live
          </label>
          <button className="link" onClick={() => refresh((n) => n + 1)}>
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>
      </div>
      <div className="tools">
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="Search runs"
            maxLength={100}
            placeholder="Case, run ID, command, source or provider"
            value={query}
            onChange={(e) => {
              reset();
              setQuery(e.target.value);
            }}
          />
        </label>
        <select
          aria-label="Run outcome"
          value={state}
          onChange={(e) => {
            reset();
            setState(e.target.value);
          }}
        >
          {Object.entries(names).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="Time range"
          value={hours}
          onChange={(e) => {
            reset();
            setHours(e.target.value);
          }}
        >
          <option value="0">All time</option>
          <option value="1">Past hour</option>
          <option value="24">Past day</option>
          <option value="168">Past week</option>
        </select>
        <button className="link" onClick={clear}>
          Clear filters
        </button>
      </div>
      {failed && <p role="alert">Could not refresh runs. Check the local server and try again.</p>}
      <div className="logGrid">
        <section className="panel runIndex">
          <div className="line">
            <button
              aria-pressed={state === "all"}
              onClick={() => {
                reset();
                setState("all");
              }}
            >
              All · {total}
            </button>
            <button
              aria-pressed={state === "attention"}
              onClick={() => {
                reset();
                setState("attention");
              }}
            >
              Needs attention · {attention}
            </button>
          </div>
          <div className="runRows" key={url}>
            {!page ? (
              <p>{failed ? "No data available" : "Loading runs…"}</p>
            ) : page.runs.length === 0 ? (
              <p>
                {query || hours !== "0" || state !== "all"
                  ? "No matching runs. Clear filters to see more."
                  : "Run a command from Cases to start recording traces."}
              </p>
            ) : (
              page.runs.map((r) => (
                <button
                  key={r.runId}
                  aria-current={current?.runId === r.runId}
                  className="runRow"
                  onClick={() => {
                    select(r.runId);
                    if (innerWidth < 800) details.current?.scrollIntoView({ block: "start" });
                  }}
                >
                  <span className="line">
                    <b>
                      {r.caseRef} {r.command}
                    </b>
                    <strong className={"outcome " + r.state}>{names[r.state]}</strong>
                  </span>
                  <span className="line">
                    {r.route}
                    <span>{ms(r.elapsedMs)}</span>
                  </span>
                  <small>
                    {time(r.startedAt)} · {r.runId.slice(0, 8)}
                  </small>
                </button>
              ))
            )}
          </div>
          <div className="line">
            <button
              disabled={!cursors.length}
              onClick={() => {
                select("");
                move((c) => c.slice(0, -1));
              }}
            >
              ← Newer
            </button>
            <small>Page {cursors.length + 1}</small>
            <button
              disabled={!page?.next}
              onClick={() => {
                if (page?.next) {
                  select("");
                  move((c) => [...c, page.next!]);
                }
              }}
            >
              Older →
            </button>
          </div>
        </section>
        <div ref={details} className="runDetails">
          {current ? (
            <RunDetails
              key={current.runId}
              run={current}
              data={data}
              open={open}
              source={source}
              settings={settings}
              tick={tick}
            />
          ) : (
            <div className="panel review">
              <Activity />
              <h2>Run details</h2>
              <p>Select a run to inspect its events and sources.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
function RunDetails({
  run,
  data,
  open,
  source,
  settings,
  tick
}: Omit<Props, "initial"> & { run: Run; tick: number }) {
  const [events, set] = useState<AuditEvent[]>([]),
    [error, fail] = useState(false),
    [active, focus] = useState(""),
    [copied, copy] = useState("");
  const [link, linked] = useState("Copy trace link");
  const reload = run.state === "running" || error ? tick : 0;
  useEffect(() => {
    const ctl = new AbortController();
    read<AuditEvent[]>("/api/runs/" + run.runId, ctl.signal)
      .then((d) => {
        set(d);
        fail(false);
      })
      .catch(() => {
        if (!ctl.signal.aborted) fail(true);
      });
    return () => ctl.abort();
  }, [run.runId, run.state, reload]);
  const note = advice[run.code ?? run.state];
  const item = data.cases.find((c) => c.id === run.caseRef);
  const articles = events[0]?.articleIds.split(",").filter(Boolean) ?? [];
  function download() {
    const blob = new Blob([JSON.stringify({ run, events: [...events].reverse() }, null, 2)], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "ausbank-" + run.runId + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="panel review logDetail">
      <div className="line">
        <div>
          <div className="kicker">
            {run.caseRef} · {run.command}
          </div>
          <h1>{item?.title ?? "General support"}</h1>
        </div>
        <strong className={"outcome " + run.state}>{names[run.state]}</strong>
      </div>
      <p>
        {time(run.startedAt)} · {run.route} · {run.classification} · {ms(run.elapsedMs)}
      </p>
      {note && (
        <div className="diagnosis">
          <strong>Next step</strong>
          <p>{note}</p>
          <button className="link" onClick={() => settings(run.runId)}>
            Open settings
          </button>
        </div>
      )}
      <div className="logActions">
        <button
          className="solid"
          disabled={!item && run.caseRef !== "General"}
          onClick={() => open(run.caseRef, run.command)}
        >
          {item ? "Open case" : "Open chat"}
          <ArrowUpRight size={15} />
        </button>
        <button
          className="link"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(run.runId);
              copy("ID copied");
            } catch {
              copy("Select ID below");
            }
          }}
        >
          <Copy size={14} />
          {copied || "Copy run ID"}
        </button>
        <button
          className="link"
          onClick={async () => {
            const href = location.origin + "/#run=" + run.runId;
            try {
              await navigator.clipboard.writeText(href);
              linked("Link copied");
            } catch {
              window.prompt("Local trace link", href);
            }
          }}
        >
          {link}
        </button>
        <button disabled={!events.length} className="link" onClick={download}>
          <Download size={14} />
          Export JSON
        </button>
      </div>
      <code>{run.runId}</code>
      {error ? (
        <p role="alert">Trace unavailable. Refresh to retry.</p>
      ) : (
        events.length > 0 && (
          <div className="logPair">
            <div className="steps">
              <h2>Event timeline</h2>
              {[...events].reverse().map((event, i) => (
                <button
                  key={event.id}
                  aria-pressed={(active || events[0].id) === event.id}
                  onClick={() => focus(event.id)}
                >
                  <span className="line">
                    <b>
                      {i + 1}. {event.eventType.slice(6).replace(/^tool\./,"").replaceAll("_"," ")}
                    </b>
                    <small>+{ms(event.elapsedMs ?? 0)}</small>
                  </span>
                  {event.summary}
                </button>
              ))}
              <h2>Sources</h2>
              <div className="logActions">
                {articles.map((id) => {
                  const sourcePath = data.articles.find((a) => a.id === id)?.sourcePath;
                  return (
                    <button
                      key={id}
                      className="link"
                      disabled={!sourcePath}
                      onClick={() => sourcePath && source(sourcePath)}
                    >
                      {id}
                    </button>
                  );
                })}
                {!articles.length && "None recorded"}
              </div>
            </div>
            <Trace events={events} activeId={active} onSelect={focus} />
          </div>
        )
      )}
    </section>
  );
}
