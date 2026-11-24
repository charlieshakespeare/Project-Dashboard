import { useState } from "react";
import { X } from "lucide-react";
import { parseDuration, formatDuration } from "../syntax.js";
import { deriveProgressPatch, validateProgressPatch } from "./progress.js";

const ACCENT = "#92D050";
const CONSTRAINT_TYPES = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"];

function toDateInput(iso) {
  return iso ? iso.slice(0, 10) : "";
}
function fromDateInput(value, time = "08:00:00") {
  return value ? `${value}T${time}` : null;
}

/** predecessors/successors are pre-resolved by the caller: [{ linkId, type, lagMin, lagFormat, otherTaskName, otherDisplayId }].
    contractorLocked (PB-6): a contractor-kind schedule's logic/durations/progress come only
    from imports — every field here is disabled except Key milestone, Phase, and the XBURO
    comment, and Save only ever writes those three regardless of what the (disabled, inert)
    other fields show. */
export function TaskInfoDialog({ task, isSummary, calendars, predecessors, successors, onSave, onClose, onManageCalendars, contractorLocked = false }) {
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
  const [percentText, setPercentText] = useState(String(task.percent_complete ?? 0));
  const [actualStart, setActualStart] = useState(toDateInput(task.actual_start));
  const [actualFinish, setActualFinish] = useState(toDateInput(task.actual_finish));
  const [remainingText, setRemainingText] = useState(formatDuration(task.remaining_min ?? Math.round((task.duration_min ?? 0) * (1 - (task.percent_complete ?? 0) / 100))));
  const [xbComment, setXbComment] = useState(task.extra?.xb_comment ?? "");
  const [error, setError] = useState("");

  const handleSave = () => {
    if (contractorLocked) {
      onSave({ is_key_milestone: isKeyMilestone, is_phase: isSummary ? isPhase : task.is_phase, extra: { ...task.extra, xb_comment: xbComment } });
      return;
    }
    const parsedDuration = parseDuration(durationText);
    if (parsedDuration.error) { setError(parsedDuration.error); return; }

    // Progress fields: only feed deriveProgressPatch the ones that actually
    // changed from the task's current row, so (e.g.) an untouched % Complete
    // doesn't get re-"entered" and spuriously re-trigger its own rule.
    const progressEdits = {};
    const nextActualStart = fromDateInput(actualStart);
    const nextActualFinish = fromDateInput(actualFinish);
    const nextPercent = Number(percentText) || 0;
    if (nextActualStart !== task.actual_start) progressEdits.actual_start = nextActualStart;
    if (nextActualFinish !== task.actual_finish) progressEdits.actual_finish = nextActualFinish;
    if (nextPercent !== (task.percent_complete ?? 0)) progressEdits.percent_complete = nextPercent;
    if (!isSummary) {
      const parsedRemaining = parseDuration(remainingText);
      if (parsedRemaining.error) { setError(parsedRemaining.error); return; }
      if (parsedRemaining.minutes !== (task.remaining_min ?? Math.round((task.duration_min ?? 0) * (1 - (task.percent_complete ?? 0) / 100)))) {
        progressEdits.remaining_min = parsedRemaining.minutes;
      }
    }

    if (progressEdits.actual_start === null && task.actual_start != null) {
      if (!window.confirm("Clearing the actual start also clears this task's progress (actual finish, % complete). Continue?")) return;
    }

    const progressPatch = Object.keys(progressEdits).length ? deriveProgressPatch(task, progressEdits) : {};
    const progressError = validateProgressPatch(task, progressPatch);
    if (progressError) { setError(progressError.error); return; }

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
      extra: { ...task.extra, xb_comment: xbComment },
      ...progressPatch,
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
          {contractorLocked && (
            <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-700">
              This is a contractor schedule — logic, durations and progress come from the contractor's file and can't be edited here. Only the dashboard fields below are yours to set.
            </p>
          )}
          <Field label="Name"><input value={name} disabled={contractorLocked} onChange={(e) => setName(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Duration"><input value={durationText} disabled={contractorLocked} onChange={(e) => setDurationText(e.target.value)} placeholder="5d" className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
            <Field label="Scheduling">
              <select value={mode} disabled={contractorLocked} onChange={(e) => setMode(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400">
                <option value="auto">Automatic</option>
                <option value="manual">Manual</option>
              </select>
            </Field>
          </div>

          {mode === "manual" && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Manual start"><input type="date" value={manualStart} disabled={contractorLocked} onChange={(e) => setManualStart(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
              <Field label="Manual finish"><input type="date" value={manualFinish} disabled={contractorLocked} onChange={(e) => setManualFinish(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Field label="Constraint">
              <select value={constraintType} disabled={contractorLocked} onChange={(e) => setConstraintType(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400">
                <option value="">None (ASAP)</option>
                {CONSTRAINT_TYPES.filter((c) => c !== "ASAP").map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Constraint date">
              <input type="date" value={constraintDate} onChange={(e) => setConstraintDate(e.target.value)} disabled={contractorLocked || !constraintType}
                className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Deadline"><input type="date" value={deadline} disabled={contractorLocked} onChange={(e) => setDeadline(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
            <Field label="Calendar">
              <div className="flex items-center gap-2">
                <select value={calendarId} disabled={contractorLocked} onChange={(e) => setCalendarId(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400">
                  <option value="">Schedule default</option>
                  {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {onManageCalendars && <button type="button" onClick={onManageCalendars} className="shrink-0 whitespace-nowrap text-[11px] text-gray-400 hover:text-gray-700 hover:underline">Manage…</button>}
              </div>
            </Field>
          </div>

          <div className="rounded border border-gray-100 p-2">
            <div className="mb-1.5 text-[11px] font-medium text-gray-500">Progress</div>
            {isSummary ? (
              <p className="text-[11px] text-gray-400">% Complete is rolled up from this group's tasks — edit it on the tasks themselves.</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="% Complete"><input type="number" min={0} max={100} value={percentText} disabled={contractorLocked} onChange={(e) => setPercentText(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
                  <Field label="Remaining duration"><input value={remainingText} disabled={contractorLocked} onChange={(e) => setRemainingText(e.target.value)} placeholder="5d" className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Field label="Actual start"><input type="date" value={actualStart} disabled={contractorLocked} onChange={(e) => setActualStart(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
                  <Field label="Actual finish"><input type="date" value={actualFinish} disabled={contractorLocked} onChange={(e) => setActualFinish(e.target.value)} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>
                </div>
              </>
            )}
          </div>

          <Field label="Notes"><textarea value={notes} disabled={contractorLocked} onChange={(e) => setNotes(e.target.value)} rows={3} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none disabled:bg-gray-50 disabled:text-gray-400" /></Field>

          <Field label="XBURO comment (dashboard)"><textarea value={xbComment} onChange={(e) => setXbComment(e.target.value)} rows={2} className="w-full rounded border border-gray-200 px-2 py-1 text-sm outline-none" /></Field>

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
