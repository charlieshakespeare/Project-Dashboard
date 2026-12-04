import { useState } from "react";
import { Undo2, Redo2, ZoomIn, ZoomOut, Lock, Unlock, Plus, Upload, Star, ListPlus, CalendarDays, CloudRain, Settings2, Flag, Filter, CheckCircle2, Download, RefreshCw, Link2Off } from "lucide-react";
import { ColumnChooser } from "./ColumnChooser.jsx";
import { FILTER_KEYS, FILTER_LABELS } from "./progress.js";

const ACCENT = "#92D050";
const ZOOM_LEVELS = ["days", "weeks", "months", "quarters"];
const ZOOM_LABELS = { days: "Days", weeks: "Weeks", months: "Months", quarters: "Quarters" };
const BASELINE_NUMBERS = Array.from({ length: 11 }, (_, i) => i);

function ScheduleSettingsPopover({ options, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const unstartedAfterStatusDate = options.unstartedAfterStatusDate ?? true;
  const criticalFloatThreshold = options.criticalFloatThreshold ?? 0;

  return (
    <span className="relative">
      <button onClick={() => setOpen((o) => !o)} title="Schedule settings" className="rounded p-1.5 text-gray-500 hover:bg-gray-100"><Settings2 size="0.875rem" /></button>
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 w-64 rounded border border-gray-200 bg-white p-2 shadow-lg">
          <label className="mb-2 flex items-start gap-1.5 text-[0.6875rem] text-gray-600">
            <input type="checkbox" disabled={disabled} checked={unstartedAfterStatusDate}
              onChange={(e) => onChange({ ...options, unstartedAfterStatusDate: e.target.checked })} />
            Unstarted work can't be scheduled before the status date
          </label>
          <label className="block text-[0.6875rem] text-gray-600">
            Critical float threshold (minutes)
            <input type="number" disabled={disabled} value={criticalFloatThreshold}
              onChange={(e) => onChange({ ...options, criticalFloatThreshold: Number(e.target.value) || 0 })}
              className="mt-1 w-full rounded border border-gray-200 px-1.5 py-1 text-[0.6875rem] outline-none disabled:bg-gray-50" />
          </label>
        </div>
      )}
    </span>
  );
}

/** "Dashboard sync" settings section (PB-8) — sync on/off, PC milestone picker,
    manual "Sync now", last-synced time, and unlink. Primary-schedule-only:
    disabled with an explanatory tooltip otherwise, same disabled-not-hidden
    convention the rest of this toolbar already uses for isEditing-gated controls. */
function DashboardSyncPopover({ options, onChange, isPrimary, milestoneTasks, syncing, onSyncNow, onUnlinkSync }) {
  const [open, setOpen] = useState(false);
  const syncEnabled = options.sync_enabled ?? true;
  const disabled = !isPrimary;
  const lastSyncedAt = options.last_synced_at ? new Date(options.last_synced_at).toLocaleString() : null;

  return (
    <span className="relative">
      <button onClick={() => setOpen((o) => !o)} title="Dashboard sync" disabled={disabled}
        className="flex items-center gap-1 rounded p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-30">
        <RefreshCw size="0.875rem" className={syncing ? "animate-spin" : undefined} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 w-72 rounded border border-gray-200 bg-white p-2 shadow-lg">
          {disabled ? (
            <p className="text-[0.6875rem] text-gray-400">Only the primary schedule syncs to the dashboard. Use the star next to the schedule picker to make this one primary.</p>
          ) : (
            <>
              <label className="mb-2 flex items-start gap-1.5 text-[0.6875rem] text-gray-600">
                <input type="checkbox" checked={syncEnabled}
                  onChange={(e) => onChange({ ...options, sync_enabled: e.target.checked })} />
                Sync to dashboard
              </label>
              <label className="mb-2 block text-[0.6875rem] text-gray-600">
                PC milestone
                <select disabled={!syncEnabled} value={options.pc_task_uid ?? ""}
                  onChange={(e) => onChange({ ...options, pc_task_uid: e.target.value === "" ? null : Number(e.target.value) })}
                  className="mt-1 w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[0.6875rem] outline-none disabled:bg-gray-50">
                  <option value="">Schedule finish (no milestone pinned)</option>
                  {milestoneTasks.map((t) => <option key={t.uid} value={t.uid}>{t.name}</option>)}
                </select>
              </label>
              <button onClick={onSyncNow} disabled={!syncEnabled || syncing}
                className="mb-1.5 w-full rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50 disabled:opacity-40">
                {syncing ? "Syncing…" : "Sync to dashboard now"}
              </button>
              <p className="mb-2 text-[0.625rem] text-gray-400">{lastSyncedAt ? `Last synced ${lastSyncedAt}` : "Not yet synced"}</p>
              <button onClick={onUnlinkSync} className="flex w-full items-center gap-1 rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-red-600 hover:bg-red-50">
                <Link2Off size="0.75rem" /> Unlink from dashboard
              </button>
            </>
          )}
        </div>
      )}
    </span>
  );
}

const SAVE_LABEL = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved changes", failed: "Save failed" };
const SAVE_COLOR = { saved: "#6B7280", saving: "#6B7280", unsaved: "#B45309", failed: "#C81E1E" };

/** "Wet days recorded: N" + a click-to-filter-by-date-range popover. wetDays: [{start_date,name}]. */
function WetDayCounter({ wetDays }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const filtered = wetDays.filter((d) => (!from || d.start_date >= from) && (!to || d.start_date <= to));

  return (
    <span className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-gray-500 hover:bg-gray-100">
        <CloudRain size="0.8125rem" /> Wet days recorded: {wetDays.length}
      </button>
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 w-56 rounded border border-gray-200 bg-white p-2 shadow-lg">
          <div className="mb-1.5 flex gap-1 text-[0.6875rem]">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full rounded border border-gray-200 px-1 py-0.5 outline-none" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full rounded border border-gray-200 px-1 py-0.5 outline-none" />
          </div>
          <div className="max-h-32 overflow-y-auto text-[0.6875rem] text-gray-600">
            {filtered.length === 0 ? <p className="text-gray-300">None in range.</p> : filtered.map((d, i) => <div key={i}>{d.start_date}</div>)}
          </div>
          <p className="mt-1 text-[0.625rem] text-gray-400">{filtered.length} in range</p>
        </div>
      )}
    </span>
  );
}

function RecordWetDayPopover({ onSubmit }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");

  function submit() {
    const dates = text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (dates.length) onSubmit(dates, note.trim());
    setOpen(false); setText(new Date().toISOString().slice(0, 10)); setNote("");
  }

  return (
    <span className="relative">
      <button onClick={() => setOpen((o) => !o)} title="Record wet day(s)" className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">
        <CloudRain size="0.8125rem" /> Record wet day(s)
      </button>
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 w-60 rounded border border-gray-200 bg-white p-2 shadow-lg">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Dates, one per line or comma-separated"
            className="mb-1.5 w-full rounded border border-gray-200 px-1.5 py-1 text-[0.6875rem] outline-none" />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="mb-1.5 w-full rounded border border-gray-200 px-1.5 py-1 text-[0.6875rem] outline-none" />
          <div className="flex justify-end gap-1.5">
            <button onClick={() => setOpen(false)} className="rounded border border-gray-200 px-2 py-0.5 text-[0.6875rem] text-gray-600 hover:bg-white">Cancel</button>
            <button onClick={submit} className="xb-head rounded px-2 py-0.5 text-[0.6875rem] text-black" style={{ background: ACCENT }}>Record</button>
          </div>
        </div>
      )}
    </span>
  );
}

export function ScheduleToolbar({
  schedules, activeScheduleId, onSelectSchedule, onSetPrimary,
  canEdit, isEditing, lockedByOther, onToggleEdit,
  saveStatus, canUndo, canRedo, undoLabel, redoLabel, onUndo, onRedo,
  zoom, onZoomChange, onNewSchedule, onImportSchedule, onAddTask,
  onOpenCalendars, wetDays, onRecordWetDay,
  statusDate, onSetStatusDate, scheduleOptions, onSetScheduleOptions,
  baselineRows, displayBaselineNumber, onDisplayBaselineChange, onOpenBaselines,
  trackingView, onToggleTracking, progressLine, onToggleProgressLine,
  visibleColumns, onColumnsChange, filterKey, onFilterChange,
  onUpdateAsScheduled, hasSelection,
  isContractor, onImportUpdate, onOpenCompare, canCompare,
  page, onPageChange, onExportXml,
  isPrimary, milestoneTasks, syncing, onSyncNow, onUnlinkSync,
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
          <Star size="0.875rem" />
        </button>
      )}

      <button onClick={onNewSchedule} title="New schedule" className="rounded p-1.5 text-gray-500 hover:bg-gray-100"><Plus size="0.875rem" /></button>
      <button onClick={onImportSchedule} title="Import MS Project XML" className="rounded p-1.5 text-gray-500 hover:bg-gray-100"><Upload size="0.875rem" /></button>
      <button onClick={onExportXml} title="Export → MS Project XML (.xml)" className="flex items-center gap-1 rounded p-1.5 text-gray-500 hover:bg-gray-100"><Download size="0.875rem" /></button>
      <button onClick={onOpenCalendars} title="Calendars" className="flex items-center gap-1 rounded p-1.5 text-gray-500 hover:bg-gray-100"><CalendarDays size="0.875rem" /></button>
      <WetDayCounter wetDays={wetDays} />

      {isContractor && (
        <button onClick={onImportUpdate} disabled={!isEditing} title={isEditing ? undefined : "Click Edit first"}
          className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-40">
          <Upload size="0.8125rem" /> Import update
        </button>
      )}
      {canCompare && (
        <button onClick={onOpenCompare} className="rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">Compare</button>
      )}
      {isContractor && (
        <span className="flex gap-1 rounded border border-gray-200 p-0.5 text-xs">
          <button onClick={() => onPageChange("schedule")} className={`rounded px-2 py-0.5 ${page === "schedule" ? "xb-head text-black" : "text-gray-500"}`} style={page === "schedule" ? { background: ACCENT } : undefined}>Schedule</button>
          <button onClick={() => onPageChange("quality")} className={`rounded px-2 py-0.5 ${page === "quality" ? "xb-head text-black" : "text-gray-500"}`} style={page === "quality" ? { background: ACCENT } : undefined}>Quality checks</button>
        </span>
      )}

      <span className="h-4 w-px bg-gray-200" />

      {canEdit && (
        lockedByOther ? (
          <span className="flex items-center gap-1 rounded bg-red-50 px-2 py-1 text-xs text-red-600"><Lock size="0.75rem" /> {lockedByOther}</span>
        ) : (
          <button onClick={onToggleEdit}
            className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${isEditing ? "xb-head text-black" : "text-gray-600 border border-gray-200 hover:bg-gray-50"}`}
            style={isEditing ? { background: ACCENT } : undefined}>
            {isEditing ? <Unlock size="0.75rem" /> : <Lock size="0.75rem" />} {isEditing ? "Editing" : "Edit"}
          </button>
        )
      )}

      {isEditing && (
        <>
          <button onClick={onAddTask} title="Add task" className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">
            <ListPlus size="0.8125rem" /> Add task
          </button>
          <RecordWetDayPopover onSubmit={onRecordWetDay} />
          <button onClick={onUndo} disabled={!canUndo} title={undoLabel ? `Undo ${undoLabel}` : "Undo"}
            className="rounded p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><Undo2 size="0.875rem" /></button>
          <button onClick={onRedo} disabled={!canRedo} title={redoLabel ? `Redo ${redoLabel}` : "Redo"}
            className="rounded p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><Redo2 size="0.875rem" /></button>
          <span className="text-xs" style={{ color: SAVE_COLOR[saveStatus] }}>{SAVE_LABEL[saveStatus]}</span>
        </>
      )}

      <span className="h-4 w-px bg-gray-200" />

      <span className="flex items-center gap-1 text-xs text-gray-500">
        <span>Status date</span>
        <input type="date" value={statusDate ? statusDate.slice(0, 10) : ""} disabled={!isEditing}
          onChange={(e) => onSetStatusDate(e.target.value || null)}
          className="rounded border border-gray-200 px-1.5 py-1 text-xs outline-none disabled:bg-gray-50" />
      </span>
      <ScheduleSettingsPopover options={scheduleOptions} onChange={onSetScheduleOptions} disabled={!isEditing} />
      <DashboardSyncPopover options={scheduleOptions} onChange={onSetScheduleOptions} isPrimary={isPrimary}
        milestoneTasks={milestoneTasks} syncing={syncing} onSyncNow={onSyncNow} onUnlinkSync={onUnlinkSync} />

      {isEditing && (
        <button onClick={onUpdateAsScheduled} disabled={!hasSelection || !statusDate} title="Update as scheduled to status date"
          className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-40">
          <CheckCircle2 size="0.8125rem" /> Update as scheduled
        </button>
      )}

      <span className="h-4 w-px bg-gray-200" />

      <span className="flex items-center gap-1 text-xs text-gray-500">
        <Flag size="0.8125rem" />
        <select value={displayBaselineNumber ?? ""} onChange={(e) => onDisplayBaselineChange(e.target.value === "" ? null : Number(e.target.value))}
          className="rounded border border-gray-200 bg-white px-1.5 py-1 text-xs outline-none">
          <option value="">No baseline</option>
          {BASELINE_NUMBERS.map((n) => {
            const b = baselineRows.find((r) => r.number === n);
            return b ? <option key={n} value={n}>{n}{b.name ? ` — ${b.name}` : ""}</option> : null;
          })}
        </select>
      </span>
      <button onClick={onOpenBaselines} className="rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">Baselines…</button>
      <button onClick={onToggleTracking} title="Tracking view"
        className={`rounded border px-2 py-1 text-xs ${trackingView ? "border-black text-black xb-head" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
        style={trackingView ? { background: ACCENT } : undefined}>
        Tracking
      </button>
      <button onClick={onToggleProgressLine} title="Progress line"
        className={`rounded border px-2 py-1 text-xs ${progressLine ? "border-black text-black xb-head" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
        style={progressLine ? { background: ACCENT } : undefined}>
        Progress line
      </button>

      <span className="flex items-center gap-1 text-xs text-gray-500">
        <Filter size="0.8125rem" />
        <select value={filterKey} onChange={(e) => onFilterChange(e.target.value)} className="rounded border border-gray-200 bg-white px-1.5 py-1 text-xs outline-none">
          {FILTER_KEYS.map((k) => <option key={k} value={k}>{FILTER_LABELS[k]}</option>)}
        </select>
      </span>
      <ColumnChooser visible={visibleColumns} onChange={onColumnsChange} />

      <span className="ml-auto flex items-center gap-1 text-xs text-gray-500">
        <button onClick={() => onZoomChange(ZOOM_LEVELS[Math.max(0, zoomIdx - 1)])} disabled={zoomIdx === 0}
          className="rounded p-1 hover:bg-gray-100 disabled:opacity-30"><ZoomOut size="0.8125rem" /></button>
        <span className="w-16 text-center">{ZOOM_LABELS[zoom]}</span>
        <button onClick={() => onZoomChange(ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, zoomIdx + 1)])} disabled={zoomIdx === ZOOM_LEVELS.length - 1}
          className="rounded p-1 hover:bg-gray-100 disabled:opacity-30"><ZoomIn size="0.8125rem" /></button>
      </span>
    </div>
  );
}

export { ZOOM_LEVELS };
