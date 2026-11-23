import { Undo2, Redo2, ZoomIn, ZoomOut, Lock, Unlock, Plus, Upload, Star, ListPlus } from "lucide-react";

const ACCENT = "#92D050";
const ZOOM_LEVELS = ["days", "weeks", "months", "quarters"];
const ZOOM_LABELS = { days: "Days", weeks: "Weeks", months: "Months", quarters: "Quarters" };

const SAVE_LABEL = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved changes", failed: "Save failed" };
const SAVE_COLOR = { saved: "#6B7280", saving: "#6B7280", unsaved: "#B45309", failed: "#C81E1E" };

export function ScheduleToolbar({
  schedules, activeScheduleId, onSelectSchedule, onSetPrimary,
  canEdit, isEditing, lockedByOther, onToggleEdit,
  saveStatus, canUndo, canRedo, undoLabel, redoLabel, onUndo, onRedo,
  zoom, onZoomChange, onNewSchedule, onImportSchedule, onAddTask,
}) {
  const active = schedules.find((s) => s.id === activeScheduleId);
  const zoomIdx = ZOOM_LEVELS.indexOf(zoom);

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-2">
      <select value={activeScheduleId ?? ""} onChange={(e) => onSelectSchedule(e.target.value)}
        className="rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none">
        {schedules.map((s) => (
          <option key={s.id} value={s.id}>{s.name} · {s.kind}{s.is_primary ? " · Primary" : ""}</option>
        ))}
      </select>
      {active && !active.is_primary && canEdit && (
        <button onClick={() => onSetPrimary(active.id)} title="Set as primary" className="text-gray-400 hover:text-amber-500">
          <Star size={14} />
        </button>
      )}

      <button onClick={onNewSchedule} title="New schedule" className="rounded p-1.5 text-gray-500 hover:bg-gray-100"><Plus size={14} /></button>
      <button onClick={onImportSchedule} title="Import MS Project XML" className="rounded p-1.5 text-gray-500 hover:bg-gray-100"><Upload size={14} /></button>

      <span className="h-4 w-px bg-gray-200" />

      {canEdit && (
        lockedByOther ? (
          <span className="flex items-center gap-1 rounded bg-red-50 px-2 py-1 text-xs text-red-600"><Lock size={12} /> {lockedByOther}</span>
        ) : (
          <button onClick={onToggleEdit}
            className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${isEditing ? "xb-head text-black" : "text-gray-600 border border-gray-200 hover:bg-gray-50"}`}
            style={isEditing ? { background: ACCENT } : undefined}>
            {isEditing ? <Unlock size={12} /> : <Lock size={12} />} {isEditing ? "Editing" : "Edit"}
          </button>
        )
      )}

      {isEditing && (
        <>
          <button onClick={onAddTask} title="Add task" className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">
            <ListPlus size={13} /> Add task
          </button>
          <button onClick={onUndo} disabled={!canUndo} title={undoLabel ? `Undo ${undoLabel}` : "Undo"}
            className="rounded p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><Undo2 size={14} /></button>
          <button onClick={onRedo} disabled={!canRedo} title={redoLabel ? `Redo ${redoLabel}` : "Redo"}
            className="rounded p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><Redo2 size={14} /></button>
          <span className="text-xs" style={{ color: SAVE_COLOR[saveStatus] }}>{SAVE_LABEL[saveStatus]}</span>
        </>
      )}

      <span className="ml-auto flex items-center gap-1 text-xs text-gray-500">
        <button onClick={() => onZoomChange(ZOOM_LEVELS[Math.max(0, zoomIdx - 1)])} disabled={zoomIdx === 0}
          className="rounded p-1 hover:bg-gray-100 disabled:opacity-30"><ZoomOut size={13} /></button>
        <span className="w-16 text-center">{ZOOM_LABELS[zoom]}</span>
        <button onClick={() => onZoomChange(ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, zoomIdx + 1)])} disabled={zoomIdx === ZOOM_LEVELS.length - 1}
          className="rounded p-1 hover:bg-gray-100 disabled:opacity-30"><ZoomIn size={13} /></button>
      </span>
    </div>
  );
}

export { ZOOM_LEVELS };
