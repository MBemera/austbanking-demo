import { useEffect, useState, useRef } from "react";
import { Search, ArrowUpRight } from "lucide-react";
export type Shortcut = { label: string; group: string; go: () => void };
export function QuickFind({ items, close }: { items: Shortcut[]; close: () => void }) {
  const [query, set] = useState(""),
    [index, pick] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const hits = items.filter((x) => (x.label + " " + x.group).toLowerCase().includes(query.trim().toLowerCase()));
  function activate(item?: Shortcut) {
    if (!item) return;
    close();
    item.go();
  }
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector("input")?.focus();
    return () => d.close();
  }, []);
  useEffect(() => {
    ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  return (
    <dialog
      ref={ref}
      aria-label="Quick actions"
      className="quickFind"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <label>
          <Search size={20} />
          <input
            aria-label="Find an action or case"
            role="combobox"
            aria-controls="choices"
            aria-expanded="true"
            aria-activedescendant={hits.length ? "choice-" + index : undefined}
            placeholder="Find a case, skill or page…"
            value={query}
            onChange={(e) => {
              set(e.target.value);
              pick(0);
            }}
            onKeyDown={(e) => {
              if (!hits.length) return;
              if (e.key === "Enter") {
                e.preventDefault();
                activate(hits[index]);
              }
              if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                e.preventDefault();
                pick((index + (e.key === "ArrowUp" ? -1 : 1) + hits.length) % hits.length);
              }
            }}
          />
          <button onClick={close}>Esc</button>
        </label>
        <div role="listbox" id="choices">
          {hits.map((item, i) => (
            <button
              id={"choice-" + i}
              role="option"
              key={item.group + item.label}
              aria-selected={i === index}
              onClick={() => activate(item)}
            >
              <span>{item.label}</span>
              <small>{item.group}</small>
              <ArrowUpRight size={14} />
            </button>
          ))}
          {!hits.length && <p>No results. Try a case number or /risk.</p>}
        </div>
      </div>
    </dialog>
  );
}
