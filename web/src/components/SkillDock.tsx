import { Bot, ClipboardCheck, FileSearch, Handshake, MessageSquareText, ScanText, ShieldAlert } from "lucide-react";
import type { Skill } from "../lib/types";

type SkillDockProps = {
  selectedSkill: Skill;
  skills: Skill[];
  onSelectSkill: (skill: Skill) => void;
};

const iconByCommand = {
  "/ask": MessageSquareText,
  "/auto": Bot,
  "/diagnose": ClipboardCheck,
  "/handoff": Handshake,
  "/investigate": FileSearch,
  "/redact": ScanText,
  "/risk": ShieldAlert
};

export function SkillDock({ selectedSkill, skills, onSelectSkill }: SkillDockProps) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>Skills</h2>
        <span>{selectedSkill.command}</span>
      </div>

      <div className="skill-grid">
        {skills.map((skill) => {
          const Icon = iconByCommand[skill.command as keyof typeof iconByCommand] ?? MessageSquareText;

          return (
            <button
              className={skill.id === selectedSkill.id ? "skill-button selected" : "skill-button"}
              key={skill.id}
              onClick={() => onSelectSkill(skill)}
              type="button"
              title={skill.description}
            >
              <Icon size={18} />
              <span>{skill.command}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
