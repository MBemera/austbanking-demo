import type { AppDatabase } from "../../models/database.js";
import type { KnowledgeArticle, Skill, WorkflowStep } from "../../models/types.js";

// Seeded catalog: skills, their workflow steps and approved knowledge articles.
export function listSkills(database: AppDatabase): Skill[] {
  return database
    .prepare(
      "SELECT id, command, name, description, risk_level AS riskLevel, system_prompt AS systemPrompt FROM skills ORDER BY command"
    )
    .all() as Skill[];
}

export function getSkill(database: AppDatabase, skillId: string): Skill | undefined {
  return database
    .prepare(
      "SELECT id, command, name, description, risk_level AS riskLevel, system_prompt AS systemPrompt FROM skills WHERE id = ?"
    )
    .get(skillId) as Skill | undefined;
}

export function listWorkflowSteps(database: AppDatabase, skillId: string): WorkflowStep[] {
  return database
    .prepare(
      "SELECT id, skill_id AS skillId, position, title, instruction FROM workflow_steps WHERE skill_id = ? ORDER BY position"
    )
    .all(skillId) as WorkflowStep[];
}

export function listKnowledgeArticles(database: AppDatabase): KnowledgeArticle[] {
  return database
    .prepare(
      `SELECT id, title, domain, summary, body, source_list AS sourceList,
        sensitivity, content_hash AS contentHash, updated_at AS updatedAt,
        source_path AS sourcePath
       FROM knowledge_articles ORDER BY domain, title`
    )
    .all() as KnowledgeArticle[];
}
