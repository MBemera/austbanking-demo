export type Skill = {
  id: string;
  command: string;
  name: string;
  description: string;
  riskLevel: "low" | "medium" | "high";
  systemPrompt: string;
};

export type WorkflowStep = {
  id: string;
  skillId: string;
  position: number;
  title: string;
  instruction: string;
};

export type KnowledgeArticle = {
  id: string;
  title: string;
  domain: string;
  summary: string;
  body: string;
  sourceList: string;
  sensitivity: "public" | "internal";
  contentHash: string;
  updatedAt: string;
  sourcePath: string;
};

export type SupportCase = {
  id: string;
  title: string;
  channel: string;
  productArea: string;
  severity: "low" | "medium" | "high";
  status: string;
  summary: string;
  safeEvidence: string;
  accountId?: string;
  sourcePath: string;
};

export type Account = {
  id: string;
  bank: string;
  product: string;
  displayName: string;
  maskedNumber: string;
  status: string;
  sourcePath: string;
};

export type Transaction = {
  id: string;
  bank: string;
  accountId: string;
  caseId?: string;
  postedAt: string;
  direction: "credit" | "debit";
  amountCents: number;
  currency: string;
  rail: string;
  counterparty: string;
  description: string;
  status: string;
  sourcePath: string;
};

export type BankDocument = {
  id: string;
  bank: string;
  accountId?: string;
  caseId?: string;
  docType: string;
  title: string;
  reference: string;
  issuedAt: string;
  summary: string;
  body: string;
  sensitivity: "public" | "internal" | "confidential";
  contentHash: string;
  sourcePath: string;
  locallyEdited?: number;
};

export type DocumentRevision = {
  id: string;
  documentId: string;
  previousSummary: string;
  previousBody: string;
  editReason: string;
  createdAt: string;
};

export type SupportTask = {
  id: string;
  title: string;
  owner: string;
  dueAt: string;
  status: "todo" | "doing" | "done";
  controlFamily: string;
  notes: string;
};

export type DiagnosticContext = {
  account?: Account;
  databaseFacts: string[];
  documents: BankDocument[];
  openTasks: SupportTask[];
  relatedCases: SupportCase[];
  selectedCase?: SupportCase;
  transactions: Transaction[];
  workflowSteps: WorkflowStep[];
};

export type AuditEvent = {
  runId?: string;
  caseRef?: string;
  command?: string;
  route?: string;
  elapsedMs?: number;
  code?: string;
  id: string;
  sessionId: string;
  eventType: string;
  summary: string;
  articleIds: string;
  createdAt: string;
};

export type ChatMessage = {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};
