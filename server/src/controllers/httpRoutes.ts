import { mountThreads } from "../threads/service.js";
import { redactSensitiveText } from "../utils/security.js";
import { filterSchema, listRuns, readRun } from "../services/runLog.js";
import { mountPlan } from "../services/chatgpt.js";
import { protocol } from "../services/protocol.js";
import { insertAuditEvent, listRecentAuditEvents } from "../services/repository.js";
import express from "express";
import { z } from "zod";
import type { AppSettings } from "../config/settings.js";
import type { AppDatabase } from "../models/database.js";
import type { BankDocument, Skill, SupportCase } from "../models/types.js";
import { ClientTokenService } from "../services/clientTokenService.js";
import { editBankDocument } from "../services/documentEditService.js";
import { logger } from "../utils/logger.js";
import {
  getBankDocument,
  getSupportCase,
  listKnowledgeArticles,
  listSkills,
  listSupportCases,
  listSupportTasks,
  queryBankingData,
  updateTaskStatus
} from "../services/repository.js";
import { readKnowledgeSourceFile } from "../services/sourceFileService.js";

export type HttpRouteDependencies = {
  clientTokenService: ClientTokenService;
  database: AppDatabase;
  settings: AppSettings;
};

const documentEditSchema = z.object({
  body: z.string().trim().min(1).max(32_000),
  reason: z.string().trim().min(3).max(300),
  summary: z.string().trim().min(1).max(600).optional()
});

export function createHttpApp(dependencies: HttpRouteDependencies): express.Express {
  const app = express();

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    if (
      !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? "") ||
      (req.headers.origin && req.headers.origin !== "http://" + req.headers.host)
    )
      return void res.sendStatus(403);
    next();
  });
  app.use(logRequest);
  app.use(express.json({ limit: "256kb" }));
  app.use("/api", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Pragma", "no-cache");
    next();
  });

  mountPlan(app);
  mountThreads(app, dependencies);
  app.get("/api/runs", (req, res) => {
    const filters = filterSchema.safeParse(req.query);
    if (!filters.success) return void res.sendStatus(400);
    res.json(listRuns(dependencies.database, filters.data));
  });
  app.get("/api/runs/:id", (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) return void res.sendStatus(400);
    const events = readRun(dependencies.database, req.params.id);
    if (!events.length) return void res.sendStatus(404);
    res.json(events);
  });
  app.get("/api/health", (_request, response) => {
    response.json({
      database: "ready",
      model: dependencies.settings.openRouterModel,
      ok: true,
      settingsFileMode: dependencies.settings.settingsFileMode,
      simulation: dependencies.settings.allowModelSimulation && !dependencies.settings.openRouterApiKey
    });
  });

  app.get("/api/client-token", (_request, response) => {
    response.json({ token: dependencies.clientTokenService.createToken() });
  });

  app.get("/api/bootstrap", (_request, response) => {
    const articles = listKnowledgeArticles(dependencies.database).map((article) => ({
      id: article.id,
      title: article.title,
      domain: article.domain,
      summary: article.summary,
      sourceList: article.sourceList,
      sourcePath: article.sourcePath,
      sensitivity: article.sensitivity
    }));

    response.json({
      articles,
      auditEvents: listRecentAuditEvents(dependencies.database, 100),
      cases: listSupportCases(dependencies.database).map(toCaseSummary),
      model: {
        localChat: dependencies.settings.localChat,
        name: dependencies.settings.openRouterModel,
        provider: "OpenRouter",
        simulation: dependencies.settings.allowModelSimulation && !dependencies.settings.openRouterApiKey,
        zdr: dependencies.settings.openRouterProvider.zdr
      },
      security: {
        bridge: "ephemeral token",
        host: dependencies.settings.httpHost,
        settingsFileMode: dependencies.settings.settingsFileMode
      },
      skills: listSkills(dependencies.database).map(toSkillSummary),
      tasks: listSupportTasks(dependencies.database)
    });
  });

  app.get("/api/cases/:caseId", (request, response) => {
    if (request.params.caseId.length > 80) {
      response.status(400).json({ error: "Invalid case id" });
      return;
    }

    const supportCase = getSupportCase(dependencies.database, request.params.caseId);

    if (!supportCase) {
      response.status(404).json({ error: "Case not found" });
      return;
    }

    const approval = dependencies.database.prepare(`
      SELECT n.note, a.created_at AS signedAt FROM audit_events a
      LEFT JOIN signed_notes n ON n.event_id = a.id
      WHERE a.session_id = ? AND a.event_type IN ('review.resolved','review.escalated','review.reopened')
      ORDER BY a.rowid DESC LIMIT 1
    `).get(supportCase.id);
    response.json({ ...supportCase, protocol: protocol(supportCase), approval: approval?.note ? approval : undefined });
  });

  // Append operator decisions separately so reseeding cannot overwrite them.
  app.post("/api/cases/:caseId/review", (req, res) => {
    const item = getSupportCase(dependencies.database, req.params.caseId);
    if (!item) return void res.sendStatus(404);
    const review = z
      .object({ decision: z.enum(["resolved", "escalated", "reopened"]), checks: z.array(z.boolean()), note: z.string().max(8000).optional() })
      .safeParse(req.body);
    if (!review.success) return void res.sendStatus(400);
    const { decision, checks, note } = review.data;
    if (decision !== "reopened" && (!note?.trim() || redactSensitiveText(note).redactions.length))
      return void res.status(400).json({ error: "Use a non-empty note with masked details only." });
    const closed = ["resolved", "escalated"].includes(item.status);
    const policy = protocol(item);
    if (
      closed !== (decision === "reopened") ||
      (decision === "resolved" && policy.urgent) ||
      (decision !== "reopened" && (checks.length !== policy.steps.length || !checks.every(Boolean)))
    )
      return void res.sendStatus(409);
    const db = dependencies.database;
    db.exec("BEGIN IMMEDIATE");
    try {
      const event = insertAuditEvent(db, item.id, "review." + decision, item.id + " · " + policy.owner, []);
      const approval = decision === "reopened" ? undefined : { note: note!, signedAt: event.createdAt };
      if (approval) db.prepare("INSERT INTO signed_notes (event_id, note) VALUES (?, ?)").run(event.id, approval.note);
      db.exec("COMMIT");
      res.json({ event, status: decision, approval });
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  });

  app.get("/api/banking", (request, response) => {
    response.json(
      summarizeBankingData(
        queryBankingData(dependencies.database, {
          accountId: readQueryString(request.query.accountId),
          caseId: readQueryString(request.query.caseId),
          limit: readQueryNumber(request.query.limit),
          query: readQueryString(request.query.query)
        })
      )
    );
  });

  app.get("/api/banking/documents/:documentId", (request, response) => {
    if (request.params.documentId.length > 80) {
      response.status(400).json({ error: "Invalid document id" });
      return;
    }

    const document = getBankDocument(dependencies.database, request.params.documentId);

    if (!document) {
      response.status(404).json({ error: "Document not found" });
      return;
    }

    response.json(document);
  });

  app.put("/api/banking/documents/:documentId", (request, response) => {
    if (request.params.documentId.length > 80) {
      response.status(400).json({ error: "Invalid document id" });
      return;
    }

    const parsedEdit = documentEditSchema.safeParse(request.body);

    if (!parsedEdit.success) {
      response.status(400).json({ error: "Edit needs a body (max 32000 chars) and a reason (3-300 chars)" });
      return;
    }

    const result = editBankDocument(dependencies.database, {
      documentId: request.params.documentId,
      body: parsedEdit.data.body,
      summary: parsedEdit.data.summary,
      reason: parsedEdit.data.reason
    });

    if (!result.ok) {
      response.status(result.status).json({ error: result.error });
      return;
    }

    response.json({
      document: result.document,
      redactions: result.redactions,
      revisionCount: result.revisionCount
    });
  });

  app.get("/api/source-file", (request, response) => {
    const sourcePath = readQueryString(request.query.path);

    if (!sourcePath) {
      response.status(400).json({ error: "Missing source path" });
      return;
    }

    try {
      response.json(readKnowledgeSourceFile(sourcePath));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not open source file";
      response.status(400).json({ error: message });
    }
  });

  app.post("/api/tasks/:taskId/status", (request, response) => {
    const status = request.body?.status;

    if (!["todo", "doing", "done"].includes(status)) {
      response.status(400).json({ error: "Invalid task status" });
      return;
    }

    const updated = updateTaskStatus(dependencies.database, request.params.taskId, status);

    if (!updated) {
      response.status(404).json({ error: "Task not found" });
      return;
    }

    response.json({ tasks: listSupportTasks(dependencies.database) });
  });

  app.use(handleRequestError);

  return app;
}

function logRequest(request: express.Request, response: express.Response, next: express.NextFunction): void {
  const startedAt = Date.now();

  response.on("finish", () => {
    if (response.statusCode === 200 && request.path.startsWith("/api/runs")) return;
    logger.info("http.request", {
      method: request.method,
      path: request.path,
      status: response.statusCode,
      durationMs: Date.now() - startedAt
    });
  });

  next();
}

function handleRequestError(
  error: unknown,
  request: express.Request,
  response: express.Response,
  _next: express.NextFunction
): void {
  const status = readErrorStatus(error);
  logger.error("http.error", {
    method: request.method,
    path: request.path,
    status,
    errorName: error instanceof Error ? error.name : "unknown",
    errorMessage: "Request failed"
  });

  if (response.headersSent) {
    return;
  }

  response.status(status).json({ error: buildErrorMessage(status) });
}

function readErrorStatus(error: unknown): number {
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number") {
    return error.status >= 400 && error.status < 600 ? error.status : 500;
  }

  return 500;
}

function buildErrorMessage(status: number): string {
  if (status === 413) {
    return "Request body too large";
  }

  if (status >= 400 && status < 500) {
    return "Invalid request";
  }

  return "Internal server error";
}

function summarizeBankingData(data: ReturnType<typeof queryBankingData>) {
  return {
    accounts: data.accounts,
    documents: data.documents.map(toDocumentSummary),
    transactions: data.transactions
  };
}

function toDocumentSummary(document: BankDocument) {
  return {
    accountId: document.accountId,
    bank: document.bank,
    caseId: document.caseId,
    contentHash: document.contentHash,
    docType: document.docType,
    id: document.id,
    issuedAt: document.issuedAt,
    reference: document.reference,
    sensitivity: document.sensitivity,
    sourcePath: document.sourcePath,
    summary: document.summary,
    title: document.title
  };
}

function toCaseSummary(supportCase: SupportCase) {
  return {
    id: supportCase.id,
    productArea: supportCase.productArea,
    severity: supportCase.severity,
    status: supportCase.status,
    title: supportCase.title
  };
}

function toSkillSummary(skill: Skill) {
  return {
    command: skill.command,
    description: skill.description,
    id: skill.id,
    name: skill.name,
    riskLevel: skill.riskLevel
  };
}

function readQueryString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed || undefined;
}

function readQueryNumber(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}
