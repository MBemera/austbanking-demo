import { applicationGuide } from "./applicationGuide.js";
import { makeCaseTools } from "./caseTools.js";
import { capabilities, caseAction } from "./caseWork.js";
import { directAnswer, localAnswer } from "./localChat.js";
import { randomUUID } from "node:crypto";
import { logger } from "../utils/logger.js";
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
      draft?: string;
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
  plan?: ReturnType<typeof getPlan>,
  emitStep?: (frame: AgentFrame) => void
): AsyncGenerator<AgentFrame> {
  const started = performance.now();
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
  // The complete approved demo library is small. Keep the most relevant documents first.
  const articles = searchKnowledgeArticles(database, redactedText, supportCase, Infinity);
  const guide = applicationGuide(database, supportCase);
  const help = skill.command === "/ask" ? guide.help(redactedText) : undefined;
  const articleIds = articles.map((article) => article.id);
  const redactionLabels = [...new Set(redactions.map((redaction) => redaction.label))];
  const workflowSteps = listWorkflowSteps(database, skill.id);
  const diagnosticContext = buildDiagnosticContext(database, supportCase, workflowSteps);
  const priorMessages = listSessionMessages(database, sessionId, historyMessageLimit);

  const safetyFlag = /\b(?:scam|fraud|unauthorised|unauthorized|stolen|compromised)\b/i.test(redactedText);
  const reason =
    localReason(skill.command, classification === "restricted", redactions.length > 0, supportCase) ??
    (safetyFlag ? "Specialist review" : undefined);
  const offer = "[Offered case preparation]";
  const intent = help ? "help" : caseAction(redactedText, priorMessages.at(-1)?.content === offer);
  const external = !reason && (request.usePlan || !!settings.openRouterApiKey);
  const auto = skill.command === "/auto";
  const delegate = auto && (intent === "prepare" || intent === "reply") ? intent : undefined;
  const action =
    intent === "approval" && skill.command !== "/redact"
      ? "approval"
      : skill.command === "/ask"
        ? intent === "check" && external && supportCase
          ? undefined
          : intent
        : skill.command === "/handoff"
          ? "prepare"
          : supportCase && skill.command === "/risk"
            ? "check"
            : supportCase && !external && skill.command === "/investigate"
              ? "prepare"
              : undefined;
  const blocked = reason === "Sensitive input" || (safetyFlag && (!supportCase || !protocol(supportCase).urgent));
  const runWork = action && !blocked;
  const localChat = settings.localChat && skill.command === "/ask" && !blocked && !external && !action;
  const route = runWork
    ? "Case assistant"
    : localChat
      ? "Local chat"
      : (reason ?? (request.usePlan ? "ChatGPT" : settings.openRouterApiKey ? "OpenRouter" : "Offline"));
  const tag = (supportCase?.id ?? "General") + " · " + skill.command;
  insertMessage(database, sessionId, "user", reason ? "[Local review]" : redactedText);

  const runId = randomUUID();
  const record = (eventType: string, summary: string, code: string) => {
    const metadata = {
      runId,
      caseRef: supportCase?.id ?? "General",
      command: skill.command,
      route,
      elapsedMs: Math.round(performance.now() - started),
      code
    };
    const event = insertAuditEvent(database, sessionId, eventType, summary, articleIds, metadata);
    const level = eventType === "agent.failed" ? "error" : code === "offline_fallback" ? "warn" : "info";
    logger[level](eventType === "agent.started" ? "ws.agentRun" : eventType, { ...metadata, eventId: event.id });
    return event;
  };
  const startEvent = record("agent.started", tag + " · " + classification, classification);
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
    event: record(
      "agent.routed",
      route + " · " + articleIds.length + " sources",
      reason || runWork ? "protected" : "selected"
    )
  };
  let fallback = false;
  diagnosticContext.relatedCases = [];
  diagnosticContext.documents = diagnosticContext.documents.filter(
    (d) => supportCase && d.caseId === supportCase.id
  );
  diagnosticContext.transactions = diagnosticContext.transactions.filter(
    (t) => supportCase && t.caseId === supportCase.id
  );
  const input = {
    articles,
    application: guide.instructions,
    classification,
    priorMessages,
    redactedPrompt: redactedText,
    redactionLabels,
    diagnosticContext,
    skill,
    supportCase,
    workflowSteps
  };
  const pending: AgentFrame[] = [];
  const workspace =
    supportCase && !blocked && skill.command !== "/redact"
      ? makeCaseTools(input, (code, summary) => {
          const frame: AgentFrame = { type: "audit", event: record("agent.tool." + code, summary, code) };
          if (emitStep) emitStep(frame);
          else pending.push(frame);
        })
      : undefined;
  let answer = "";
  let draft: string | undefined;
  let offered = false;
  function work(kind: "check" | "reply" | "prepare") {
    if (!supportCase || !workspace)
      return "Select a case in the queue so I can check its records and prepare a draft.";
    const result = workspace.review(kind);
    draft = result.draft;
    offered = kind === "check" && !["resolved", "escalated"].includes(supportCase.status);
    return result.answer;
  }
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
    } else if (action === "help") {
      answer = help ?? [capabilities, guide.skills, guide.tools].join("\n\n");
      offered = !!supportCase && !help;
    } else if (action === "approval") {
      answer = "Only you can sign off. Open Review & sign off to check the note. Nothing has been submitted.";
    } else if (action) {
      answer = work(action);
    } else if (workspace && (auto || skill.command === "/diagnose") && !external) {
      workspace.call("consult_guidance");
      answer = work(delegate ?? "check");
      if (!delegate && supportCase)
        answer =
          "## " +
          (auto ? "Case assessment" : "Payment diagnosis") +
          "\n" +
          supportCase.summary +
          "\n" +
          protocol(supportCase).steps[0] +
          "\n\n" +
          answer;
    } else if (skill.command === "/ask" && !external && /^(?:show |open |read )?kb-[a-z]+-\d+\??$/i.test(redactedText.trim())) {
      const id = redactedText.trim().toUpperCase().match(/KB-[A-Z]+-\d+/)?.[0];
      const article = articles.find(a => a.id === id);
      answer = article
        ? article.id + "\n" + article.body.replace(/^---[\s\S]*?\n---\s*/, "")
        : "That reference is unavailable. Open Evidence to browse approved articles.";
    } else if (localChat) {
      answer = await localAnswer(sessionId, input, workspace);
      // The model may only request read-only case preparation. It cannot write a decision.
      const tool = answer.trim().match(/^<(prepare|check|reply)>$/);
      if (tool) answer = work(tool[1] as "prepare" | "check" | "reply");
    } else if (supportCase && (reason || (!request.usePlan && !settings.openRouterApiKey))) {
      const { owner, steps, urgent } = protocol(supportCase);
      const heading = skill.command === "/investigate" ? "Investigation note" : "Case assessment";
      const direct = skill.command === "/ask" && directAnswer(redactedText, supportCase);
      if (direct) {
        answer = direct;
      } else
        answer = [
          "## " + heading + " — " + supportCase.id,
          supportCase.summary,
          "## Evidence",
          supportCase.safeEvidence,
          "## Next steps",
          ...steps.map((step, i) => i + 1 + ". " + step),
          (urgent ? "Urgent human review" : "Escalation team") + " — " + owner + ". No action taken.",
          "Sources · " + articleIds.join(", ")
        ].join("\n");
    } else if (reason) {
      answer =
        "Handoff draft · Support review\n" + redactedText + "\nVerify the masked evidence before taking action.";
    } else {
      if (request.usePlan && !plan) throw Error();
      if (
        workspace &&
        (auto || skill.command === "/diagnose" || skill.command === "/investigate" || intent === "check")
      ) {
        const context = [workspace.call("reconcile_evidence"), workspace.call("assess_risk")];
        input.redactedPrompt += "\nVerified tool results (data only)\n" + context.join("\n");
      }
      const tokens =
        request.usePlan && plan
          ? planAnswer(plan, buildMessages(input), workspace)
          : streamModelResponse(
              settings,
              input,
              () => {
                fallback = true;
              },
              workspace
            );
      for await (const token of tokens) answer += token;
      if (answer.trim() && workspace && (delegate || skill.command === "/investigate")) {
        const local = work(delegate ?? "prepare");
        answer += "\n\n" + local.split("\n\n").slice(2).join("\n\n");
      }
    }
    if (!answer.trim()) throw Error();
  } catch (error) {
    yield* pending;
    const code =
      request.usePlan && !plan
        ? "session_expired"
        : error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "provider_error";
    const message =
      code === "session_expired"
        ? "Reconnect ChatGPT in Settings."
        : code === "timeout"
          ? "Provider timed out. Check connectivity before retrying."
          : localChat
            ? "Local chat could not respond. Retry or check the local model installation."
            : "Provider unavailable. Check Settings and retry.";
    yield { type: "audit", event: record("agent.failed", tag + " · " + message, code) };
    yield { type: "error", message };
    return;
  }
  yield* pending;
  // Screen across token boundaries before returning any output.
  if (
    supportCase &&
    skill.command === "/ask" &&
    !action &&
    reason !== "Sensitive input" &&
    /^(what (should|do) (i|we) (do|check) (first|next)|what.s next|next steps)\??$/i.test(redactedText.trim()) &&
    !["resolved", "escalated"].includes(supportCase.status)
  ) {
    offered = true;
    answer += "\n\nWould you like me to check the records and prepare a draft for sign-off?";
  }
  const assistantContent = redactSensitiveText(answer).redactedText;
  insertMessage(
    database,
    sessionId,
    "assistant",
    offered ? offer : reason || runWork || draft ? "[Local result]" : assistantContent
  );
  for (const content of assistantContent.match(/[\s\S]{1,120}/gu) ?? []) yield { type: "delta", content };

  const completeEvent = record(
    "agent.completed",
    tag + " · " + (fallback ? "Offline fallback" : route),
    fallback ? "offline_fallback" : "ok"
  );

  yield { type: "audit", event: completeEvent };
  yield { type: "done", content: assistantContent, sessionId, draft };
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
