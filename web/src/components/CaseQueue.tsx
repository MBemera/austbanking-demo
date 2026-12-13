import { FileJson, MessagesSquare } from "lucide-react";
import type { SupportCase, SupportCaseSummary } from "../lib/types";

type CaseQueueProps = {
  cases: SupportCaseSummary[];
  selectedCase?: SupportCase;
  onSelectCase: (supportCase: SupportCaseSummary) => void;
  onSelectGeneral: () => void;
  onOpenSourcePath: (sourcePath: string) => Promise<void>;
};

export function CaseQueue({
  cases,
  selectedCase,
  onOpenSourcePath,
  onSelectCase,
  onSelectGeneral
}: CaseQueueProps) {
  return (
    <section className="panel case-panel">
      <div className="panel-heading">
        <h2>Case Queue</h2>
        <span>{cases.length}</span>
      </div>

      <div className="case-list">
        <button
          className={selectedCase ? "case-row general" : "case-row general selected"}
          onClick={onSelectGeneral}
          type="button"
        >
          <MessagesSquare size={16} />
          <span className="case-body">
            <strong>General business Q&amp;A</strong>
            <small>Ask about AusBank without a case</small>
          </span>
        </button>

        {cases.map((supportCase) => (
          <button
            className={supportCase.id === selectedCase?.id ? "case-row selected" : "case-row"}
            key={supportCase.id}
            onClick={() => onSelectCase(supportCase)}
            type="button"
          >
            <span className={`severity ${supportCase.severity}`} aria-label={`${supportCase.severity} severity`} />
            <span className="case-body">
              <strong>{supportCase.id}</strong>
              <small>{supportCase.title}</small>
              {["resolved", "escalated"].includes(supportCase.status) && <strong>✓ {supportCase.status}</strong>}
            </span>
          </button>
        ))}
      </div>

      {!selectedCase && (
        <article className="case-detail general-detail">
          <h3>General business Q&amp;A</h3>
          <p>
            No case selected. Ask the copilot about AusBank products, payments, controls or its synthetic company
            profile and earnings. It declines anything outside AusBank banking.
          </p>
        </article>
      )}

      {selectedCase && (
        <article className="case-detail">
          <h3>{selectedCase.title}</h3>
          <p>{selectedCase.summary}</p>
          <dl>
            <div>
              <dt>Channel</dt>
              <dd>{selectedCase.channel}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{selectedCase.status}</dd>
            </div>
            <div>
              <dt>Account</dt>
              <dd>{selectedCase.accountId ?? "Not linked"}</dd>
            </div>
          </dl>
          <p className="safe-evidence">{selectedCase.safeEvidence}</p>
          <button
            className="source-button"
            onClick={() => onOpenSourcePath(selectedCase.sourcePath)}
            type="button"
          >
            <FileJson size={15} />
            {selectedCase.sourcePath}
          </button>
        </article>
      )}
    </section>
  );
}
