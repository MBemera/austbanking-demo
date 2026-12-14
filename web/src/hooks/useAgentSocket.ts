import { useCallback, useEffect, useRef, useState } from "react";
import { fetchClientToken } from "../lib/api";
import type { AgentFrame, AuditEvent, ChatMessage, KnowledgeArticle, Skill, SupportCase } from "../lib/types";

export type AgentRunState = {
  audits: AuditEvent[];
  classification: string;
  evidence: KnowledgeArticle[];
  isRunning: boolean;
  messages: ChatMessage[];
  redactions: string[];
  sessionId?: string;
};

export type AgentSocket = AgentRunState & {
  runAgent: (
    content: string,
    skill: Skill,
    supportCase: SupportCase | undefined,
    displayText: string,
    onDraft?: (draft: string) => void
  ) => Promise<void>;
  appendNote: (userText: string, note: string) => void;
  clearChat: () => void;
};

const emptyConversation: AgentRunState = {
  audits: [],
  classification: "not classified",
  evidence: [],
  isRunning: false,
  messages: [],
  redactions: []
};

// Each job (a selected case, or "general") keeps its own conversation in memory.
// Switching jobKey shows that job's chat; it persists while the app is open.
// Transcripts are not written to disk, so no sensitive chat text is stored at rest in the browser.
export function useAgentSocket(
  jobKey: string,
  usePlan: boolean,
  onAudit: (event: AuditEvent) => void
): AgentSocket {
  const [conversations, setConversations] = useState<Record<string, AgentRunState>>({});
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const jobKeyRef = useRef(jobKey);
  jobKeyRef.current = jobKey;
  const socketRef = useRef<WebSocket | null>(null);
  const isRunningRef = useRef(false);

  const active = conversations[jobKey] ?? emptyConversation;

  const closeSocket = useCallback(() => {
    if (socketRef.current) {
      socketRef.current.close();
      socketRef.current = null;
    }
  }, []);

  useEffect(() => closeSocket, [closeSocket]);

  const patchConversation = useCallback((key: string, updater: (conversation: AgentRunState) => AgentRunState) => {
    setConversations((current) => ({
      ...current,
      [key]: updater(current[key] ?? emptyConversation)
    }));
  }, []);

  const clearChat = useCallback(() => {
    closeSocket();
    isRunningRef.current = false;
    patchConversation(jobKeyRef.current, () => emptyConversation);
  }, [closeSocket, patchConversation]);

  const appendNote = useCallback(
    (userText: string, note: string) => {
      patchConversation(jobKeyRef.current, (conversation) => ({
        ...conversation,
        messages: [
          ...conversation.messages,
          { id: crypto.randomUUID(), role: "user", content: userText },
          { id: crypto.randomUUID(), role: "assistant", content: note }
        ]
      }));
    },
    [patchConversation]
  );

  const runAgent = useCallback(
    async (
      content: string,
      skill: Skill,
      supportCase: SupportCase | undefined,
      displayText: string,
      onDraft?: (draft: string) => void
    ) => {
      if (isRunningRef.current) {
        return;
      }

      const key = supportCase?.id ?? "general";
      isRunningRef.current = true;
      closeSocket();

      const assistantMessageId = crypto.randomUUID();
      patchConversation(key, (conversation) => ({
        ...conversation,
        isRunning: true,
        redactions: [],
        evidence: [],
        messages: [
          ...conversation.messages,
          { id: crypto.randomUUID(), role: "user", content: displayText },
          { id: assistantMessageId, role: "assistant", content: "" }
        ]
      }));

      let clientToken: string;

      try {
        clientToken = await fetchClientToken();
      } catch {
        isRunningRef.current = false;
        patchConversation(key, (conversation) => ({
          ...conversation,
          isRunning: false,
          messages: appendAssistantText(
            conversation.messages,
            assistantMessageId,
            "\nCould not reach the server to start a session."
          )
        }));
        return;
      }

      const url = new URL("/ws", window.location.origin.replace(/^http/, "ws"));
      url.searchParams.set("token", clientToken);

      const webSocket = new WebSocket(url);
      socketRef.current = webSocket;
      const sessionId = conversationsRef.current[key]?.sessionId;

      webSocket.addEventListener("open", () => {
        webSocket.send(
          JSON.stringify({
            caseId: supportCase?.id,
            usePlan,
            content,
            sessionId,
            skillId: skill.id,
            type: "start"
          })
        );
      });

      webSocket.addEventListener("message", (event) => {
        const frame = JSON.parse(event.data) as AgentFrame;
        if (frame.type === "audit") onAudit(frame.event);
        applyFrame(patchConversation, key, assistantMessageId, frame);

        if (frame.type === "done" && frame.draft) onDraft?.(frame.draft);
        if (frame.type === "done" || frame.type === "error") {
          isRunningRef.current = false;
          closeSocket();
        }
      });

      webSocket.addEventListener("close", () => {
        if (socketRef.current !== webSocket) return;
        isRunningRef.current = false;
        patchConversation(key, (conversation) => ({
          ...conversation,
          isRunning: false,
          messages: appendAssistantText(
            conversation.messages,
            assistantMessageId,
            "Connection interrupted. Please retry."
          )
        }));
      });

      webSocket.addEventListener("error", () => {
        isRunningRef.current = false;
        patchConversation(key, (conversation) => ({
          ...conversation,
          isRunning: false,
          messages: appendAssistantText(
            conversation.messages,
            assistantMessageId,
            "\nSocket error. Check the server."
          )
        }));
      });
    },
    [closeSocket, patchConversation, usePlan, onAudit]
  );

  return {
    ...active,
    isRunning: Object.values(conversations).some((c) => c.isRunning),
    runAgent,
    appendNote,
    clearChat
  };
}

function applyFrame(
  patchConversation: (key: string, updater: (conversation: AgentRunState) => AgentRunState) => void,
  key: string,
  assistantMessageId: string,
  frame: AgentFrame
): void {
  patchConversation(key, (conversation) => {
    if (frame.type === "meta") {
      const messages =
        frame.redactions.length || frame.classification === "restricted"
          ? conversation.messages.map((m, i) =>
              i === conversation.messages.length - 2 ? { ...m, content: "Sensitive message hidden" } : m
            )
          : conversation.messages;
      return {
        ...conversation,
        messages,
        classification: frame.classification,
        redactions: frame.redactions,
        sessionId: frame.sessionId
      };
    }

    if (frame.type === "evidence") {
      return {
        ...conversation,
        evidence: frame.articles,
        messages: conversation.messages.map((m) =>
          m.id === assistantMessageId ? { ...m, sources: frame.articles } : m
        )
      };
    }

    if (frame.type === "audit") {
      return {
        ...conversation,
        audits: [frame.event, ...conversation.audits],
        messages: conversation.messages.map((m) =>
          m.id === assistantMessageId
            ? {
                ...m,
                event: frame.event,
                steps: frame.event.eventType.startsWith("agent.tool.")
                  ? [...(m.steps ?? []), frame.event]
                  : m.steps
              }
            : m
        )
      };
    }

    if (frame.type === "delta") {
      return {
        ...conversation,
        messages: appendAssistantText(conversation.messages, assistantMessageId, frame.content)
      };
    }

    if (frame.type === "done") {
      return { ...conversation, isRunning: false, sessionId: frame.sessionId };
    }

    if (frame.type === "error") {
      return {
        ...conversation,
        isRunning: false,
        messages: appendAssistantText(conversation.messages, assistantMessageId, `\nError: ${frame.message}`)
      };
    }

    return conversation;
  });
}

function appendAssistantText(messages: ChatMessage[], messageId: string, content: string): ChatMessage[] {
  return messages.map((message) => {
    if (message.id !== messageId) {
      return message;
    }

    return { ...message, content: message.content + content };
  });
}
