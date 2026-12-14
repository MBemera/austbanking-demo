export type Skill = {
  id: string;
  command: string;
  name: string;
  description: string;
  riskLevel: "low" | "medium" | "high";
};

export type KnowledgeArticleSummary = {
  id: string;
  title: string;
  domain: string;
  summary: string;
  sourceList: string;
  sourcePath: string;
  sensitivity: "public" | "internal";
};

export type KnowledgeArticle = KnowledgeArticleSummary & {
  body?: string;
};

export type SupportCase = {
  approval?: { note: string; signedAt: string };
  protocol?: { owner: string; steps: string[]; urgent: boolean };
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

export type SupportCaseSummary = Pick<SupportCase, "id" | "productArea" | "severity" | "status" | "title">;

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

export type BankDocumentSummary = {
  id: string;
  bank: string;
  accountId?: string;
  caseId?: string;
  docType: string;
  title: string;
  reference: string;
  issuedAt: string;
  summary: string;
  sensitivity: "public" | "internal" | "confidential";
  contentHash: string;
  sourcePath: string;
};

export type BankDocument = BankDocumentSummary & {
  body: string;
  locallyEdited?: number;
};

export type BankingData = {
  accounts: Account[];
  documents: BankDocumentSummary[];
  transactions: Transaction[];
};

export type SourceFile = {
  content: string;
  path: string;
  sizeBytes: number;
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
};

export type AuditEvent = {
  runId?: string;
  caseRef?: string;
  command?: string;
  route?: string;
  elapsedMs?: number;
  code?: string;
  id: string;
  sessionId?: string;
  eventType: string;
  summary: string;
  articleIds: string;
  createdAt: string;
};

export type BootstrapData = {
  articles: KnowledgeArticleSummary[];
  auditEvents: AuditEvent[];
  cases: SupportCaseSummary[];
  model: {
    name: string;
    provider: string;
    localChat?: boolean;
    simulation: boolean;
    zdr: boolean;
  };
  security: {
    bridge: string;
    host: string;
    settingsFileMode: string;
  };
  skills: Skill[];
  tasks: SupportTask[];
};

export type ChatMessage = {
  steps?: AuditEvent[];
  sources?: KnowledgeArticle[];
  event?: AuditEvent;
  id: string;
  role: "user" | "assistant";
  content: string;
};

export type AgentFrame =
  | {
      type: "meta";
      articleIds: string[];
      classification: string;
      redactions: string[];
      sessionId: string;
    }
  | {
      type: "delta";
      content: string;
    }
  | {
      type: "evidence";
      articles: KnowledgeArticle[];
    }
  | {
      type: "audit";
      event: AuditEvent;
    }
  | {
      type: "done";
      draft?: string;
      content: string;
      sessionId: string;
    }
  | {
      type: "error";
      message: string;
    };
