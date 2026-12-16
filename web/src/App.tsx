import { reviseNote } from "./lib/caseNote";
import { QuickFind } from "./components/QuickFind";
import { Search, FileText, ChevronRight, PanelRight, MessageCircle, Layers3 } from "lucide-react";
import { JobCoach, CaseHint } from "./components/JobCoach";
import { coachKey, restore, isCoachCommand, shouldWelcome, type Progress } from "./lib/jobCoach";
import { GraduationCap } from "lucide-react";
import { RunLog } from "./components/RunLog";

import { useEffect, useRef, useState } from "react";
import {
  fetchBankDocument,
  fetchBankingData,
  fetchBootstrapData,
  fetchSourceFile,
  fetchSupportCase,
  updateBankDocument,
  updateTaskStatus
} from "./lib/api";
import { resolveCommand } from "./lib/commands";
import { buildDocumentInfo, buildEditSavedInfo, buildHowItWorksInfo, buildSourceInfo } from "./lib/dialogContent";
import type { BankingData, BootstrapData, Skill, SupportCase, SupportCaseSummary, SupportTask } from "./lib/types";
import { useAgentSocket } from "./hooks/useAgentSocket";
import { AuditTrail } from "./components/AuditTrail";
import { BankDataPanel } from "./components/BankDataPanel";
import { CaseQueue } from "./components/CaseQueue";
import { ChatPanel } from "./components/ChatPanel";
import { EvidencePanel } from "./components/EvidencePanel";
import { Analytics, Settings, Trace, Review } from "./components/Workbench";
import { Inbox, CircleHelp } from "lucide-react";
import { InfoDialog, type InfoDialogContent } from "./components/InfoDialog";
import { TaskBoard } from "./components/TaskBoard";

function casePane() {
  return window.matchMedia("(min-width: 1220px)").matches ? "Review" : "Agent";
}

export function App() {
  const [mobile, pane] = useState(casePane);
  const [side, setSide] = useState("Brief");
  const [quick, palette] = useState(false);
  const [reviews, updateReviews] = useState<Record<string, boolean[]>>({});
  const [drafts, write] = useState<Record<string, string>>({});
  const pages = ["Cases", "Records", "Controls", "Analytics", "Logs", "Settings"];
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open],.dialog-backdrop")
      ) {
        e.preventDefault();
        palette(true);
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  function navigate(name: string) {
    if (name === "Cases") pane(selectedCase ? casePane() : "Agent");
    if (name === "Logs") inspect("");
    else show(name);
  }
  function reviewPane() {
    pane("Review");
    setSide("Brief");
    requestAnimationFrame(() =>
      document.querySelector(".inspector .review")?.scrollIntoView({ block: "nearest" })
    );
  }
  const [coach, setCoach] = useState(() => restore(localStorage.getItem(coachKey)));
  const [training, train] = useState(() => shouldWelcome(coach, location.hash, location.search));
  const [checkedRun, checkRun] = useState<Record<string, string>>({});
  function saveCoach(p: Progress) {
    setCoach(p);
    try {
      localStorage.setItem(coachKey, JSON.stringify(p));
    } catch {
      /* Continue in memory when storage is full. */
    }
  }
  function openCoach() {
    setInfoDialog(undefined);
    train(true);
  }
  const [bootstrapData, setBootstrapData] = useState<BootstrapData | null>(null);
  const [selectedCase, setSelectedCase] = useState<SupportCase | undefined>();
  const [selectedSkill, setSelectedSkill] = useState<Skill | undefined>();
  const [bankingData, setBankingData] = useState<BankingData | null>(null);
  const [bankQuery, setBankQuery] = useState("");
  const [infoDialog, setInfoDialog] = useState<InfoDialogContent | undefined>();
  const [tasks, setTasks] = useState<SupportTask[]>([]);
  const jobKey = selectedCase?.id ?? "general";
  const [notes, setNotes] = useState<Record<string, string>>({});
  const note = notes[jobKey] ?? selectedCase?.approval?.note ?? "";
  function editNote(value: string) {
    setNotes(old => ({ ...old, [jobKey]: value }));
    updateReviews(old => ({ ...old, [jobKey]: [] }));
  }
  const [suggestions, propose] = useState<Record<string, string | undefined>>({});
  function receiveDraft(value: string, focus=true) {
    if (!selectedCase || selectedCase.approval) return;
    if (note.trim() && value !== note) propose(old => ({ ...old, [jobKey]: value }));
    else if (!note.trim()) editNote(value);
    if(focus)reviewPane();
  }
  function openDraft(answer?: string) {
    if (!selectedCase) return;
    if (note.trim() || selectedCase.approval) return reviewPane();
    if (answer) return receiveDraft(answer);
    void handleSendMessage("/auto Handle this case");
  }
  const deepLink = /^#run=([0-9a-f-]{36})$/i.exec(location.hash)?.[1] ?? "";
  const [logQuery, setLogQuery] = useState(deepLink);
  const [returnRun, setReturnRun] = useState(() => sessionStorage.getItem("reviewRun"));
  function inspectSettings(id: string) {
    sessionStorage.setItem("reviewRun", id);
    setReturnRun(id);
    show("Settings");
  }
  function inspect(id: string) {
    setLogQuery(id);
    show("Logs");
  }
  const [page, show] = useState(deepLink ? "Logs" : location.search.includes("plan=") ? "Settings" : "Cases");
  useEffect(() => {
    if (deepLink && (page !== "Logs" || logQuery !== deepLink)) history.replaceState(null, "", location.pathname);
  }, [page, logQuery, deepLink]);
  useEffect(() => {
    function followTrace() {
      const id = /^#run=([0-9a-f-]{36})$/i.exec(location.hash)?.[1];
      if (id) inspect(id);
    }
    window.addEventListener("hashchange", followTrace);
    return () => window.removeEventListener("hashchange", followTrace);
  }, []);
  const [model, setModel] = useState("");
  const [error, fail] = useState("");
  const [compact, toggle] = useState(localStorage.getItem("compact") === "true");
  const [query, search] = useState("");
  const [auditEvents, setEvents] = useState<BootstrapData["auditEvents"]>([]);
  const request = useRef(0),
    bankRequest = useRef(0);
  const agent = useAgentSocket(jobKey, !!model, (event) => {
    setEvents((old) => [event, ...old.filter((e) => e.id !== event.id)].slice(0, 100));
  });

  useEffect(() => {
    let live = true;
    Promise.all([fetchBootstrapData(), fetch("/api/plan").then((r) => r.json())])
      .then(async ([data, plan]) => {
        const first = data.cases[0] ? await fetchSupportCase(data.cases[0].id) : undefined;
        if (!live) return;
        setModel(plan.model ?? "");
        setEvents(data.auditEvents);
        setSelectedCase(first);
        setTasks(data.tasks);
        setBootstrapData(data);
        setSelectedSkill(data.skills.find((s) => s.command === "/ask") ?? data.skills[0]);
      })
      .catch(() => fail("Cannot load the workspace. Check the local server."));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    setBankQuery("");
    void handleBankSearch("");
  }, [selectedCase?.id]);

  async function handleTaskStatusChange(taskId: string, status: SupportTask["status"]) {
    try {
      setTasks(await updateTaskStatus(taskId, status));
    } catch {
      fail("Task update failed.");
    }
  }

  async function handleBankSearch(query: string) {
    const id = ++bankRequest.current;
    try {
      const result = await fetchBankingData({ caseId: selectedCase?.id, query });
      if (id === bankRequest.current) setBankingData(result);
    } catch {
      if (id === bankRequest.current) fail("Cannot load bank data.");
    }
  }

  async function handleOpenDocument(documentId: string) {
    setInfoDialog({
      title: "Opening DB record",
      description: "Loading the selected local database record into a readable popup."
    });

    try {
      const document = await fetchBankDocument(documentId);
      setInfoDialog(buildDocumentInfo(document, saveDocumentEdit));
    } catch {
      setInfoDialog({
        title: "DB record unavailable",
        description:
          "The app tried to open the selected local database record, but the server could not return it.",
        details: [
          "No customer action was taken.",
          "Try another record or restart the local server if this repeats."
        ]
      });
    }
  }

  async function saveDocumentEdit(documentId: string, body: string, reason: string) {
    const result = await updateBankDocument(documentId, { body, reason });
    checkRun({});
    setBankingData(await fetchBankingData({ caseId: selectedCase?.id, query: bankQuery || undefined }));
    setInfoDialog(buildEditSavedInfo(result));
  }

  async function handleOpenSourcePath(sourcePath: string) {
    setInfoDialog({
      title: "Opening source file",
      description: "Loading the backing cleanroom file into a readable popup.",
      details: [`Path: ${sourcePath}`]
    });

    try {
      const nextSourceFile = await fetchSourceFile(sourcePath);
      setInfoDialog(buildSourceInfo(nextSourceFile));
    } catch {
      setInfoDialog({
        title: "Source file unavailable",
        description:
          "The app tried to open the backing source file, but the server rejected or could not find the path.",
        details: [
          "Only safe knowledge paths inside this cleanroom can be opened.",
          `Requested path: ${sourcePath}`
        ]
      });
    }
  }

  function handleOpenTask(task: SupportTask) {
    setInfoDialog({
      title: `${task.id}: ${task.title}`,
      description: task.notes,
      details: [
        `Control family: ${task.controlFamily}`,
        `Owner: ${task.owner}`,
        `Due: ${task.dueAt}`,
        `Status: ${task.status}`
      ],
      actions: [
        {
          label: "Ask copilot about this control",
          onClick: () => {
            setInfoDialog(undefined);
            const risk = bootstrapData?.skills.find((s) => s.command === "/risk");
            if (!risk || agent.isRunning) {
              fail("Wait for the current run to finish before starting a control review.");
              return;
            }
            handleSelectGeneral();
            show("Cases");
            const prompt = `Review control task ${task.id} (${task.title}). Control family: ${task.controlFamily}. Notes: ${task.notes}`;
            void agent.runAgent(prompt, risk, undefined, "/risk " + prompt);
          }
        }
      ]
    });
  }

  async function handleSelectCase(supportCase: SupportCaseSummary, command = "/ask") {
    const id = ++request.current;
    try {
      const next = await fetchSupportCase(supportCase.id);
      if (request.current === id) {
        setSelectedCase(next);
        pane(casePane());
        setSide("Brief");
        setSelectedSkill(bootstrapData?.skills.find((s) => s.command === command));
        show("Cases");
      }
    } catch {
      fail("Could not open the case.");
    }
  }

  function handleSelectGeneral() {
    request.current++;
    setSelectedCase(undefined);
    pane("Agent");
    setSide("Brief");
    setSelectedSkill(bootstrapData?.skills.find((s) => s.command === "/ask"));
  }

  async function handleSendMessage(rawMessage: string) {
    if (!bootstrapData || !selectedSkill) {
      return;
    }

    if (isCoachCommand(rawMessage)) {
      openCoach();
      return;
    }
    if (selectedCase && note && !selectedCase.approval &&
        /^(?:(?:can you|could you|please) )?(?:make (?:it|this|the (?:note|draft)) (?:shorter|brief|concise)|shorten|use bullets|(?:add|include|append)[: ]+|replace )/i.test(rawMessage)) {
      const revision = reviseNote(note, rawMessage.replace(/^(?:can you|could you) /i, ""), selectedCase);
      if (revision && revision !== note && revision.length <= 8000) {
        agent.appendNote(rawMessage, "I’ve suggested an edit. Compare it with your original before accepting.");
        receiveDraft(revision);
        return;
      }
    }
    const resolution = resolveCommand(rawMessage, bootstrapData.skills, selectedSkill, selectedCase);

    if (!resolution.ok) {
      agent.appendNote(resolution.display, resolution.note);
      return;
    }

    // Wide screens show the case and chat together. Preserve the operator’s active tab.
    if (casePane() === "Agent") pane("Agent");
    // Skill choices are scoped to one turn. Follow-up questions return to agent routing.
    setSelectedSkill(bootstrapData.skills.find(s=>s.command==="/ask")??selectedSkill);
    const selection = request.current;
    const display = rawMessage === "/auto Handle this case" ? "Handle this case" : rawMessage === "/handoff" ? "Handle this case and prepare it for my sign-off." :
      resolution.skill.command === "/ask" ? rawMessage : resolution.display;
    await agent.runAgent(resolution.content, resolution.skill, selectedCase, display, value => {
      if(selection===request.current) receiveDraft(value,false);
      else if(selectedCase && !selectedCase.approval){
        if(note.trim())propose(old=>({...old,[jobKey]:value}));
        else editNote(value);
      }
    });
  }

  async function recordReview(decision: string, checks: boolean[]) {
    if (!selectedCase) return;
    const id = selectedCase.id;
    const res = await fetch("/api/cases/" + encodeURIComponent(id) + "/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, checks, note: decision === "reopened" ? undefined : note })
    });
    if (!res.ok) throw Error(res.status === 400 ? "Use masked details only. Remove sensitive values and try again." : "Could not save. Check the case status before retrying.");
    const { event, status, approval } = await res.json();
    setEvents((old) => [event, ...old].slice(0, 100));
    setSelectedCase((old) => (old?.id === id ? { ...old, status, approval } : old));
    setBootstrapData(
      (old) => old && { ...old, cases: old.cases.map((c) => (c.id === id ? { ...c, status } : c)) }
    );
  }

  const analysisId = agent.audits.find((e) => e.command === "/auto" && e.eventType === "agent.completed")?.runId;
  async function readCoachEvidence() {
    if (!selectedCase || !analysisId) return;
    const selection = request.current;
    try {
      const data = await fetchBankingData({ caseId: jobKey });
      const doc = data.documents.find((d) => d.caseId === jobKey);
      const record = doc ? await fetchBankDocument(doc.id) : undefined;
      if (selection !== request.current) return;
      const rows = data.transactions.filter((t) => t.caseId === jobKey);
      setInfoDialog({
        title: record?.title ?? selectedCase.title,
        description:
          "Compare the case summary with the available evidence. If a detail is missing or inconsistent, keep the review open.",
        details: [
          selectedCase.safeEvidence,
          ...rows.map(
            (t) => t.postedAt + " · " + t.currency + " " + (t.amountCents / 100).toFixed(2) + " · " + t.status
          )
        ],
        bodyLabel: "Case record",
        body: record?.body,
        actions: [
          {
            label: "Something is unclear",
            onClick: () =>
              setInfoDialog({
                title: "Keep this review open",
                description:
                  "Identify the missing or conflicting detail. Ask " +
                  (selectedCase.protocol?.owner ?? "a specialist") +
                  " to review it using only masked references. Do not confirm the checklist yet."
              })
          },
          {
            label: "I checked the evidence",
            onClick: () => {
              checkRun((old) => ({ ...old, [jobKey]: analysisId }));
              setInfoDialog(undefined);
            }
          }
        ]
      });
    } catch {
      setInfoDialog({ title: "Evidence unavailable", description: "Check the local server and try again." });
    }
  }

  function handleOpenHelp() {
    setInfoDialog(buildHowItWorksInfo());
  }

  if (error)
    return (
      <main className="loading-screen" role="alert">
        {error}
        <button onClick={() => location.reload()}>Reload</button>
      </main>
    );
  if (!bootstrapData || !selectedSkill || !bankingData) {
    return <main className="loading-screen">Loading support copilot...</main>;
  }

  return (
    <main className={"desk " + (compact ? "compact" : "")}>
      <header>
        <b className="brand">
          <img alt="" src="/ausbank.svg" />
          AusBank
        </b>
        <nav>
          <button onClick={() => window.location.assign("/threads.html")}>Threads</button>
          <button aria-current={page === "Cases" && mobile !== "Review" ? "page" : undefined}
            onClick={() => navigate("Cases")}>
            <Inbox size={17} /> Cases
          </button>
          {page === "Cases" && (
            <button className="desktopReview" aria-current={mobile === "Review" ? "page" : undefined}
              onClick={reviewPane}>
              <PanelRight size={17} /> Review &amp; sign off
            </button>
          )}
          <select className="toolsMenu" aria-label="More tools" value={page === "Cases" ? "" : page}
            onChange={(event) => navigate(event.target.value)}>
            <option value="" disabled>More tools</option>
            {pages.slice(1).map(name => <option key={name}>{name}</option>)}
          </select>
        </nav>
        <div className="coachLinks">
          <button
            className="launchFind"
            aria-label="Quick actions"
            onClick={() => palette(true)}
            title="Quick actions (Ctrl or ⌘ K)"
          >
            <Search size={16} />
            <kbd>⌘ K</kbd>
          </button>
          <button className="coachLaunch" onClick={openCoach} title="How to do this job · /coach">
            <GraduationCap size={18} />
            {coach.paused && coach.step !== "Finished" && coach.step !== "Welcome" ? "Resume coach" : "Coach"}
          </button>
          <button aria-label="How the workspace works" onClick={handleOpenHelp}>
            <CircleHelp size={16} />
          </button>
        </div>
      </header>
      {page === "Logs" ? (
        <RunLog
          key={logQuery}
          initial={logQuery}
          source={handleOpenSourcePath}
          data={bootstrapData}
          settings={inspectSettings}
          open={(ref, command) => {
            search("");
            const item = bootstrapData.cases.find((c) => c.id === ref);
            if (item) void handleSelectCase(item, command);
            else {
              handleSelectGeneral();
              show("Cases");
              setSelectedSkill(bootstrapData.skills.find((s) => s.command === command));
            }
          }}
        />
      ) : page === "Analytics" ? (
        <Analytics
          inspect={() => inspect("")}
          data={bootstrapData}
          tasks={tasks}
          events={auditEvents}
          open={handleSelectCase}
        />
      ) : page === "Settings" ? (
        <Settings
          hints={coach.tips}
          toggleHints={() => saveCoach({ ...coach, tips: !coach.tips })}
          coach={openCoach}
          back={
            returnRun
              ? () => {
                  inspect(returnRun);
                  setReturnRun(null);
                  sessionStorage.removeItem("reviewRun");
                }
              : undefined
          }
          data={bootstrapData}
          model={model}
          compact={compact}
          toggle={() => {
            toggle(!compact);
            localStorage.setItem("compact", String(!compact));
          }}
        />
      ) : page === "Controls" ? (
        <div className="report">
          <TaskBoard onChangeStatus={handleTaskStatusChange} onOpenTask={handleOpenTask} tasks={tasks} />
        </div>
      ) : page === "Records" ? (
        <div className="report">
          <h1>{selectedCase?.id ?? "All records"}</h1>
          <div className="records">
            <BankDataPanel
              bankingData={bankingData}
              onOpenDocument={handleOpenDocument}
              onOpenSourcePath={handleOpenSourcePath}
              onSearch={handleBankSearch}
              onUpdateQuery={setBankQuery}
              query={bankQuery}
            />
            <EvidencePanel
              allArticles={bootstrapData.articles}
              evidence={agent.evidence}
              onOpenSourcePath={handleOpenSourcePath}
            />
            <AuditTrail auditEvents={auditEvents} inspect={inspect} />
          </div>
        </div>
      ) : (
        <>
          <div className="mobileTabs">
            {["Queue", "Agent", "Review"].map((t, i) => {
              const Icon = [Layers3, MessageCircle, PanelRight][i];
              return (
                <button key={t} aria-pressed={mobile === t} onClick={() => pane(t)}>
                  <Icon size={16} />
                  {t}
                </button>
              );
            })}
          </div>
          <div className="board" data-pane={mobile}>
            <CaseQueue
              cases={bootstrapData.cases}
              selectedCase={selectedCase}
              onSelectCase={handleSelectCase}
              onSelectGeneral={handleSelectGeneral}
              query={query}
              search={search}
            />
            <ChatPanel
              evidence={()=>{pane("Review");setSide("Evidence")}}
              openDraft={openDraft}
              hasNote={!!note.trim()}
              inspect={inspect}
              source={handleOpenSourcePath}
              provider={model ? "ChatGPT" : bootstrapData.model.simulation ? (bootstrapData.model.localChat ? "Local chat" : "Offline demo") : "OpenRouter"}
              settings={() => show("Settings")}
              message={drafts[jobKey] ?? ""}
              setMessage={(text) => write((old) => ({ ...old, [jobKey]: text }))}
              coach={openCoach}
              hint={
                coach.tips && (
                  <CaseHint
                    review={reviewPane}
                    agent={agent}
                    item={selectedCase}
                    run={handleSendMessage}
                    inspect={inspect}
                    hide={() => saveCoach({ ...coach, tips: false })}
                    verified={!!analysisId && checkedRun[jobKey] === analysisId}
                    evidence={readCoachEvidence}
                  />
                )
              }
              key={jobKey}
              isRunning={agent.isRunning}
              messages={agent.messages}
              onNewChat={agent.clearChat}
              onSendMessage={handleSendMessage}
              onSelectSkill={setSelectedSkill}
              redactions={agent.redactions}
              selectedCase={selectedCase}
              selectedSkill={selectedSkill}
              skills={bootstrapData.skills}
            />
            <aside className="inspector">
              <div className="sideNav">
                {["Brief", "Evidence", "Trace"].map((tab) => (
                  <button key={tab} onClick={() => setSide(tab)} aria-pressed={side === tab}>
                    {tab}
                  </button>
                ))}
              </div>
              <div className="sideScroll" hidden={side !== "Brief"}>
                {selectedCase ? (
                  <>
                    <Review
                      progress={{
                        checks: reviews[jobKey] ?? [],
                        set: (checks) => updateReviews((old) => ({ ...old, [jobKey]: checks }))
                      }}
                      record={recordReview}
                      key={jobKey}
                      item={selectedCase}
                      busy={agent.isRunning}
                      note={note}
                      prepare={() => openDraft()}
                      suggestion={suggestions[jobKey]}
                      clearSuggestion={() => propose(old => ({ ...old, [jobKey]: undefined }))}
                      edit={editNote}
                      back={() => pane("Agent")}
                    />
                    <div className="metaCase">
                      <div className="between">
                        <h2>Case details</h2>
                        <button
                          aria-label="Open case source"
                          onClick={() => handleOpenSourcePath(selectedCase.sourcePath)}
                        >
                          <FileText size={16} />
                        </button>
                      </div>
                      <dl>
                        {[
                          ["Status", selectedCase.status],
                          ["Priority", selectedCase.severity],
                          ["Channel", selectedCase.channel],
                          ["Account", selectedCase.accountId ?? "Unlinked"]
                        ].map(([k, v]) => (
                          <div key={k}>
                            <dt>{k}</dt>
                            <dd className={k === "Priority" ? "priority " + v : ""}>
                              {k === "Priority" && <i />}
                              {v}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </>
                ) : (
                  <div className="review">
                    <h2>General support</h2>
                    <p>Ask about products or select a case to start a review.</p>
                  </div>
                )}
                <button className="sideLink" onClick={() => setSide("Evidence")}>
                  <FileText size={16} />
                  View evidence
                  <ChevronRight size={15} />
                </button>
              </div>
              <div className="sideScroll" hidden={side !== "Evidence"}>
                {selectedCase && (
                  <div className="review">
                    <h2>Case evidence</h2>
                    <p>{selectedCase.safeEvidence}</p>
                    {bankingData.documents
                      .filter((d) => d.caseId === jobKey)
                      .map((d) => (
                        <button className="link" key={d.id} onClick={() => handleOpenDocument(d.id)}>
                          {d.title}
                        </button>
                      ))}
                  </div>
                )}
                <button className="sideLink" onClick={() => show("Records")}>
                  Records and audit trail
                  <ChevronRight size={15} />
                </button>
                <EvidencePanel
                  allArticles={bootstrapData.articles}
                  evidence={agent.evidence}
                  onOpenSourcePath={handleOpenSourcePath}
                />
              </div>
              <div className="sideScroll" hidden={side !== "Trace"}>
                <Trace events={agent.audits} />
                {agent.audits[0]?.runId && (
                  <button className="sideLink" onClick={() => inspect(agent.audits[0].runId!)}>
                    Inspect last run
                    <ChevronRight size={15} />
                  </button>
                )}
                <button className="sideLink" onClick={() => inspect(selectedCase?.id ?? "General")}>
                  View run history
                  <ChevronRight size={15} />
                </button>
              </div>
            </aside>
          </div>
        </>
      )}
      {quick && (
        <QuickFind
          close={() => palette(false)}
          items={[
            ...bootstrapData.cases.map((c) => ({
              label: c.title,
              group: c.id,
              go: () => {
                search("");
                void handleSelectCase(c);
              }
            })),
            ...bootstrapData.skills.map((s) => ({
              label: s.command + " " + s.name,
              group: "Choose skill",
              go: () => {
                setSelectedSkill(s);
                navigate("Cases");
                requestAnimationFrame(() =>
                  document.querySelector<HTMLTextAreaElement>(".promptBox textarea")?.focus()
                );
              }
            })),
            { label: "/coach · How to do this job", group: "Practice", go: openCoach },
            ...pages.map((name) => ({ label: name, group: "Open", go: () => navigate(name) }))
          ]}
        />
      )}
      {training && (
        <JobCoach
          progress={coach}
          save={saveCoach}
          close={() => train(false)}
          startWork={() => {
            show("Cases");
            search("");
            const item = bootstrapData.cases.find((c) => !["resolved", "escalated"].includes(c.status));
            if (item) void handleSelectCase(item);
          }}
        />
      )}
      <InfoDialog content={infoDialog} onClose={() => setInfoDialog(undefined)} />
    </main>
  );
}
