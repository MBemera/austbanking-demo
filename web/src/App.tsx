import { JobCoach, CaseHint } from "./components/JobCoach";
import { coachKey, restore, isCoachCommand, shouldWelcome, type Progress } from "./lib/jobCoach";
import { GraduationCap } from "lucide-react";
import { RunLog } from "./components/RunLog";
import { Activity } from "lucide-react";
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
import { Landmark, Inbox, ChartColumn, Settings2, FolderOpen, ListChecks, CircleHelp } from "lucide-react";
import { InfoDialog, type InfoDialogContent } from "./components/InfoDialog";
import { TaskBoard } from "./components/TaskBoard";

export function App() {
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
  const agent = useAgentSocket(jobKey, !!model);
  useEffect(() => {
    if (agent.audits.length)
      setEvents((old) =>
        [...agent.audits, ...old.filter((e) => !agent.audits.some((a) => a.id === e.id))]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 100)
      );
  }, [agent.audits]);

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
            show("Cases");
            void handleSendMessage(
              `/risk Review control task ${task.id} (${task.title}). Control family: ${task.controlFamily}. Notes: ${task.notes}`
            );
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
    const resolution = resolveCommand(rawMessage, bootstrapData.skills, selectedSkill, selectedCase);

    if (!resolution.ok) {
      agent.appendNote(resolution.display, resolution.note);
      return;
    }

    // Quick actions apply to this turn only.
    await agent.runAgent(resolution.content, resolution.skill, selectedCase, resolution.display);
  }

  async function recordReview(decision: string, checks: boolean[]) {
    if (!selectedCase) return;
    const id = selectedCase.id;
    try {
      const res = await fetch("/api/cases/" + encodeURIComponent(id) + "/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, checks })
      });
      if (!res.ok) throw Error();
      const { event, status } = await res.json();
      setEvents((old) => [event, ...old].slice(0, 100));
      setSelectedCase((old) => (old?.id === id ? { ...old, status } : old));
      setBootstrapData(
        (old) => old && { ...old, cases: old.cases.map((c) => (c.id === id ? { ...c, status } : c)) }
      );
    } catch {
      fail("Review could not be saved. Reload to check the latest status.");
    }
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
        <b>
          <Landmark />
          AusBank
        </b>
        <nav>
          {["Cases", "Records", "Controls", "Analytics", "Logs", "Settings"].map((name, i) => {
            const Icon = [Inbox, FolderOpen, ListChecks, ChartColumn, Activity, Settings2][i];
            return (
              <button
                aria-current={page === name ? "page" : undefined}
                key={name}
                onClick={() => (name === "Logs" ? inspect("") : show(name))}
              >
                <Icon size={17} />
                {name}
              </button>
            );
          })}
        </nav>
        <div className="coachLinks">
          <button className="coachLaunch" onClick={openCoach} title="How to do this job · /coach">
            <GraduationCap size={18} />
            {coach.paused && coach.step !== "Finished" && coach.step !== "Welcome" ? "Resume coach" : "Coach"}
          </button>
          <button aria-label="How the workspace works" onClick={handleOpenHelp}>
            <CircleHelp size={16} />
            <span className="providerText">
              {model ? "ChatGPT" : bootstrapData.model.simulation ? "Offline" : "OpenRouter"} · Demo
            </span>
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
        <div className="board">
          <aside className="queue">
            <input
              type="search"
              aria-label="Find a case"
              placeholder="Find a case or priority…"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <CaseQueue
              cases={bootstrapData.cases.filter((c) =>
                Object.values(c).join(" ").toLowerCase().includes(query.trim().toLowerCase())
              )}
              onOpenSourcePath={handleOpenSourcePath}
              onSelectCase={handleSelectCase}
              onSelectGeneral={handleSelectGeneral}
              selectedCase={selectedCase}
            />
          </aside>
          <ChatPanel
            coach={openCoach}
            hint={
              coach.tips && (
                <CaseHint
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
            classification={agent.classification}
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
            {selectedCase && (
              <Review
                record={recordReview}
                key={jobKey}
                item={selectedCase}
                busy={agent.isRunning}
                run={handleSendMessage}
              />
            )}
            <Trace events={agent.audits} />
            {agent.audits[0]?.runId && (
              <button className="link" onClick={() => inspect(agent.audits[0].runId!)}>
                Inspect last run →
              </button>
            )}
            <button className="link" onClick={() => inspect(selectedCase?.id ?? "General")}>
              View run history →
            </button>
            <button className="link" onClick={() => show("Records")}>
              View evidence and audit history →
            </button>
          </aside>
        </div>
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
