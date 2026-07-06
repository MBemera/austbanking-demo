import { History } from "lucide-react";
import type { AuditEvent } from "../lib/types";

type AuditTrailProps = {
  auditEvents: AuditEvent[];
};

export function AuditTrail({ auditEvents }: AuditTrailProps) {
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
            </article>
          ))
        )}
      </div>
    </section>
  );
}
