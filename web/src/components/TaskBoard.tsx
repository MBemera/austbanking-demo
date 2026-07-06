import { CheckCircle2, Circle, LoaderCircle } from "lucide-react";
import type { SupportTask } from "../lib/types";

type TaskBoardProps = {
  tasks: SupportTask[];
  onChangeStatus: (taskId: string, status: SupportTask["status"]) => Promise<void>;
  onOpenTask: (task: SupportTask) => void;
};

const statusOptions: Array<{ label: string; value: SupportTask["status"] }> = [
  { label: "To do", value: "todo" },
  { label: "Doing", value: "doing" },
  { label: "Done", value: "done" }
];

export function TaskBoard({ tasks, onChangeStatus, onOpenTask }: TaskBoardProps) {
  return (
    <section className="panel task-panel">
      <div className="panel-heading">
        <h2>Control Tasks</h2>
        <span>{tasks.filter((task) => task.status !== "done").length} open</span>
      </div>

      <div className="task-list">
        {tasks.map((task) => {
          const Icon = task.status === "done" ? CheckCircle2 : task.status === "doing" ? LoaderCircle : Circle;

          return (
            <div className={`task-row ${task.status}`} key={task.id}>
              <button
                className="task-open"
                onClick={() => onOpenTask(task)}
                title="Open control task details"
                type="button"
              >
                <Icon size={18} />
                <span>
                  <strong>{task.title}</strong>
                  <small>
                    {task.controlFamily} · {task.owner} · due {task.dueAt}
                  </small>
                </span>
              </button>

              <div aria-label={`Status for ${task.id}`} className="task-status-picker" role="group">
                {statusOptions.map((option) => (
                  <button
                    className={task.status === option.value ? "active" : ""}
                    key={option.value}
                    onClick={() => onChangeStatus(task.id, option.value)}
                    type="button"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
