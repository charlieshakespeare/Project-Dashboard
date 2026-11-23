import { useState } from "react";
import { X } from "lucide-react";
import { parseDuration, formatDuration } from "../syntax.js";

const ACCENT = "#92D050";
const CONSTRAINT_TYPES = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"];

function toDateInput(iso) {
  return iso ? iso.slice(0, 10) : "";
}
function fromDateInput(value, time = "08:00:00") {
  return value ? `${value}T${time}` : null;
}

/** predecessors/successors are pre-resolved by the caller: [{ linkId, type, lagMin, lagFormat, otherTaskName, otherDisplayId }]. */
export function TaskInfoDialog({ task, isSummary, calendars, predecessors, successors, onSave, onClose, onManageCalendars }) {
  const [name, setName] = useState(task.name ?? "");
  const [durationText, setDurationText] = useState(formatDuration(task.duration_min));
  const [mode, setMode] = useState(task.mode);
  const [manualStart, setManualStart] = useState(toDateInput(task.manual_start));
  const [manualFinish, setManualFinish] = useState(toDateInput(task.manual_finish));
  const [constraintType, setConstraintType] = useState(task.constraint_type ?? "");
  const [constraintDate, setConstraintDate] = useState(toDateInput(task.constraint_date));
  const [deadline, setDeadline] = useState(toDateInput(task.deadline));
  const [calendarId, setCalendarId] = useState(task.calendar_id ?? "");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [isKeyMilestone, setIsKeyMilestone] = useState(!!task.is_key_milestone);
  const [isPhase, setIsPhase] = useState(!!task.is_phase);
  const [error, setError] = useState("");

  const handleSave = () => {
    const parsedDuration = parseDuration(durationText);
    if (parsedDuration.error) { setError(parsedDuration.error); return; }
    const patch = {
      name,
      duration_min: parsedDuration.minutes,
      is_milestone: parsedDuration.isMilestone || task.is_milestone,
      mode,
      manual_start: mode === "manual" ? fromDateInput(manualStart) : null,
      manual_finish: mode === "manual" ? fromDateInput(manualFinish) : null,
      constraint_type: constraintType || null,
      constraint_date: constraintType ? fromDateInput(constraintDate) : null,
      deadline: fromDateInput(deadline),
      calendar_id: calendarId || null,
      notes,
      is_key_milestone: isKeyMilestone,
      is_phase: isSummary ? isPhase : task.is_phase,
    };
    onSave(patch);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-lg rounded-lg bg-white p-5 shadow-xl max-h-[85vh] overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <span className="xb-head text-sm text-black">Task information</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={16} /></button>
        </div>

        <div className="space-y-3">
          <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Duration"><input value={durationText} onChange={(e) => setDurationText(e.target.value)} placeholder="5d" className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>
            <Field label="Scheduling">
              <select value={mode} onChange={(e) => setMode(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm outline-none">
                <option value="auto">Automatic</option>
                <option value="manual">Manual</option>
              </select>
            </Field>
          </div>

          {mode === "manual" && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Manual start"><input type="date" value={manualStart} onChange={(e) => setManualStart(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>
              <Field label="Manual finish"><input type="date" value={manualFinish} onChange={(e) => setManualFinish(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Field label="Constraint">
              <select value={constraintType} onChange={(e) => setConstraintType(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm outline-none">
                <option value="">None (ASAP)</option>
                {CONSTRAINT_TYPES.filter((c) => c !== "ASAP").map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Constraint date">
              <input type="date" value={constraintDate} onChange={(e) => setConstraintDate(e.target.value)} disabled={!constraintType}
                className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50" />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Deadline"><input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>
            <Field label="Calendar">
              <div className="flex items-center gap-2">
                <select value={calendarId} onChange={(e) => setCalendarId(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm outline-none">
                  <option value="">Schedule default</option>
                  {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {onManageCalendars && <button type="button" onClick={onManageCalendars} className="shrink-0 whitespace-nowrap text-[11px] text-gray-400 hover:text-gray-700 hover:underline">Manage…</button>}
              </div>
            </Field>
          </div>

          <Field label="Notes"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>

          <div className="flex gap-4 text-xs text-gray-600">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={isKeyMilestone} onChange={(e) => setIsKeyMilestone(e.target.checked)} /> Key milestone (dashboard)</label>
            {isSummary && <label className="flex items-center gap-1.5"><input type="checkbox" checked={isPhase} onChange={(e) => setIsPhase(e.target.checked)} /> Phase (dashboard)</label>}
          </div>

          {(predecessors.length > 0 || successors.length > 0) && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <LinkTable title="Predecessors" rows={predecessors} />
              <LinkTable title="Successors" rows={successors} />
            </div>
          )}

          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={handleSave} className="xb-head rounded px-3 py-1.5 text-sm text-black" style={{ background: ACCENT }}>Save</button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="text-[11px] text-gray-400">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function LinkTable({ title, rows }) {
  return (
    <div className="rounded border border-gray-200">
      <div className="border-b border-gray-100 px-2 py-1 text-gray-400">{title}</div>
      {rows.length === 0 ? (
        <div className="px-2 py-1 text-gray-300">None</div>
      ) : rows.map((r) => (
        <div key={r.linkId} className="flex justify-between px-2 py-1 text-gray-600">
          <span className="truncate">{r.otherDisplayId} {r.otherTaskName}</span>
          <span className="text-gray-400">{r.type}{r.lagMin ? ` ${r.lagMin > 0 ? "+" : ""}${r.lagMin}m` : ""}</span>
        </div>
      ))}
    </div>
  );
}
