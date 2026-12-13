import type { AgentSocket } from "../hooks/useAgentSocket";
import type { SupportCase } from "../lib/types";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, CheckCircle2, GraduationCap, Pause, RotateCcw } from "lucide-react";
import { Orb, Review, Trace } from "./Workbench";
import { card, initial, lessons, mark, practiceTrace, reminders, steps, type Progress } from "../lib/jobCoach";
import "./jobCoach.css";

type Props = { progress: Progress; save: (p: Progress) => void; close: () => void; startWork: () => void };
export function JobCoach({ progress: p, save, close, startWork }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [feedback, tell] = useState("");
  const [opened, read] = useState(false);
  const [draft, drafted] = useState(false);
  const [point, select] = useState("started");
  const [title, hint] = lessons[p.step];
  const index = steps.indexOf(p.step);
  const welcome = p.step === "Welcome",
    finished = p.step === "Finished";
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    dialog.current?.scrollTo(0, 0);
  }, [p.step]);
  function pause() {
    save({ ...p, paused: true });
    close();
  }
  function next() {
    tell("");
    read(false);
    drafted(false);
    select("started");
    save(mark(p, true));
  }
  function miss(message: string) {
    tell(message);
    save(mark(p, false));
  }
  function option(label: string, error?: string) {
    return (
      <button className="choice" onClick={() => (error ? miss(error) : next())}>
        {label}
        <ArrowRight size={16} />
      </button>
    );
  }
  function finish(tips: boolean) {
    save({ ...p, paused: true, tips });
    close();
    if (tips) startWork();
  }
  return (
    <dialog
      ref={dialog}
      className="training"
      aria-labelledby="lesson-title"
      onCancel={(e) => {
        e.preventDefault();
        pause();
      }}
    >
      <div className="trainBar">
        <span>
          <GraduationCap size={19} /> AusBank coach
        </span>
        <button onClick={pause}>
          {!finished && <Pause size={14} />}
          {welcome ? "Skip for now" : finished ? "Close" : "Pause"}
        </button>
      </div>
      {!welcome && <progress max={steps.length - 2} value={index - 1} aria-label="Practice completed" />}
      <div className="lesson">
        {(welcome || finished) && <Orb />}
        <div className="kicker">
          {welcome ? "Guided practice" : finished ? "7 of 7 complete" : index + " / 7   ·   " + p.step}
        </div>
        <h1 ref={heading} tabIndex={-1} id="lesson-title">
          {title}
        </h1>
        <p>{hint}</p>
        {welcome && (
          <>
            <div className="trainNotes">
              <b>1. Find the urgent case</b>
              <b>2. Verify evidence and inspect a trace</b>
              <b>3. Practise a safe handoff</b>
            </div>
            <button className="solid" onClick={next}>
              Start practice <ArrowRight size={17} />
            </button>
            <small>Practice stays in this browser. It uses no plan credits and changes no case records.</small>
          </>
        )}
        {p.step === "Prioritise" && (
          <>
            <button
              className="choice"
              onClick={() =>
                miss(
                  "A pending entry may need follow-up. The other customer reports a purchase they did not make, which could mean further activity."
                )
              }
            >
              <span>
                <b>CASE-DUP-4550 · Low</b>
                <br />
                Two matching fares, one pending
              </span>
              <ArrowRight size={17} />
            </button>
            <button className="choice" onClick={next}>
              <span>
                <b>CASE-CARD-7712 · High</b>
                <br />
                Unrecognised digital purchase
              </span>
              <ArrowRight size={17} />
            </button>
          </>
        )}
        {p.step === "Analyse" && (
          <>
            <div className="trainNotes">
              <b>
                {card.id} · {card.title}
              </b>
              {card.summary}
            </div>
            {option("Analyse case")}
            {option("Draft note", "Start with an assessment so you have evidence to put in the note.")}
          </>
        )}
        {p.step === "Verify" && (
          <>
            <button className="link" aria-expanded={opened} onClick={() => read(!opened)}>
              <BookOpen size={16} /> {opened ? "Hide intake" : "Open dispute intake"}
            </button>
            {opened && (
              <>
                <div className="trainNotes">
                  <b>Card dispute intake · 7712</b>
                  {card.safeEvidence}
                </div>
                {option("A$184.22 on 2 July")}
                {option(
                  "A$184.22 on 12 July",
                  "The amount matches but the date differs. Check both fields before you proceed."
                )}
              </>
            )}
          </>
        )}
        {p.step === "Protect" && (
          <>
            {option(
              "A security code supplied by the customer",
              "Even a volunteered security code must stay out of the note. Use the masked reference and transaction details."
            )}
            {option("Masked card reference, date and disputed amount")}
            {option(
              "A screenshot showing the full card number",
              "The full number is unnecessary. Use a masked reference instead."
            )}
          </>
        )}
        {p.step === "Trace" && (
          <>
            <small>Example run · Select a point or its matching label.</small>
            <Trace
              events={practiceTrace}
              activeId={point}
              onSelect={(id) => {
                select(id);
                tell("");
              }}
            />
            <div className="traceKeys">
              {["started", "routed", "completed"].map((id, i) => (
                <button
                  key={id}
                  aria-pressed={id === point}
                  onClick={() => {
                    select(id);
                    tell("");
                  }}
                >
                  {i + 1} · {id}
                </button>
              ))}
            </div>
            <button
              className="solid"
              onClick={() =>
                point === "routed"
                  ? next()
                  : miss(
                      point === "started"
                        ? "The first event records the start. Look for the decision that follows it."
                        : "Completion confirms the answer was returned. Look one event earlier for the route."
                    )
              }
            >
              Check selection
            </button>
          </>
        )}
        {p.step === "Escalate" && (
          <>
            {draft && (
              <div className="trainNotes" role="status">
                <b>Draft · Fraud response</b>Card ending 7712. Customer disputes A$184.22 on 2 July at
                DIGITAL-GOODS-INTL. Possible credential exposure. Please review urgently.
              </div>
            )}
            <Review
              item={card}
              busy={false}
              run={() => {
                drafted(true);
                tell("");
              }}
              record={async () => {
                if (draft) next();
                else miss("Draft the handoff first. Compare the note with the intake, then confirm both checks.");
              }}
            />
          </>
        )}
        {p.step === "Apply" && (
          <>
            {option(
              "Confirm a duplicate debit and promise a refund",
              "The pending fare has not settled. You cannot confirm two posted debits or promise a refund."
            )}
            {option(
              "Close the case because the pending fare will disappear",
              "A pending fare can still post. Explain what would trigger a follow-up."
            )}
            {option("Report one posted fare and flag a review if both settle")}
          </>
        )}
        {feedback && (
          <div role="alert" className="feedback">
            {feedback}
          </div>
        )}
        {finished && (
          <>
            <div className="trainNotes">
              <b>
                <CheckCircle2 size={17} />{" "}
                {p.revisit.length ? "What to remember" : "All decisions correct on the first try"}
              </b>
              {p.revisit.map((s) => (
                <span key={s}>{reminders[s]}</span>
              ))}
            </div>
            <button className="solid" onClick={() => finish(true)}>
              Work a case with hints <ArrowRight size={16} />
            </button>
            <button className="link" onClick={() => finish(false)}>
              Continue independently
            </button>
            <button
              className="replay"
              onClick={() => {
                save({ ...initial, step: "Prioritise" });
              }}
            >
              <RotateCcw size={14} /> Practise again
            </button>
          </>
        )}
        {!welcome && !finished && <small>Practice only · Pause anytime and resume from Coach.</small>}
      </div>
    </dialog>
  );
}

export function CaseHint({
  agent,
  item,
  hide,
  run,
  inspect,
  evidence,
  verified
}: {
  agent: AgentSocket;
  item?: SupportCase;
  hide: () => void;
  run: (command: string) => void;
  inspect: (id: string) => void;
  evidence: () => void;
  verified: boolean;
}) {
  const recent = agent.audits[0];
  const done = (command: string) =>
    agent.audits.findIndex(
      (e) =>
        e.command === command &&
        e.eventType === "agent.completed" &&
        e.code === "ok" &&
        e.route !== "Sensitive input"
    );
  const assessment = done("/auto"),
    handoff = done("/handoff");
  const review = () =>
    document.querySelector(".inspector .review")?.scrollIntoView({ block: "center", behavior: "smooth" });
  function tip(text: string, action?: string, go?: () => void) {
    return (
      <aside className="guideTip" aria-label="Case coach">
        <div className="line">
          <strong>Coach · Next step</strong>
          <button onClick={hide}>Hide hints</button>
        </div>
        <span aria-live="polite">{text}</span>
        {action && (
          <button className="link" onClick={go}>
            {action} →
          </button>
        )}
      </aside>
    );
  }
  if (!item) return tip("Choose a case from the queue. Start with a high priority case that still needs review.");
  if (["escalated", "resolved"].includes(item.status))
    return tip(
      "Review recorded as " + item.status + ". Check the audit trail in Records or choose another open case."
    );
  if (agent.isRunning) return tip("Wait for the result. Check the route before relying on the answer.");
  if (recent?.eventType === "agent.failed" || recent?.code === "offline_fallback")
    return tip(
      "The provider did not complete this run. Inspect the route and recovery steps before continuing.",
      "Inspect run",
      () => inspect(recent.runId!)
    );
  if (recent?.route === "Sensitive input")
    return tip("Remove sensitive details from your question. Use only masked references and synthetic data.");
  if (assessment < 0)
    return tip(
      "Start by identifying the issue. Compare the agent’s assessment with the original evidence.",
      "Analyse this case",
      () => run("/auto")
    );
  if (!verified)
    return tip(
      "Compare dates, amounts and status against the case record. Flag any mismatch for review.",
      "Read case evidence",
      evidence
    );
  if (item.protocol?.urgent && (handoff < 0 || handoff > assessment))
    return tip(
      "This case needs " +
        item.protocol.owner +
        ". Check the draft for unnecessary identifiers before escalating.",
      "Draft a handoff",
      () => run("/handoff")
    );
  return tip(
    (item.protocol?.urgent
      ? "Compare the draft to the evidence. Record an escalation only after both checks."
      : "Resolve only when the evidence supports both checks. Leave uncertain cases open for review.") +
      " No external action is taken.",
    "Go to review",
    review
  );
}
