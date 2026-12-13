import { useState } from "react";
import { Search, MessagesSquare, CheckCheck, ArrowUpRight } from "lucide-react";
import type { SupportCase, SupportCaseSummary } from "../lib/types";
type Props = {
  cases: SupportCaseSummary[];
  selectedCase?: SupportCase;
  onSelectCase: (c: SupportCaseSummary) => void;
  onSelectGeneral: () => void;
  query: string;
  search: (s: string) => void;
};
export function CaseQueue({ cases, selectedCase, onSelectCase, onSelectGeneral, query, search }: Props) {
  const [filter, set] = useState("All");
  const closed = (c: SupportCaseSummary) => ["resolved", "escalated"].includes(c.status);
  const filtered = cases.filter(
    (c) =>
      Object.values(c).join(" ").toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "All" || (filter === "Urgent" ? c.severity === "high" && !closed(c) : closed(c)))
  );
  return (
    <aside className="queue">
      <div className="queueHead">
        <div className="between">
          <h2>
            Case queue <small>{cases.filter((c) => !closed(c)).length} open</small>
          </h2>
        </div>
        <label className="findBox">
          <Search size={16} />
          <input
            type="search"
            aria-label="Find a case"
            placeholder="Search cases"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="queueFilter">
          {["All", "Urgent", "Reviewed"].map((f) => (
            <button aria-pressed={filter === f} key={f} onClick={() => set(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="caseScroll">
        {filtered.map((c) => (
          <button
            key={c.id}
            className="ticket"
            aria-current={c.id === selectedCase?.id}
            onClick={() => onSelectCase(c)}
          >
            <span className="between">
              <small>{c.id}</small>
              <span className={"priority " + (closed(c) ? "closed" : c.severity)}>
                {closed(c) ? <CheckCheck size={13} /> : <i />}
                {closed(c) ? c.status : c.severity}
              </span>
            </span>
            <strong>{c.title}</strong>
          </button>
        ))}
        {!filtered.length && (
          <div className="noMatches">
            No matching cases.
            <button
              onClick={() => {
                search("");
                set("All");
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
      <button className="generalChat" aria-current={!selectedCase} onClick={onSelectGeneral}>
        <MessagesSquare size={17} />
        General business Q&amp;A
        <ArrowUpRight size={15} />
      </button>
    </aside>
  );
}
