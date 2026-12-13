import type { AppDatabase } from "../../models/database.js";
import type { SupportCase } from "../../models/types.js";

const caseColumns = `id, title, channel, product_area AS productArea, severity,
  COALESCE((SELECT substr(event_type,8) FROM audit_events
    WHERE session_id=support_cases.id AND event_type IN ('review.resolved','review.escalated','review.reopened')
    ORDER BY rowid DESC LIMIT 1),status) AS status,
  summary, safe_evidence AS safeEvidence, account_id AS accountId, source_path AS sourcePath`;

// Synthetic support cases and their "related case" lookups.
export function upsertSupportCase(database: AppDatabase, supportCase: SupportCase): void {
  database
    .prepare(
      `INSERT OR REPLACE INTO support_cases
        (id, title, channel, product_area, severity, status, summary, safe_evidence, account_id, source_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      supportCase.id,
      supportCase.title,
      supportCase.channel,
      supportCase.productArea,
      supportCase.severity,
      supportCase.status,
      supportCase.summary,
      supportCase.safeEvidence,
      supportCase.accountId ?? null,
      supportCase.sourcePath
    );
}

export function listSupportCases(database: AppDatabase): SupportCase[] {
  return database
    .prepare(`SELECT ${caseColumns} FROM support_cases ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id`)
    .all() as SupportCase[];
}

export function getSupportCase(database: AppDatabase, caseId: string | undefined): SupportCase | undefined {
  if (!caseId) {
    return undefined;
  }

  return database
    .prepare(`SELECT ${caseColumns} FROM support_cases WHERE id = ?`)
    .get(caseId) as SupportCase | undefined;
}

export function listRelatedSupportCases(
  database: AppDatabase,
  supportCase: SupportCase | undefined,
  limit: number
): SupportCase[] {
  if (!supportCase) {
    return database
      .prepare(`SELECT ${caseColumns} FROM support_cases ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id LIMIT ?`)
      .all(limit) as SupportCase[];
  }

  return database
    .prepare(
      `SELECT ${caseColumns}
       FROM support_cases
       WHERE id != ? AND (product_area = ? OR severity = ?)
       ORDER BY product_area = ? DESC, severity DESC, id
       LIMIT ?`
    )
    .all(supportCase.id, supportCase.productArea, supportCase.severity, supportCase.productArea, limit) as SupportCase[];
}
