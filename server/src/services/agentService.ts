import type { AppSettings } from "../config/settings.js";
import type { AppDatabase } from "../models/database.js";
import type { AuditEvent, KnowledgeArticle } from "../models/types.js";
import { classifySupportText, redactSensitiveText } from "../utils/security.js";
import { buildDiagnosticContext } from "./diagnosticContext.js";
import { searchKnowledgeArticles } from "./knowledgeSearch.js";
import { getPlan, planAnswer } from "./chatgpt.js";
import { localReason, protocol } from "./protocol.js";
import { buildMessages, streamModelResponse } from "./openRouterClient.js";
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
  usePlan?: boolean;
  caseId?: string;
  content: string;
  sessionId?: string;
  skillId: string;
};

export async function* runAgent(
  database: AppDatabase,
  settings: AppSettings,
  request: AgentRequest,
  plan?: ReturnType<typeof getPlan>
): AsyncGenerator<AgentFrame> {
  const skill = getSkill(database, request.skillId);

  if (!skill) {
    yield { type: "error", message: "Unknown skill selected." };
    return;
  }

  const supportCase = getSupportCase(database, request.caseId);
  if ((request.caseId || skill.command === "/auto") && !supportCase) {
    yield { type: "error", message: "Select a valid case first." };
    return;
  }
  const contextKey = (supportCase?.id ?? "General") + " · " + (request.usePlan ? "ChatGPT" : "Default");
  if (
    request.sessionId &&
    !database.prepare("SELECT id FROM sessions WHERE id=? AND title=?").get(request.sessionId, contextKey)
  ) {
    yield { type: "error", message: "Conversation changed. Start a new chat." };
    return;
  }
  const sessionId = ensureSession(database, request.sessionId, contextKey);
  const classification = classifySupportText(request.content);
  const { redactedText, redactions } = redactSensitiveText(request.content);
  const articles = searchKnowledgeArticles(database, redactedText, supportCase);
  const articleIds = articles.map((article) => article.id);
  const redactionLabels = [...new Set(redactions.map((redaction) => redaction.label))];
  const workflowSteps = listWorkflowSteps(database, skill.id);
  const diagnosticContext = buildDiagnosticContext(database, supportCase, workflowSteps);
  const priorMessages = listSessionMessages(database, sessionId, historyMessageLimit);

  const safetyFlag = /\b(?:scam|fraud|unauthorised|unauthorized|stolen|compromised)\b/i.test(redactedText);
  const reason =
    localReason(skill.command, classification === "restricted", redactions.length > 0, supportCase) ??
    (safetyFlag ? "Specialist review" : undefined);
  const route = reason ?? (request.usePlan ? "ChatGPT" : settings.openRouterApiKey ? "OpenRouter" : "Offline");
  const tag = (supportCase?.id ?? "General") + " · " + skill.command;
  insertMessage(database, sessionId, "user", reason ? "[Local review]" : redactedText);

  const startEvent = insertAuditEvent(
    database,
    sessionId,
    "agent.started",
    tag + " · " + classification,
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

  yield {
    type: "audit",
    event: insertAuditEvent(
      database,
      sessionId,
      "agent.routed",
      route + " · " + articleIds.length + " sources",
      articleIds
    )
  };
  diagnosticContext.relatedCases = [];
  diagnosticContext.documents = diagnosticContext.documents.filter(
    (d) => supportCase && d.caseId === supportCase.id
  );
  diagnosticContext.transactions = diagnosticContext.transactions.filter(
    (t) => supportCase && t.caseId === supportCase.id
  );
  const input = {
    articles,
    classification,
    priorMessages,
    redactedPrompt: redactedText,
    redactionLabels,
    diagnosticContext,
    skill,
    supportCase,
    workflowSteps
  };
  let answer = "";
  try {
    if (skill.command === "/redact") {
      answer =
        redactedText.startsWith("Redact sensitive values from the selected case") && supportCase
          ? supportCase.safeEvidence
          : redactedText;
    } else if (reason === "Sensitive input") {
      answer = "Kept on this device. Remove sensitive details and ask again with masked references only.";
    } else if (safetyFlag && (!supportCase || !protocol(supportCase).urgent)) {
      answer =
        "Urgent human review — Fraud response. Pause the payment discussion and verify the report through an independent channel. No action taken.";
    } else if (supportCase && (reason || (!request.usePlan && !settings.openRouterApiKey))) {
      const { owner, steps, urgent } = protocol(supportCase);
      const heading =
        skill.command === "/handoff"
          ? "Handoff draft"
          : skill.command === "/risk"
            ? "Risk review"
            : skill.command === "/investigate"
              ? "Investigation note"
              : "Case assessment";
      answer = [
        heading + " — " + supportCase.id,
        supportCase.summary,
        "Evidence",
        supportCase.safeEvidence,
        "Next steps",
        ...steps.map((step, i) => i + 1 + ". " + step),
        (urgent ? "Urgent human review" : "Escalation team") + " — " + owner + ". No action taken.",
        "Sources · " + articleIds.join(", ")
      ].join("\n");
    } else if (reason) {
      answer =
        "Handoff draft · Support review\n" + redactedText + "\nVerify the masked evidence before taking action.";
    } else {
      if (request.usePlan && !plan) throw Error();
      const tokens =
        request.usePlan && plan ? planAnswer(plan, buildMessages(input)) : streamModelResponse(settings, input);
      for await (const token of tokens) answer += token;
    }
    if (!answer.trim()) throw Error();
  } catch {
    yield {
      type: "audit",
      event: insertAuditEvent(database, sessionId, "agent.failed", tag + " · provider unavailable", articleIds)
    };
    yield { type: "error", message: "Check your connection in Settings and retry." };
    return;
  }
  // Screen across token boundaries before returning any output.
  const assistantContent = redactSensitiveText(answer).redactedText;
  insertMessage(database, sessionId, "assistant", reason ? "[Local result]" : assistantContent);
  for (const content of assistantContent.match(/[\s\S]{1,120}/gu) ?? []) yield { type: "delta", content };

  const completeEvent = insertAuditEvent(database, sessionId, "agent.completed", tag + " · " + route, articleIds);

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
