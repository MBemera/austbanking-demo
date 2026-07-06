import type { AppDatabase } from "../models/database.js";
import type { BankDocument } from "../models/types.js";
import { buildContentHash, redactSensitiveText } from "../utils/security.js";
import {
  countDocumentRevisions,
  getBankDocument,
  insertAuditEvent,
  insertDocumentRevision,
  updateBankDocumentContent
} from "./repository.js";

// Human edits to synthetic bank documents follow the banking change-control policy:
// a reason is required, sensitive values are redacted before storage, the previous
// version is kept in an append-only revision table, and an audit event is written.
const operatorSessionId = "local-operator";

export type DocumentEditRequest = {
  documentId: string;
  body: string;
  summary?: string;
  reason: string;
};

export type DocumentEditResult =
  | { ok: true; document: BankDocument; redactions: string[]; revisionCount: number }
  | { ok: false; status: 404 | 400; error: string };

export function editBankDocument(database: AppDatabase, request: DocumentEditRequest): DocumentEditResult {
  const existingDocument = getBankDocument(database, request.documentId);

  if (!existingDocument) {
    return { ok: false, status: 404, error: "Document not found" };
  }

  const redactedBody = redactSensitiveText(request.body);
  const redactedSummary = redactSensitiveText(request.summary ?? existingDocument.summary);
  const redactedReason = redactSensitiveText(request.reason);
  const redactionLabels = [
    ...new Set(
      [...redactedBody.redactions, ...redactedSummary.redactions, ...redactedReason.redactions].map(
        (redaction) => redaction.label
      )
    )
  ];

  insertDocumentRevision(
    database,
    existingDocument.id,
    existingDocument.summary,
    existingDocument.body,
    redactedReason.redactedText
  );

  updateBankDocumentContent(
    database,
    existingDocument.id,
    redactedSummary.redactedText,
    redactedBody.redactedText,
    buildContentHash(redactedBody.redactedText)
  );

  insertAuditEvent(
    database,
    operatorSessionId,
    "document.edited",
    `${existingDocument.id} edited by local operator: ${redactedReason.redactedText}`,
    []
  );

  const updatedDocument = getBankDocument(database, existingDocument.id);

  if (!updatedDocument) {
    return { ok: false, status: 404, error: "Document not found after update" };
  }

  return {
    ok: true,
    document: updatedDocument,
    redactions: redactionLabels,
    revisionCount: countDocumentRevisions(database, existingDocument.id)
  };
}
