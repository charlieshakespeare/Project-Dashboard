import { useState } from "react";
import { X, Plus } from "lucide-react";
import { parseDuration, formatDuration } from "../syntax.js";
import { deriveProgressPatch, validateProgressPatch } from "./progress.js";

const ACCENT = "#92D050";
const CONSTRAINT_TYPES = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"];
// No human-readable label exists anywhere else in the codebase for these —
// every other call site just prints the bare 2-letter code.
const LINK_TYPE_LABELS = { FS: "Finish-to-Start", SS: "Start-to-Start", FF: "Finish-to-Finish", SF: "Start-to-Finish" };
function predDraftKey(d) { return `${d.taskId}|${d.type}|${d.lagMin}|${d.lagFormat}`; }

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
export function TaskInfoDialog({ task, isSummary, calendars, predecessors, successors, taskOptions, onSave, onClose, onManageCalendars, contractorLocked = false }) {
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
  const [predDrafts, setPredDrafts] = useState(() => predecessors.map((p) => ({ taskId: p.otherTaskId, type: p.type, lagMin: p.lagMin ?? 0, lagFormat: p.lagFormat ?? "working" })));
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

    const predTaskIds = predDrafts.map((d) => d.taskId);
    if (new Set(predTaskIds).size !== predTaskIds.length) { setError("The same predecessor is picked more than once."); return; }
    if (predDrafts.some((d) => !d.taskId)) { setError("Pick a task for every predecessor row (or remove the empty one)."); return; }

    // Only passed along when it actually differs from what the dialog opened with —
    // makeSetPredecessorsCommand deletes-and-reinserts every incoming link
    // unconditionally, which would otherwise mint new link ids for no reason on
    // every save even when the user never touched the predecessor list.
    const originalKeys = predecessors.map((p) => predDraftKey({ taskId: p.otherTaskId, type: p.type, lagMin: p.lagMin ?? 0, lagFormat: p.lagFormat ?? "working" })).sort();
    const draftKeys = predDrafts.map(predDraftKey).sort();
    const predecessorEdits = JSON.stringify(originalKeys) === JSON.stringify(draftKeys)
      ? null
      : predDrafts.map((d) => ({ predTaskId: d.taskId, type: d.type, lagMin: d.lagMin, lagFormat: d.lagFormat }));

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
    onSave(patch, predecessorEdits);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-lg rounded-lg bg-white p-5 shadow-xl max-h-[85vh] overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <span className="xb-head text-sm text-black">Task information</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size="1rem" /></button>
        </div>

        <div className="space-y-3">
          {contractorLocked && (
            <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[0.6875rem] text-amber-700">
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
                {onManageCalendars && <button type="button" onClick={onManageCalendars} className="shrink-0 whitespace-nowrap text-[0.6875rem] text-gray-400 hover:text-gray-700 hover:underline">Manage…</button>}
              </div>
            </Field>
          </div>

          <div className="rounded border border-gray-100 p-2">
            <div className="mb-1.5 text-[0.6875rem] font-medium text-gray-500">Progress</div>
            {isSummary ? (
              <p className="text-[0.6875rem] text-gray-400">% Complete is rolled up from this group's tasks — edit it on the tasks themselves.</p>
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

          <div className="grid grid-cols-2 gap-2 text-xs">
            {contractorLocked ? (
              <LinkTable title="Predecessors" rows={predecessors} />
            ) : (
              <PredecessorEditor drafts={predDrafts} onChange={setPredDrafts} taskOptions={taskOptions} />
            )}
            {successors.length > 0 && <LinkTable title="Successors" rows={successors} />}
          </div>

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
      <span className="text-[0.6875rem] text-gray-400">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

/** Editable predecessor list — a "+ Add predecessor" row-of-dropdowns UI
    (task name, link type, lag in minutes) rather than the grid's typed
    "4FS+3d" syntax, so picking a predecessor here needs no syntax to learn.
    `drafts`/`onChange` are plain local dialog state; resolving them into a
    real makeSetPredecessorsCommand call happens in handleSave. */
function PredecessorEditor({ drafts, onChange, taskOptions }) {
  function update(i, patch) {
    onChange(drafts.map((d, idx) => (idx === i ? { ...d, ...patch } : d)));
  }
  function remove(i) {
    onChange(drafts.filter((_, idx) => idx !== i));
  }
  function add() {
    const usedIds = new Set(drafts.map((d) => d.taskId));
    const next = taskOptions.find((t) => !usedIds.has(t.id));
    if (!next) return;
    onChange([...drafts, { taskId: next.id, type: "FS", lagMin: 0, lagFormat: "working" }]);
  }
  const canAddMore = drafts.length < taskOptions.length;

  return (
    <div className="rounded border border-gray-200">
      <div className="flex items-center justify-between border-b border-gray-100 px-2 py-1 text-gray-400">
        Predecessors
        {canAddMore && <button type="button" onClick={add} className="text-gray-400 hover:text-black"><Plus size="0.75rem" /></button>}
      </div>
      {drafts.length === 0 ? (
        <div className="px-2 py-1 text-gray-300">{taskOptions.length === 0 ? "No other tasks to link to yet." : "None"}</div>
      ) : (
        drafts.map((d, i) => {
          const usedByOthers = new Set(drafts.filter((_, idx) => idx !== i).map((o) => o.taskId));
          return (
            <div key={i} className="flex items-center gap-1 border-t border-gray-50 px-2 py-1">
              <select value={d.taskId ?? ""} onChange={(e) => update(i, { taskId: e.target.value })}
                className="min-w-0 flex-1 rounded border border-gray-200 bg-white px-1 py-0.5 text-gray-700 outline-none">
                {taskOptions.filter((t) => !usedByOthers.has(t.id) || t.id === d.taskId).map((t) => (
                  <option key={t.id} value={t.id}>{t.displayId} {t.name}</option>
                ))}
              </select>
              <select value={d.type} onChange={(e) => update(i, { type: e.target.value })}
                className="shrink-0 rounded border border-gray-200 bg-white px-1 py-0.5 text-gray-600 outline-none">
                {Object.entries(LINK_TYPE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
              <input type="number" value={d.lagMin} onChange={(e) => update(i, { lagMin: Number(e.target.value) || 0 })} title="Lag (minutes)"
                className="w-14 shrink-0 rounded border border-gray-200 px-1 py-0.5 text-gray-600 outline-none" />
              <button type="button" onClick={() => remove(i)} className="shrink-0 text-gray-300 hover:text-red-500"><X size="0.75rem" /></button>
            </div>
          );
        })
      )}
    </div>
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
