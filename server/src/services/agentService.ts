import type { AppSettings } from "../config/settings.js";
import type { AppDatabase } from "../models/database.js";
import type { AuditEvent, KnowledgeArticle } from "../models/types.js";
import { classifySupportText, redactSensitiveText } from "../utils/security.js";
import { buildDiagnosticContext } from "./diagnosticContext.js";
import { searchKnowledgeArticles } from "./knowledgeSearch.js";
import { streamModelResponse } from "./openRouterClient.js";
import {
  ensureSession,
  getSkill,
  getSupportCase,
  insertAuditEvent,
  insertMessage,
  listSessionMessages,
  listWorkflowSteps
} from "./repository.js";

const historyMessageLimit = 12;

type PublicKnowledgeArticle = Omit<KnowledgeArticle, "body" | "contentHash" | "updatedAt">;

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
      articles: PublicKnowledgeArticle[];
    }
  | {
      type: "audit";
      event: AuditEvent;
    }
  | {
      type: "done";
      content: string;
      sessionId: string;
    }
  | {
      type: "error";
      message: string;
    };

export type AgentRequest = {
  caseId?: string;
  content: string;
  sessionId?: string;
  skillId: string;
};

export async function* runAgent(
  database: AppDatabase,
  settings: AppSettings,
  request: AgentRequest
): AsyncGenerator<AgentFrame> {
  const skill = getSkill(database, request.skillId);

  if (!skill) {
    yield { type: "error", message: "Unknown skill selected." };
    return;
  }

  const sessionId = ensureSession(database, request.sessionId, skill.name);
  const supportCase = getSupportCase(database, request.caseId);
  const classification = classifySupportText(request.content);
  const { redactedText, redactions } = redactSensitiveText(request.content);
  const articles = searchKnowledgeArticles(database, redactedText, supportCase);
  const articleIds = articles.map((article) => article.id);
  const redactionLabels = [...new Set(redactions.map((redaction) => redaction.label))];
  const workflowSteps = listWorkflowSteps(database, skill.id);
  const diagnosticContext = buildDiagnosticContext(database, supportCase, workflowSteps);
  const priorMessages = listSessionMessages(database, sessionId, historyMessageLimit);

  insertMessage(database, sessionId, "user", redactedText);

  const startEvent = insertAuditEvent(
    database,
    sessionId,
    "agent.started",
    `${skill.command} started with ${classification} data`,
    articleIds
  );

  yield {
    type: "meta",
    articleIds,
    classification,
    redactions: redactionLabels,
    sessionId
  };
  yield { type: "evidence", articles: articles.map(toPublicKnowledgeArticle) };
  yield { type: "audit", event: startEvent };

  let assistantContent = "";

  for await (const token of streamModelResponse(settings, {
    articles,
    classification,
    priorMessages,
    redactedPrompt: redactedText,
    redactionLabels,
    diagnosticContext,
    skill,
    supportCase,
    workflowSteps
  })) {
    assistantContent += token;
    yield { type: "delta", content: token };
  }

  insertMessage(database, sessionId, "assistant", assistantContent);

  const completeEvent = insertAuditEvent(
    database,
    sessionId,
    "agent.completed",
    `${skill.command} completed with ${articleIds.length} cited article(s)`,
    articleIds
  );

  yield { type: "audit", event: completeEvent };
  yield { type: "done", content: assistantContent, sessionId };
}

function toPublicKnowledgeArticle(article: KnowledgeArticle): PublicKnowledgeArticle {
  return {
    id: article.id,
    title: article.title,
    domain: article.domain,
    summary: article.summary,
    sourceList: article.sourceList,
    sensitivity: article.sensitivity,
    sourcePath: article.sourcePath
  };
}
