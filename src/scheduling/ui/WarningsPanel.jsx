import { useState } from "react";
import { ChevronDown, ChevronUp, AlertTriangle } from "lucide-react";

function describeWarning(w, tasksById) {
  const nameOf = (id) => tasksById[id]?.name || "(untitled)";
  switch (w.type) {
    case "cycle":
      return { label: `Circular dependency: ${w.taskIds.map(nameOf).join(" → ")}`, taskIds: w.taskIds };
    case "constraint-conflict":
      return { label: `${nameOf(w.taskId)}: can't satisfy its ${w.constraintType} constraint`, taskIds: [w.taskId] };
    case "deadline-missed":
      return { label: `${nameOf(w.taskId)}: finishes after its deadline`, taskIds: [w.taskId] };
    case "actual-finish-before-start":
      return { label: `${nameOf(w.taskId)}: actual finish is before its actual start`, taskIds: [w.taskId] };
    case "actual-after-status-date":
      return { label: `${nameOf(w.taskId)}: has an actual date after the status date`, taskIds: [w.taskId] };
    case "missing-parent":
      return { label: `${nameOf(w.taskId)}: its parent task no longer exists`, taskIds: [w.taskId] };
    case "link-missing-task":
      return { label: "A dependency link references a task that no longer exists", taskIds: [] };
    default:
      return { label: w.type, taskIds: w.taskId ? [w.taskId] : [] };
  }
}

export function WarningsPanel({ warnings, tasksById, onSelectTask }) {
  const [open, setOpen] = useState(true);
  if (!warnings.length) return null;

  return (
    <div className="border-t border-amber-200 bg-amber-50">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-amber-800">
        <AlertTriangle size="0.8125rem" />
        <span className="xb-head">{warnings.length} warning{warnings.length === 1 ? "" : "s"}</span>
        <span className="ml-auto">{open ? <ChevronUp size="0.8125rem" /> : <ChevronDown size="0.8125rem" />}</span>
      </button>
      {open && (
        <div className="max-h-32 overflow-y-auto px-3 pb-2">
          {warnings.map((w, i) => {
            const { label, taskIds } = describeWarning(w, tasksById);
            return (
              <button key={i} onClick={() => taskIds[0] && onSelectTask(taskIds[0])}
                className="block w-full truncate text-left text-xs text-amber-700 hover:text-amber-900 py-0.5">
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
