import { Orb } from "./Workbench";
import { PlusCircle, Send } from "lucide-react";
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import type { ChatMessage, Skill, SupportCase } from "../lib/types";
import { FormattedResponse } from "./FormattedResponse";

type ChatPanelProps = {
  hint?: React.ReactNode;
  coach: () => void;
  classification: string;
  isRunning: boolean;
  messages: ChatMessage[];
  redactions: string[];
  selectedCase?: SupportCase;
  selectedSkill: Skill;
  skills: Skill[];
  onNewChat: () => void;
  onSendMessage: (message: string) => Promise<void>;
  onSelectSkill: (skill: Skill) => void;
};

export function ChatPanel({
  hint,
  coach,
  classification,
  isRunning,
  messages,
  redactions,
  selectedCase,
  selectedSkill,
  skills = [selectedSkill],
  onNewChat,
  onSendMessage,
  onSelectSkill
}: ChatPanelProps) {
  const [message, setMessage] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  const availableSkills = skills.length > 0 ? skills : [selectedSkill];

  async function submitMessage() {
    if (!message.trim() || isRunning) {
      return;
    }

    const outgoingMessage = message.trim();
    setMessage("");
    await onSendMessage(outgoingMessage);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await submitMessage();
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!event.nativeEvent.isComposing && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  }

  function handleSkillChange(skillId: string) {
    if (skillId === "coach") {
      coach();
      return;
    }
    const nextSkill = availableSkills.find((skill) => skill.id === skillId);

    if (!nextSkill) {
      return;
    }

    onSelectSkill(nextSkill);
  }

  return (
    <section className="panel chat-panel">
      <div className="panel-heading chat-heading">
        <div>
          <h2>Support agent</h2>
          <p>{selectedCase ? `${selectedCase.id} · ${selectedCase.productArea}` : "General business Q&A"}</p>
        </div>
        <div className="chat-heading-actions">
          <span className="chat-classification">{messages.length ? classification : ""}</span>
          <button
            className="new-chat-button"
            disabled={isRunning || messages.length === 0}
            onClick={onNewChat}
            title="Start a new chat for this job"
            type="button"
          >
            <PlusCircle size={15} />
            New chat
          </button>
        </div>
      </div>

      {hint}
      <div ref={list} className="message-list" aria-live="polite">
        {messages.length === 0 ? (
          <div className="empty-state">
            <Orb />
            <strong>{selectedCase?.title ?? "How can I help?"}</strong>
            <span>{selectedCase?.summary ?? "Ask about AusBank products, controls or results."}</span>
            <div className="suggest">
              {(selectedCase
                ? [
                    ["Analyse case", "/auto"],
                    ["Check risk", "/risk"],
                    ["Draft note", "/investigate"]
                  ]
                : [["Business overview", "/ask Describe AusBank business results"]]
              ).map(([label, prompt]) => (
                <button key={label} disabled={isRunning} onClick={() => onSendMessage(prompt)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((chatMessage, index) => {
            const isStreamingAssistant =
              isRunning && chatMessage.role === "assistant" && index === messages.length - 1;

            return (
              <article className={`message ${chatMessage.role}`} key={chatMessage.id}>
                <span>{chatMessage.role === "user" ? "You" : "AusBank agent"}</span>
                {chatMessage.role === "assistant" ? (
                  <FormattedResponse content={chatMessage.content} isStreaming={isStreamingAssistant} />
                ) : (
                  <p>{chatMessage.content}</p>
                )}
              </article>
            );
          })
        )}
      </div>

      {redactions.length > 0 && (
        <p className="redaction-note">Redacted before analysis: {redactions.join(", ")}</p>
      )}

      <div className="command-toolbar">
        <label htmlFor="command-select">Command</label>
        <select
          id="command-select"
          onChange={(event) => handleSkillChange(event.target.value)}
          value={selectedSkill.id}
        >
          {availableSkills.map((skill) => (
            <option key={skill.id} value={skill.id}>
              {skill.command} - {skill.name}
            </option>
          ))}
          <option value="coach">/coach - How to do this job</option>
        </select>
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <textarea
          aria-label="Support prompt"
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={handleComposerKeyDown}
          maxLength={12000}
          placeholder="Ask the agent… Use synthetic details only."
          value={message}
        />
        <button disabled={isRunning || !message.trim()} type="submit" title="Send to copilot">
          <Send size={18} />
          Send
        </button>
      </form>
    </section>
  );
}
