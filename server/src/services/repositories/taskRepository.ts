import type { AppDatabase } from "../../models/database.js";
import type { SupportTask } from "../../models/types.js";

// Control tasks that operators track and move through todo / doing / done.
export function listSupportTasks(database: AppDatabase): SupportTask[] {
  return database
    .prepare(
      `SELECT id, title, owner, due_at AS dueAt, status, control_family AS controlFamily, notes
       FROM support_tasks ORDER BY due_at, id`
    )
    .all() as SupportTask[];
}

export function listOpenSupportTasks(database: AppDatabase, limit: number): SupportTask[] {
  return database
    .prepare(
      `SELECT id, title, owner, due_at AS dueAt, status, control_family AS controlFamily, notes
       FROM support_tasks
       WHERE status != 'done'
       ORDER BY due_at, id
       LIMIT ?`
    )
    .all(limit) as SupportTask[];
}

export function updateTaskStatus(database: AppDatabase, taskId: string, status: SupportTask["status"]): boolean {
  const result = database.prepare("UPDATE support_tasks SET status = ? WHERE id = ?").run(status, taskId);
  return result.changes > 0;
}
