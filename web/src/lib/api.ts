import type { BankDocument, BankingData, BootstrapData, SourceFile, SupportCase, SupportTask } from "./types";

export async function fetchBootstrapData(): Promise<BootstrapData> {
  const response = await fetch("/api/bootstrap");

  if (!response.ok) {
    throw new Error("Failed to load bootstrap data");
  }

  return (await response.json()) as BootstrapData;
}

export async function fetchClientToken(): Promise<string> {
  const response = await fetch("/api/client-token");

  if (!response.ok) {
    throw new Error("Failed to create client token");
  }

  const data = (await response.json()) as { token: string };
  return data.token;
}

export async function fetchBankingData(filters: {
  accountId?: string;
  caseId?: string;
  query?: string;
}): Promise<BankingData> {
  const url = new URL("/api/banking", window.location.origin);

  appendQueryParam(url, "accountId", filters.accountId);
  appendQueryParam(url, "caseId", filters.caseId);
  appendQueryParam(url, "query", filters.query);

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("Failed to query banking data");
  }

  return (await response.json()) as BankingData;
}

export async function fetchSupportCase(caseId: string): Promise<SupportCase> {
  const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}`);

  if (!response.ok) {
    throw new Error("Failed to open support case");
  }

  return (await response.json()) as SupportCase;
}

export async function fetchBankDocument(documentId: string): Promise<BankDocument> {
  const response = await fetch(`/api/banking/documents/${encodeURIComponent(documentId)}`);

  if (!response.ok) {
    throw new Error("Failed to open bank document");
  }

  return (await response.json()) as BankDocument;
}

export type DocumentEditResponse = {
  document: BankDocument;
  redactions: string[];
  revisionCount: number;
};

export async function updateBankDocument(
  documentId: string,
  edit: { body: string; reason: string; summary?: string }
): Promise<DocumentEditResponse> {
  const response = await fetch(`/api/banking/documents/${encodeURIComponent(documentId)}`, {
    body: JSON.stringify(edit),
    headers: { "Content-Type": "application/json" },
    method: "PUT"
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "Failed to save document edit");
  }

  return (await response.json()) as DocumentEditResponse;
}

export async function fetchSourceFile(sourcePath: string): Promise<SourceFile> {
  const url = new URL("/api/source-file", window.location.origin);
  url.searchParams.set("path", sourcePath);

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("Failed to open source file");
  }

  return (await response.json()) as SourceFile;
}

export async function updateTaskStatus(taskId: string, status: SupportTask["status"]): Promise<SupportTask[]> {
  const response = await fetch(`/api/tasks/${taskId}/status`, {
    body: JSON.stringify({ status }),
    headers: { "Content-Type": "application/json" },
    method: "POST"
  });

  if (!response.ok) {
    throw new Error("Failed to update task status");
  }

  const data = (await response.json()) as { tasks: SupportTask[] };
  return data.tasks;
}

function appendQueryParam(url: URL, name: string, value: string | undefined): void {
  if (!value?.trim()) {
    return;
  }

  url.searchParams.set(name, value.trim());
}
