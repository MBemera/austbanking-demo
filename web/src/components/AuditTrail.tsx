import { History } from "lucide-react";
import type { AuditEvent } from "../lib/types";

type AuditTrailProps = {
  auditEvents: AuditEvent[];
  inspect: (id: string) => void;
};

export function AuditTrail({ auditEvents, inspect }: AuditTrailProps) {
  return (
    <section className="panel audit-panel">
      <div className="panel-heading">
        <h2>Audit Trail</h2>
        <History size={17} />
      </div>

      <div className="audit-list">
        {auditEvents.length === 0 ? (
          <p className="muted">No agent events yet.</p>
        ) : (
          auditEvents.map((event, index) => (
            <article className="audit-row" key={`${event.id}-${index}`}>
              <span>{event.eventType}</span>
              <p>{event.summary}</p>
              <small>{new Date(event.createdAt).toLocaleString()}</small>
              {event.runId && (
                <button className="link" onClick={() => inspect(event.runId!)}>
                  Trace {event.runId.slice(0, 8)} →
                </button>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}
