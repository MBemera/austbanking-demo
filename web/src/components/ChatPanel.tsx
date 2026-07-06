import { Bot, PlusCircle, Send } from "lucide-react";
import { FormEvent, KeyboardEvent, useState } from "react";
import type { ChatMessage, Skill, SupportCase } from "../lib/types";
import { FormattedResponse } from "./FormattedResponse";

type ChatPanelProps = {
  classification: string;
  isRunning: boolean;
  messages: ChatMessage[];
  redactions: string[];
  selectedCase?: SupportCase;
  selectedSkill: Skill;
  skills: Skill[];
  onAutoDiagnose: () => Promise<void>;
  onNewChat: () => void;
  onSendMessage: (message: string) => Promise<void>;
  onSelectSkill: (skill: Skill) => void;
};

export function ChatPanel({
  classification,
  isRunning,
  messages,
  redactions,
  selectedCase,
  selectedSkill,
  skills = [selectedSkill],
  onAutoDiagnose,
  onNewChat,
  onSendMessage,
  onSelectSkill
}: ChatPanelProps) {
  const [message, setMessage] = useState("Customer sees a PayID name mismatch before sending an NPP payment.");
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
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  }

  function handleSkillChange(skillId: string) {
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
          <h2>Copilot</h2>
          <p>{selectedCase ? `${selectedCase.id} · ${selectedCase.productArea}` : "General business Q&A"}</p>
        </div>
        <div className="chat-heading-actions">
          <span className="chat-classification">{classification}</span>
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
        </select>
      </div>

      <div className="message-list" aria-live="polite">
        {messages.length === 0 ? (
          <div className="empty-state">
            <strong>{selectedSkill.name}</strong>
            <span>{selectedSkill.description}</span>
          </div>
        ) : (
          messages.map((chatMessage, index) => {
            const isStreamingAssistant =
              isRunning && chatMessage.role === "assistant" && index === messages.length - 1;

            return (
              <article className={`message ${chatMessage.role}`} key={chatMessage.id}>
                <span>{chatMessage.role}</span>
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

      <form className="composer" onSubmit={handleSubmit}>
        <textarea
          aria-label="Support prompt"
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={handleComposerKeyDown}
          placeholder={`Type a message or /command, then press Enter to send (Shift+Enter for a new line). Active command: ${selectedSkill.command}`}
          value={message}
        />
        <button disabled={isRunning || !message.trim()} type="submit" title="Send to copilot">
          <Send size={18} />
          Send
        </button>
        <button
          className="secondary-action"
          disabled={isRunning || !selectedCase}
          onClick={onAutoDiagnose}
          title="Diagnose selected case from the local database"
          type="button"
        >
          <Bot size={18} />
          Auto
        </button>
      </form>
    </section>
  );
}
