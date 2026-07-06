import type { DocumentEditResponse } from "./api";
import type { InfoDialogContent } from "../components/InfoDialog";
import type { BankDocument, Skill, SourceFile, SupportCase } from "./types";

// Pure builders that turn a domain record into popup content for InfoDialog.
export function buildCaseInfo(supportCase: SupportCase): InfoDialogContent {
  return {
    title: `${supportCase.id}: ${supportCase.title}`,
    description:
      "This selects a synthetic support case and loads its linked accounts, transactions, documents and safe evidence for read-only diagnosis.",
    details: [
      `Product area: ${supportCase.productArea}`,
      `Severity: ${supportCase.severity}`,
      `Status: ${supportCase.status}`,
      "The copilot can inspect the selected context, but it cannot move money or change customer data."
    ]
  };
}

export function buildDocumentInfo(
  document: BankDocument,
  onSaveEdit: (documentId: string, body: string, reason: string) => Promise<void>
): InfoDialogContent {
  return {
    body: document.body,
    bodyLabel: "Database record body",
    title: `DB record: ${document.title}`,
    description:
      "This is the selected synthetic banking document loaded from the local SQLite database. You can edit it under banking change-control rules.",
    details: [
      `Reference: ${document.reference}`,
      `Sensitivity: ${document.sensitivity}`,
      document.locallyEdited === 1
        ? "This record contains local operator edits (original kept in revision history)."
        : "This record matches the seeded source file."
    ],
    edit: {
      initialBody: document.body,
      policyNote:
        "Policy: edits are redacted for sensitive values, the previous version is kept in an append-only revision history, and the change is written to the audit trail.",
      onSave: (body, reason) => onSaveEdit(document.id, body, reason)
    }
  };
}

export function buildEditSavedInfo(result: DocumentEditResponse): InfoDialogContent {
  return {
    body: result.document.body,
    bodyLabel: "Saved record body",
    title: `Edit saved: ${result.document.title}`,
    description: "The record was updated in the local database under banking change-control rules.",
    details: [
      result.redactions.length > 0
        ? `Sensitive values were redacted before saving: ${result.redactions.join(", ")}`
        : "No sensitive values needed redaction.",
      `Revision history now holds ${result.revisionCount} previous version(s).`,
      "An audit event was recorded for this change."
    ]
  };
}

export function buildHowItWorksInfo(): InfoDialogContent {
  return {
    title: "How this works",
    description:
      "This is a read-only support copilot. You choose a case, choose a skill, then send a prompt. The server redacts sensitive text, gathers approved local evidence and streams a plain-language answer back into the chat.",
    details: [
      "Case Queue selects the synthetic support case and filters the local banking data.",
      "Press Enter to send a chat message (Shift+Enter adds a new line); the command dropdown or typed /commands choose the workflow.",
      "AusBank Data and Evidence show the local records and knowledge used for the answer - click any evidence card to read it.",
      "Open DB record lets you read and edit the stored record; edits are redacted, revisioned and audited.",
      "Control Tasks tracks compliance work: set To do / Doing / Done, or open a task and ask the copilot about it."
    ]
  };
}

export function buildSkillInfo(skill: Skill): InfoDialogContent {
  return {
    title: `${skill.command} ${skill.name}`,
    description: skill.description,
    details: [
      `Risk level: ${skill.riskLevel}`,
      "This skill changes how the next copilot prompt is handled.",
      "It remains read-only and must use approved evidence for operational claims."
    ]
  };
}

export function buildSourceInfo(sourceFile: SourceFile): InfoDialogContent {
  return {
    body: sourceFile.content,
    bodyLabel: "Source file content",
    title: "Open source file",
    description:
      "This opens the cleanroom source file behind the selected case, evidence article, account, transaction or document.",
    details: [
      `Path: ${sourceFile.path}`,
      `Size: ${sourceFile.sizeBytes} bytes`,
      "The server only serves allowed local knowledge paths.",
      "This popup shows the exact readable file content."
    ]
  };
}
