import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  FilePenLine,
  ScanSearch,
  Mail,
  Files,
  GitBranch,
  Globe,
  MessageSquarePlus,
  ShieldCheck,
  Sparkles,
  SquareSlash
} from "lucide-react";
import type { ChatMessage, Skill, SupportCase } from "../lib/types";
import { FormattedResponse } from "./FormattedResponse";
import { AgentVisual } from "./AgentVisual";

type Props = {
  evidence: () => void;
  openDraft: (answer?: string) => void;
  hasNote: boolean;
  hint?: React.ReactNode;
  coach: () => void;
  provider: string;
  settings: () => void;
  message: string;
  setMessage: (text: string) => void;
  inspect: (run: string) => void;
  source: (path: string) => void;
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
function AnswerTools({
  item,
  inspect,
  source
}: {
  item: ChatMessage;
  inspect: Props["inspect"];
  source: Props["source"];
}) {
  const [copied, set] = useState(""),
    [opened, toggle] = useState(false);
  const event = item.event;
  if (!event) return null;
  return (
    <>
      <div className="replyTools">
        {event.eventType === "agent.completed" && (
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(item.content);
                set("Copied");
              } catch {
                set("Select text to copy");
              }
            }}
          >
            {copied === "Copied" ? <Check size={14} /> : <Copy size={14} />}
            {copied || "Copy"}
          </button>
        )}
        {!!item.sources?.length && (
          <button aria-expanded={opened} onClick={() => toggle(!opened)}>
            <BookOpen size={14} />
            {item.sources.length} sources
          </button>
        )}
        {event.runId && (
          <button onClick={() => inspect(event.runId!)}>
            <GitBranch size={14} />
            Trace · {event.elapsedMs} ms
          </button>
        )}
      </div>
      {opened && (
        <div className="answerSources">
          {item.sources?.map((a) => (
            <button key={a.id} onClick={() => source(a.sourcePath)}>
              {a.title} <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
export function ChatPanel({
  hint,
  coach,
  evidence,
  openDraft,
  hasNote,
  message,
  setMessage,
  inspect,
  source,
  provider,
  settings,
  isRunning,
  messages,
  redactions,
  selectedCase: item,
  selectedSkill,
  skills,
  onNewChat,
  onSendMessage: send,
  onSelectSkill
}: Props) {
  const list = useRef<HTMLDivElement>(null),
    field = useRef<HTMLTextAreaElement>(null);
  const [cursor, choose] = useState(0),
    [menu, show] = useState(false);
  const options = [...skills, { id: "coach", command: "/coach", name: "How to do this job" }].filter(
    (s) => menu || s.command.startsWith(message.toLowerCase())
  );
  const slash =
    menu || (/^\/[a-z]*$/i.test(message) && options.length > 0 && !options.some((s) => s.command === message));
  const [dismissed, dismiss] = useState(false);
  const visible = slash && !dismissed;
  function pick(id: string) {
    show(false);
    dismiss(true);
    if (!menu) setMessage("");
    if (id === "coach") {
      coach();
      return;
    }
    const skill = skills.find((s) => s.id === id);
    if (skill) onSelectSkill(skill);
    field.current?.focus();
  }
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  useEffect(() => {
    const el = field.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(155, el.scrollHeight) + "px";
    }
  }, [message]);
  useEffect(() => {
    if (visible) document.getElementById("skill-" + cursor)?.scrollIntoView({ block: "nearest" });
  }, [cursor, visible]);
  function submit() {
    const text = message.trim();
    if (!text || isRunning) return;
    setMessage("");
    show(false);
    void send(text);
  }
  const inCase = !!item;
  const last = messages.at(-1);
  const checked = last?.steps?.some((step) => step.code === "reconcile_evidence");
  const actions = [
    {
      name: item?.approval
        ? "View signed note"
        : hasNote
          ? "Review draft"
          : checked
            ? "Prepare note"
            : "Handle this case",
      command: "draft",
      Icon: FilePenLine
    },
    {
      name: checked ? "View evidence" : "Analyse case",
      command: checked ? "evidence" : "/auto",
      Icon: checked ? Files : ScanSearch
    },
    ...(item?.approval ? [] : [{ name: "Draft reply", command: "/ask Draft a customer reply", Icon: Mail }])
  ];
  function act(command: string) {
    if (command === "draft") return openDraft();
    if (command === "evidence") return evidence();
    void send(command);
  }
  const canRun = inCase && selectedSkill.command !== "/ask" && selectedSkill.command !== "/redact";
  return (
    <section className="conversation">
      <div className="chatTop between">
        <div className="inline">
          <Sparkles size={17} />
          <b>Case agent</b>
          <span className="subtle">/</span>
          <span>{item?.id ?? "General"}</span>
        </div>
        <button
          className="inline newThread"
          disabled={isRunning || (!messages.length && !message)}
          onClick={() => {
            setMessage("");
            onNewChat();
          }}
          title="Clear conversation"
        >
          <MessageSquarePlus size={16} />
          New chat
        </button>
      </div>
      {hint}
      <div className="thread" ref={list} aria-live="polite">
        {!messages.length ? (
          <div className="welcomeAI">
            <AgentVisual />
            <h1>{item?.title ?? "Ask about AusBank"}</h1>
            <p>{item?.summary ?? "Explore the demo bank’s products, controls and business results."}</p>
            {item && (
              <div className="casePath" aria-label="Case workflow">
                <span>
                  <Files size={16} />
                  Records
                </span>
                <i />
                <span>
                  <ShieldCheck size={16} />
                  {item.protocol?.owner ?? "Risk"}
                </span>
                <i />
                <span>
                  <FilePenLine size={16} />
                  Your sign-off
                </span>
              </div>
            )}
            <div className="starters">
              {(inCase
                ? actions
                : [{ name: "Business overview", command: "/ask Describe AusBank business results", Icon: Globe }]
              ).map(({ name, command, Icon }) => (
                <button key={name} disabled={isRunning} onClick={() => act(command)}>
                  <Icon size={17} />
                  {name}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) =>
            m.role === "user" ? (
              <div className="question" key={m.id}>
                {m.content}
              </div>
            ) : (
              <article className="answer" key={m.id}>
                <div className="answerTitle">
                  <Sparkles size={16} />
                  AusBank{" "}
                  <small>
                    {m.event?.eventType === "agent.failed"
                      ? "Run failed"
                      : m.event?.code === "offline_fallback"
                        ? "Offline fallback"
                        : m.event?.route}
                  </small>
                </div>
                {!!m.steps?.length && (
                  <details className="agentSteps" open={i === messages.length - 1}>
                    <summary>
                      {m.steps.length} tool calls ·{" "}
                      {m.event?.eventType === "agent.failed"
                        ? "Run interrupted"
                        : m.steps.some((s) => s.code === "stage_draft")
                          ? "Draft prepared"
                          : "Case checks"}
                    </summary>
                    {m.steps.map((s) => (
                      <div key={s.id}>
                        <Check size={15} />
                        <span>{s.summary}</span>
                        <small>{s.elapsedMs} ms</small>
                      </div>
                    ))}
                  </details>
                )}
                {!m.content && isRunning && (
                  <p role="status">{m.steps?.length ? "Preparing answer…" : "Checking request…"}</p>
                )}
                <FormattedResponse
                  content={m.sources?.length ? m.content.replace(/\nSources · [\w, -]+$/, "") : m.content}
                  isStreaming={isRunning && i === messages.length - 1}
                />
                {item &&
                  !hasNote &&
                  !item.approval &&
                  !isRunning &&
                  m.event?.eventType === "agent.completed" &&
                  m.steps?.some((s) => s.code === "reconcile_evidence") && (
                    <button
                      className="useAnswer"
                      onClick={() => openDraft(m.content.replace(/^## /gm, "").split("\nSources ·")[0])}
                    >
                      <FilePenLine size={15} /> Edit and review this answer
                    </button>
                  )}
                <AnswerTools item={m} inspect={inspect} source={source} />
              </article>
            )
          )
        )}
      </div>
      <div className="composeArea">
        {redactions.length > 0 && <small role="status">Hidden before analysis · {redactions.join(", ")}</small>}
        {messages.length > 0 && item && (
          <div className="followUps">
            {actions.map((a) => (
              <button key={a.command} disabled={isRunning} onClick={() => act(a.command)}>
                {a.name}
              </button>
            ))}
          </div>
        )}
        <form
          className="promptBox"
          onSubmit={(e) => {
            e.preventDefault();
            if (!message.trim() && canRun && !isRunning) void send(selectedSkill.command);
            else submit();
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              show(false);
              dismiss(true);
            }
          }}
        >
          {visible && (
            <div className="skillPicker" id="skill-list" role="listbox" aria-label="Agent skills">
              {options.map((s, i) => (
                <button
                  type="button"
                  key={s.id}
                  role="option"
                  id={"skill-" + i}
                  aria-selected={cursor === i}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(s.id)}
                >
                  <b>{s.command}</b>
                  {s.command === "/ask" ? "Agent · choose tools for me" : s.name}
                </button>
              ))}
            </div>
          )}
          <textarea
            ref={field}
            rows={2}
            aria-label="Support prompt"
            aria-controls={visible ? "skill-list" : undefined}
            aria-activedescendant={visible ? "skill-" + cursor : undefined}
            placeholder={
              inCase
                ? "Give the agent a goal, ask a question or type / for skills…"
                : "Ask about AusBank or type / for skills…"
            }
            maxLength={12000}
            value={message}
            onChange={(e) => {
              choose(0);
              show(false);
              dismiss(false);
              setMessage(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (visible) {
                if (e.key === "Escape") {
                  show(false);
                  dismiss(true);
                  return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  choose((cursor + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
                  return;
                }
                if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
                  e.preventDefault();
                  pick(options[cursor]?.id ?? options[0].id);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="between">
            <div className="inline">
              <button
                className="skillButton inline"
                type="button"
                aria-expanded={visible}
                aria-label={"Skills · " + selectedSkill.command}
                onClick={() => {
                  show(!visible);
                  dismiss(visible);
                  choose(0);
                  field.current?.focus();
                }}
              >
                <SquareSlash size={16} />
                {selectedSkill.command === "/ask" ? "Agent" : selectedSkill.command.slice(1)}
                <ChevronDown size={13} />
              </button>
              <button className="provider inline" type="button" onClick={settings} title="Provider settings">
                <i />
                {provider}
              </button>
            </div>
            <button
              type="submit"
              className="submitAI"
              aria-label="Send to agent"
              disabled={isRunning || (!message.trim() && !canRun)}
            >
              <ArrowUp size={20} />
            </button>
          </div>
        </form>
        <small className="privacy">
          <ShieldCheck size={13} />
          Synthetic data only · Verify answers before acting
        </small>
      </div>
    </section>
  );
}
