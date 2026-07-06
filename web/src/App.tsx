import { useEffect, useMemo, useState } from "react";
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
import {
  buildCaseInfo,
  buildDocumentInfo,
  buildEditSavedInfo,
  buildHowItWorksInfo,
  buildSkillInfo,
  buildSourceInfo
} from "./lib/dialogContent";
import type { BankingData, BootstrapData, Skill, SupportCase, SupportCaseSummary, SupportTask } from "./lib/types";
import { useAgentSocket } from "./hooks/useAgentSocket";
import { AuditTrail } from "./components/AuditTrail";
import { BankDataPanel } from "./components/BankDataPanel";
import { CaseQueue } from "./components/CaseQueue";
import { ChatPanel } from "./components/ChatPanel";
import { EvidencePanel } from "./components/EvidencePanel";
import { Header } from "./components/Header";
import { InfoDialog, type InfoDialogContent } from "./components/InfoDialog";
import { TaskBoard } from "./components/TaskBoard";

export function App() {
  const [bootstrapData, setBootstrapData] = useState<BootstrapData | null>(null);
  const [selectedCase, setSelectedCase] = useState<SupportCase | undefined>();
  const [selectedSkill, setSelectedSkill] = useState<Skill | undefined>();
  const [bankingData, setBankingData] = useState<BankingData | null>(null);
  const [bankQuery, setBankQuery] = useState("");
  const [infoDialog, setInfoDialog] = useState<InfoDialogContent | undefined>();
  const [tasks, setTasks] = useState<SupportTask[]>([]);
  const jobKey = selectedCase?.id ?? "general";
  const agent = useAgentSocket(jobKey);

  useEffect(() => {
    fetchBootstrapData().then((data) => {
      setBootstrapData(data);
      setSelectedSkill(data.skills.find((skill) => skill.command === "/diagnose") ?? data.skills[0]);
      setTasks(data.tasks);

      if (data.cases[0]) {
        fetchSupportCase(data.cases[0].id).then(setSelectedCase);
      }
    });
  }, []);

  useEffect(() => {
    setBankQuery("");
    fetchBankingData({ caseId: selectedCase?.id }).then(setBankingData);
  }, [selectedCase?.id]);

  const auditEvents = useMemo(() => {
    return [...agent.audits, ...(bootstrapData?.auditEvents ?? [])];
  }, [agent.audits, bootstrapData?.auditEvents]);

  async function handleTaskStatusChange(taskId: string, status: SupportTask["status"]) {
    setTasks(await updateTaskStatus(taskId, status));
  }

  async function handleBankSearch(query: string) {
    setBankingData(await fetchBankingData({ caseId: selectedCase?.id, query }));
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
        description: "The app tried to open the selected local database record, but the server could not return it.",
        details: ["No customer action was taken.", "Try another record or restart the local server if this repeats."]
      });
    }
  }

  async function saveDocumentEdit(documentId: string, body: string, reason: string) {
    const result = await updateBankDocument(documentId, { body, reason });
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
        description: "The app tried to open the backing source file, but the server rejected or could not find the path.",
        details: ["Only safe knowledge paths inside this cleanroom can be opened.", `Requested path: ${sourcePath}`]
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
            void handleSendMessage(
              `/risk Review control task ${task.id} (${task.title}). Control family: ${task.controlFamily}. Notes: ${task.notes}`
            );
          }
        }
      ]
    });
  }

  async function handleSelectCase(supportCase: SupportCaseSummary) {
    setInfoDialog({
      title: `Opening ${supportCase.id}`,
      description: "Loading the selected case details from the backend."
    });

    try {
      const nextCase = await fetchSupportCase(supportCase.id);
      setSelectedCase(nextCase);
      setInfoDialog(buildCaseInfo(nextCase));
    } catch {
      setInfoDialog({
        title: "Case unavailable",
        description: "The app tried to load this case from the backend, but the server could not return it.",
        details: [`Case: ${supportCase.id}`]
      });
    }
  }

  function handleSelectGeneral() {
    setSelectedCase(undefined);
    setInfoDialog({
      title: "General business Q&A",
      description:
        "No case is selected. You can ask the copilot general questions about the AusBank business - products, payments, controls, and its synthetic company profile and earnings.",
      details: [
        "The copilot stays on AusBank banking topics and declines anything unrelated.",
        "It remains read-only and cannot move money or change records.",
        "Select a case any time to focus on that case's evidence."
      ]
    });
  }

  function handleSelectSkill(skill: Skill) {
    setSelectedSkill(skill);
    setInfoDialog(buildSkillInfo(skill));
  }

  async function handleSendMessage(rawMessage: string) {
    if (!bootstrapData || !selectedSkill) {
      return;
    }

    const resolution = resolveCommand(rawMessage, bootstrapData.skills, selectedSkill, selectedCase);

    if (!resolution.ok) {
      agent.appendNote(resolution.display, resolution.note);
      return;
    }

    setSelectedSkill(resolution.skill);
    if (resolution.skill.id !== selectedSkill.id) {
      setInfoDialog(buildSkillInfo(resolution.skill));
    }
    await agent.runAgent(resolution.content, resolution.skill, selectedCase, resolution.display);
  }

  async function handleAutoDiagnose() {
    await handleSendMessage("/auto");
  }

  function handleOpenHelp() {
    setInfoDialog(buildHowItWorksInfo());
  }

  if (!bootstrapData || !selectedSkill || !bankingData) {
    return <main className="loading-screen">Loading support copilot...</main>;
  }

  return (
    <main className="app-shell">
      <Header onOpenHelp={handleOpenHelp} />

      <div className="workspace-grid">
        <aside className="left-rail">
          <div className="case-task-column">
            <CaseQueue
              cases={bootstrapData.cases}
              onOpenSourcePath={handleOpenSourcePath}
              onSelectCase={handleSelectCase}
              onSelectGeneral={handleSelectGeneral}
              selectedCase={selectedCase}
            />
            <TaskBoard onChangeStatus={handleTaskStatusChange} onOpenTask={handleOpenTask} tasks={tasks} />
          </div>

          <div className="file-column">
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
            <AuditTrail auditEvents={auditEvents} />
          </div>
        </aside>

        <ChatPanel
          classification={agent.classification}
          isRunning={agent.isRunning}
          messages={agent.messages}
          onAutoDiagnose={handleAutoDiagnose}
          onNewChat={agent.clearChat}
          onSendMessage={handleSendMessage}
          onSelectSkill={handleSelectSkill}
          redactions={agent.redactions}
          selectedCase={selectedCase}
          selectedSkill={selectedSkill}
          skills={bootstrapData.skills}
        />
      </div>

      <InfoDialog content={infoDialog} onClose={() => setInfoDialog(undefined)} />
    </main>
  );
}
