import { useEffect, useMemo, useState } from "react";
import { X, Plus, Trash2, ChevronLeft, ChevronRight } from "lucide-react";
import {
  WEEK_PRESETS, validateIntervals, makeSetWeekPatternCommand, makeAddExceptionCommand,
  makeUpdateExceptionCommand, makeDeleteExceptionCommand, partitionNewExceptions,
  makeAddHolidaysCommand, makeAddShutdownCommand, makeAddRdoCommand, toEngineCalendar,
  makeAssignTemplateCommand, diffTemplateUpdate, makeUpdateFromTemplateCommand,
} from "./calendarCommands.js";
import { makeScheduleMetaCommand } from "./commands.js";
import * as templateDb from "./calendarTemplateDb.js";
import { publicHolidaysForYears, showDaysForLocality, showDayLocalities, holidaysToExceptionRows, holidaysSource } from "../holidays/index.js";
import { MonthPreview } from "./MonthPreview.jsx";

const ACCENT = "#92D050";
const WEEKDAYS = [{ n: 1, label: "Sun" }, { n: 2, label: "Mon" }, { n: 3, label: "Tue" }, { n: 4, label: "Wed" }, { n: 5, label: "Thu" }, { n: 6, label: "Fri" }, { n: 7, label: "Sat" }];
const PRESET_LABELS = { "5-day": "5-day standard", "6-day": "6-day", "7-day": "7-day", "24-hour": "24-hour" };
const HOLIDAY_YEARS = [2026, 2027, 2028, 2029, 2030];

function minToTime(min) { return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`; }
function timeToMin(str) { const [h, m] = str.split(":").map(Number); return h * 60 + m; }
function todayIso() { return new Date().toISOString().slice(0, 10); }

/** Shared between "this schedule's calendar" and a template being edited — onSetWeek
    receives an already-validated week object; the caller decides how to persist it
    (a command for a schedule calendar, a direct write for a template). */
function WeeklyPatternEditor({ week, onSetWeek, disabled }) {
  const [error, setError] = useState("");

  function commit(day, intervals) {
    const err = validateIntervals(intervals);
    if (err) { setError(err); return; }
    setError("");
    onSetWeek({ ...week, [day]: intervals });
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {Object.entries(PRESET_LABELS).map(([key, label]) => (
          <button key={key} disabled={disabled} onClick={() => { setError(""); onSetWeek(WEEK_PRESETS[key]); }}
            className="rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50 disabled:opacity-40">
            {label}
          </button>
        ))}
      </div>
      <div className="space-y-1">
        {WEEKDAYS.map(({ n, label }) => {
          const intervals = week[n] ?? [];
          return (
            <div key={n} className="flex items-center gap-2 text-xs">
              <span className="w-8 shrink-0 text-gray-500">{label}</span>
              <div className="flex flex-1 flex-wrap items-center gap-1.5">
                {intervals.map((iv, i) => (
                  <span key={i} className="flex items-center gap-1 rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5">
                    <input type="time" disabled={disabled} value={minToTime(iv.from)}
                      onChange={(e) => commit(n, intervals.map((x, xi) => xi === i ? { ...x, from: timeToMin(e.target.value) } : x))}
                      className="w-[4.75rem] bg-transparent text-[0.6875rem] outline-none disabled:text-gray-400" />
                    <span className="text-gray-300">–</span>
                    <input type="time" disabled={disabled} value={minToTime(iv.to)}
                      onChange={(e) => commit(n, intervals.map((x, xi) => xi === i ? { ...x, to: timeToMin(e.target.value) } : x))}
                      className="w-[4.75rem] bg-transparent text-[0.6875rem] outline-none disabled:text-gray-400" />
                    {!disabled && (
                      <button onClick={() => commit(n, intervals.filter((_, xi) => xi !== i))} className="text-gray-400 hover:text-red-500"><X size="0.6875rem" /></button>
                    )}
                  </span>
                ))}
                {!disabled && (
                  <button onClick={() => commit(n, [...intervals, { from: 9 * 60, to: 17 * 60 }])}
                    className="rounded border border-dashed border-gray-300 px-1.5 py-0.5 text-[0.6875rem] text-gray-400 hover:border-gray-400 hover:text-gray-600">
                    <Plus size="0.625rem" className="inline" /> Interval
                  </button>
                )}
                {intervals.length === 0 && <span className="text-[0.6875rem] text-gray-300">Non-working</span>}
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="mt-1.5 text-[0.6875rem] text-red-500">{error}</p>}
    </div>
  );
}

/** exceptions: plain array of rows ({id,start_date,end_date,name,working,intervals}). */
function ExceptionsEditor({ exceptions, onAdd, onUpdate, onDelete, disabled }) {
  const [draft, setDraft] = useState(null); // {id,startDate,endDate,name,working} shape, or null when the mini-form is closed
  const [yearFilter, setYearFilter] = useState("all");
  const [error, setError] = useState("");

  const years = useMemo(() => [...new Set(exceptions.map((e) => e.start_date.slice(0, 4)))].sort(), [exceptions]);
  const visible = useMemo(
    () => [...exceptions].filter((e) => yearFilter === "all" || e.start_date.startsWith(yearFilter)).sort((a, b) => a.start_date.localeCompare(b.start_date)),
    [exceptions, yearFilter]
  );

  function startAdd() { setDraft({ id: null, startDate: todayIso(), endDate: todayIso(), name: "", working: false }); setError(""); }
  function startEdit(e) { setDraft({ id: e.id, startDate: e.start_date, endDate: e.end_date, name: e.name ?? "", working: e.working }); setError(""); }

  async function save() {
    const patch = { startDate: draft.startDate, endDate: draft.endDate, name: draft.name, working: draft.working };
    // await works whether the caller is sync (schedule calendar: a command result) or
    // async (template: a direct Supabase write) — awaiting a non-promise just resolves to it.
    const result = await (draft.id ? onUpdate(draft.id, patch) : onAdd(patch));
    if (result?.error) { setError(result.error); return; }
    setDraft(null);
  }

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="rounded border border-gray-200 bg-white px-1.5 py-1 text-[0.6875rem] text-gray-600 outline-none">
          <option value="all">All years</option>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        {!disabled && !draft && <button onClick={startAdd} className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50"><Plus size="0.6875rem" /> Add exception</button>}
      </div>

      {draft && (
        <div className="mb-2 rounded border border-gray-200 bg-gray-50 p-2">
          <div className="grid grid-cols-2 gap-1.5 text-[0.6875rem]">
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Name" className="col-span-2 rounded border border-gray-200 px-1.5 py-1 outline-none" />
            <input type="date" value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} className="rounded border border-gray-200 px-1.5 py-1 outline-none" />
            <input type="date" value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} className="rounded border border-gray-200 px-1.5 py-1 outline-none" />
            <label className="col-span-2 flex items-center gap-1.5 text-gray-600"><input type="checkbox" checked={draft.working} onChange={(e) => setDraft({ ...draft, working: e.target.checked })} /> Working day (override)</label>
          </div>
          {error && <p className="mt-1 text-[0.6875rem] text-red-500">{error}</p>}
          <div className="mt-1.5 flex justify-end gap-1.5">
            <button onClick={() => setDraft(null)} className="rounded border border-gray-200 px-2 py-0.5 text-[0.6875rem] text-gray-600 hover:bg-white">Cancel</button>
            <button onClick={save} className="xb-head rounded px-2 py-0.5 text-[0.6875rem] text-black" style={{ background: ACCENT }}>Save</button>
          </div>
        </div>
      )}

      <div className="max-h-48 overflow-y-auto rounded border border-gray-200">
        {visible.length === 0 ? (
          <div className="px-2 py-3 text-center text-[0.6875rem] text-gray-300">No exceptions{yearFilter !== "all" ? ` in ${yearFilter}` : ""}.</div>
        ) : visible.map((e) => (
          <div key={e.id} className="flex items-center justify-between border-b border-gray-100 px-2 py-1 text-[0.6875rem] last:border-b-0">
            <button disabled={disabled} onClick={() => startEdit(e)} className="flex-1 truncate text-left hover:underline disabled:no-underline">
              <span className={e.working ? "text-gray-700" : "text-gray-500"}>{e.name || "(unnamed)"}</span>
              <span className="ml-2 text-gray-300">{e.start_date === e.end_date ? e.start_date : `${e.start_date} – ${e.end_date}`}</span>
              {e.working && <span className="ml-1.5 rounded bg-green-50 px-1 text-[0.625rem] text-green-700">working</span>}
            </button>
            {!disabled && <button onClick={() => onDelete(e.id)} className="ml-2 text-gray-300 hover:text-red-500"><Trash2 size="0.75rem" /></button>}
          </div>
        ))}
      </div>
    </div>
  );
}

function HolidayPicker({ existingExceptions, onAddMany, disabled }) {
  const [years, setYears] = useState(new Set());
  const [locality, setLocality] = useState("");
  const [preview, setPreview] = useState(null); // { toAdd, duplicates } once "Preview" is clicked

  function buildCandidates() {
    const yearList = [...years];
    const holidays = publicHolidaysForYears(yearList);
    const showDays = locality ? showDaysForLocality(locality, yearList) : [];
    return holidaysToExceptionRows([...holidays, ...showDays]);
  }

  function doPreview() {
    setPreview(partitionNewExceptions(existingExceptions, buildCandidates()));
  }

  function confirm() {
    onAddMany(preview.toAdd);
    setPreview(null);
  }

  const source = holidaysSource();

  return (
    <div className="rounded border border-gray-200 p-2">
      <div className="mb-1.5 text-[0.6875rem] font-medium text-gray-600">Add Queensland public holidays</div>
      <div className="mb-1.5 flex flex-wrap gap-2 text-[0.6875rem] text-gray-600">
        {HOLIDAY_YEARS.map((y) => (
          <label key={y} className="flex items-center gap-1">
            <input type="checkbox" disabled={disabled} checked={years.has(y)}
              onChange={(e) => setYears((prev) => { const n = new Set(prev); e.target.checked ? n.add(y) : n.delete(y); return n; })} /> {y}
          </label>
        ))}
      </div>
      <select value={locality} disabled={disabled} onChange={(e) => setLocality(e.target.value)} className="mb-1.5 w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[0.6875rem] outline-none">
        <option value="">No show day</option>
        {showDayLocalities().map((l) => <option key={l} value={l}>{l === "ekka" ? "Brisbane Ekka" : "Dalby/Chinchilla"}</option>)}
      </select>
      <p className="mb-1.5 text-[0.625rem] text-gray-400">Source: {source.source} (retrieved {source.retrievedAt}). 2030 isn't gazetted yet. Show-day dates aren't loaded yet — the locality list is ready for when they are.</p>

      {!preview ? (
        <button disabled={disabled || years.size === 0} onClick={doPreview} className="rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50 disabled:opacity-40">Preview</button>
      ) : (
        <div>
          <p className="text-[0.6875rem] text-gray-600">{preview.toAdd.length} to add, {preview.duplicates.length} already present (skipped).</p>
          <div className="mt-1 flex gap-1.5">
            <button onClick={() => setPreview(null)} className="rounded border border-gray-200 px-2 py-0.5 text-[0.6875rem] text-gray-600 hover:bg-white">Cancel</button>
            <button disabled={preview.toAdd.length === 0} onClick={confirm} className="xb-head rounded px-2 py-0.5 text-[0.6875rem] text-black disabled:opacity-40" style={{ background: ACCENT }}>Confirm add</button>
          </div>
        </div>
      )}
    </div>
  );
}

function shutdownDefaultRange() {
  const year = new Date().getFullYear();
  return { startDate: `${year}-12-23`, endDate: `${year + 1}-01-06` };
}

function ShutdownAdder({ onAdd, disabled }) {
  const def = shutdownDefaultRange();
  const [name, setName] = useState("Shutdown");
  const [startDate, setStartDate] = useState(def.startDate);
  const [endDate, setEndDate] = useState(def.endDate);
  return (
    <div className="rounded border border-gray-200 p-2">
      <div className="mb-1.5 text-[0.6875rem] font-medium text-gray-600">Add shutdown</div>
      <div className="grid grid-cols-3 gap-1.5 text-[0.6875rem]">
        <input value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} className="rounded border border-gray-200 px-1.5 py-1 outline-none" />
        <input type="date" value={startDate} disabled={disabled} onChange={(e) => setStartDate(e.target.value)} className="rounded border border-gray-200 px-1.5 py-1 outline-none" />
        <input type="date" value={endDate} disabled={disabled} onChange={(e) => setEndDate(e.target.value)} className="rounded border border-gray-200 px-1.5 py-1 outline-none" />
      </div>
      <button disabled={disabled} onClick={() => onAdd({ startDate, endDate, name })} className="mt-1.5 rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50 disabled:opacity-40">Add</button>
    </div>
  );
}

function RdoAdder({ onAddDates, disabled }) {
  const [text, setText] = useState("");
  function add() {
    const dates = text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    onAddDates(dates); // dedup against existing "RDO" exceptions happens inside makeAddRdoCommand
    setText("");
  }
  return (
    <div className="rounded border border-gray-200 p-2">
      <div className="mb-1.5 text-[0.6875rem] font-medium text-gray-600">Add RDO calendar</div>
      <textarea value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Paste dates, one per line or comma-separated (YYYY-MM-DD)"
        className="w-full rounded border border-gray-200 px-1.5 py-1 text-[0.6875rem] outline-none" />
      <button disabled={disabled || !text.trim()} onClick={add} className="mt-1.5 rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50 disabled:opacity-40">Add</button>
    </div>
  );
}

function MonthNav({ calendar }) {
  const [cursor, setCursor] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() + 1 }; });
  function shift(delta) {
    setCursor(({ year, month }) => { const m = month + delta; return m < 1 ? { year: year - 1, month: 12 } : m > 12 ? { year: year + 1, month: 1 } : { year, month: m }; });
  }
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[0.6875rem] text-gray-500">
        <button onClick={() => shift(-1)} className="hover:text-gray-800"><ChevronLeft size="0.875rem" /></button>
        <span>{cursor.year}-{String(cursor.month).padStart(2, "0")}</span>
        <button onClick={() => shift(1)} className="hover:text-gray-800"><ChevronRight size="0.875rem" /></button>
      </div>
      <MonthPreview calendar={calendar} year={cursor.year} month={cursor.month} />
    </div>
  );
}

/** This schedule's own calendar — created on first use via makeSetWeekPatternCommand. */
function ScheduleCalendarTab({ state, dispatch, canEdit, onToast }) {
  const calendarId = state.scheduleMeta.calendar_id;
  const calendar = calendarId ? state.calendars[calendarId] : null;
  const exceptions = useMemo(() => Object.values(state.exceptions).filter((e) => e.calendar_id === calendarId), [state.exceptions, calendarId]);

  function run(result) {
    if (!result) return;
    if (result.error) { onToast(result.error); return result; }
    dispatch({ type: "APPLY_COMMAND", command: result });
    return null;
  }

  if (!calendar) {
    return (
      <div className="rounded border border-dashed border-gray-300 p-4 text-center">
        <p className="mb-2 text-[0.6875rem] text-gray-400">This schedule has no calendar yet — pick a starting pattern (editable afterwards).</p>
        <div className="flex justify-center gap-1.5">
          {Object.entries(PRESET_LABELS).map(([key, label]) => (
            <button key={key} disabled={!canEdit} onClick={() => run(makeSetWeekPatternCommand(state, WEEK_PRESETS[key]))}
              className="xb-head rounded px-2.5 py-1.5 text-[0.6875rem] text-black disabled:opacity-40" style={{ background: ACCENT }}>
              {label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const engineCalendar = toEngineCalendar(calendar, exceptions);

  return (
    <div className="space-y-4">
      <section>
        <div className="mb-1 text-[0.6875rem] font-medium text-gray-500">Weekly pattern</div>
        <WeeklyPatternEditor week={calendar.week} disabled={!canEdit}
          onSetWeek={(week) => run(makeSetWeekPatternCommand(state, week, { name: calendar.name }))} />
      </section>
      <div className="grid grid-cols-2 gap-4">
        <section>
          <div className="mb-1 text-[0.6875rem] font-medium text-gray-500">Exceptions</div>
          <ExceptionsEditor exceptions={exceptions} disabled={!canEdit}
            onAdd={(patch) => run(makeAddExceptionCommand(state, calendarId, patch))}
            onUpdate={(id, patch) => run(makeUpdateExceptionCommand(state, id, patch))}
            onDelete={(id) => run(makeDeleteExceptionCommand(state, id))}
          />
        </section>
        <section>
          <div className="mb-1 text-[0.6875rem] font-medium text-gray-500">Preview</div>
          <MonthNav calendar={engineCalendar} />
        </section>
      </div>
      {canEdit && (
        <section className="space-y-2">
          <HolidayPicker existingExceptions={exceptions} onAddMany={(rows) => run(makeAddHolidaysCommand(state, calendarId, rows))} />
          <div className="grid grid-cols-2 gap-2">
            <ShutdownAdder onAdd={(patch) => run(makeAddShutdownCommand(state, calendarId, patch))} />
            <RdoAdder onAddDates={(dates) => run(makeAddRdoCommand(state, calendarId, dates))} />
          </div>
        </section>
      )}
    </div>
  );
}

/** Global (program_id & schedule_id both null) and program-level templates, managed
    directly against the DB (no undo — see calendarTemplateDb.js header) and, once
    selected, copied into the open schedule's own calendar. */
function TemplatesTab({ state, dispatch, canEdit, programId, isAppAdmin, isProgramLead, onToast }) {
  const [templates, setTemplates] = useState(null);
  const [exceptionsByTemplate, setExceptionsByTemplate] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [newName, setNewName] = useState("");
  const [creatingScope, setCreatingScope] = useState(null); // "global" | "program" | null
  const [diffPreview, setDiffPreview] = useState(null); // { calendarId, toAdd, toRemove }

  async function refresh() {
    const rows = await templateDb.listTemplates(programId).catch((e) => { onToast(e.message); return []; });
    setTemplates(rows);
  }
  useEffect(() => { refresh(); }, [programId]);

  async function loadExceptions(id) {
    if (exceptionsByTemplate[id]) return exceptionsByTemplate[id];
    return refreshExceptions(id);
  }

  /** Always refetches, bypassing the cache — used after an add/edit/delete so the
      editor doesn't keep showing what loadExceptions cached on first open. */
  async function refreshExceptions(id) {
    const rows = await templateDb.listTemplateExceptions(id).catch((e) => { onToast(e.message); return []; });
    setExceptionsByTemplate((prev) => ({ ...prev, [id]: rows }));
    return rows;
  }

  async function createTemplate() {
    if (!newName.trim()) return;
    try {
      await templateDb.createTemplate({ programId: creatingScope === "global" ? null : programId, name: newName.trim(), week: WEEK_PRESETS["5-day"] });
      setNewName(""); setCreatingScope(null);
      refresh();
    } catch (e) { onToast(e.message); }
  }

  async function useTemplate(template) {
    if (!canEdit) { onToast("Click Edit first to make changes to this schedule."); return; }
    const exceptions = await loadExceptions(template.id);
    const command = makeAssignTemplateCommand(state, template, exceptions);
    dispatch({ type: "APPLY_COMMAND", command });
    // First calendar a schedule gets becomes its default automatically; later ones
    // stay available for per-task assignment via TaskInfoDialog's Calendar dropdown.
    if (!state.scheduleMeta.calendar_id) {
      const newCalendarId = command.ops[0].id;
      dispatch({ type: "APPLY_COMMAND", command: makeScheduleMetaCommand(state, { calendar_id: newCalendarId }) });
    }
    onToast(`"${template.name}" copied to this schedule's calendar.`);
  }

  async function startUpdateCheck(calendarId, template) {
    const current = await templateDb.listTemplateExceptions(template.id).catch((e) => { onToast(e.message); return null; });
    if (!current) return;
    const calendar = state.calendars[calendarId];
    const { toAdd, toRemove } = diffTemplateUpdate(calendar, current);
    if (!toAdd.length && !toRemove.length) { onToast("Already up to date with this template."); return; }
    setDiffPreview({ calendarId, template, current, toAdd, toRemove });
  }

  function confirmUpdate() {
    if (!canEdit) { onToast("Click Edit first to make changes to this schedule."); return; }
    const command = makeUpdateFromTemplateCommand(state, diffPreview.calendarId, diffPreview.current);
    if (command) dispatch({ type: "APPLY_COMMAND", command });
    setDiffPreview(null);
  }

  // Which of the open schedule's own calendars were copied from which template, so
  // "Update from template…" can be offered once a template has actually been assigned.
  const assignedCalendarsByTemplate = useMemo(() => {
    const map = new Map();
    for (const c of Object.values(state.calendars)) {
      if (c.extra?.templateSourceId) map.set(c.extra.templateSourceId, c.id);
    }
    return map;
  }, [state.calendars]);

  if (templates === null) return <div className="p-3 text-[0.6875rem] text-gray-400">Loading templates…</div>;

  return (
    <div className="space-y-3">
      {diffPreview && (
        <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[0.6875rem]">
          <p className="mb-1 font-medium text-amber-800">Update from "{diffPreview.template.name}"</p>
          {diffPreview.toAdd.length > 0 && <p className="text-amber-700">+ Add: {diffPreview.toAdd.map((e) => e.name).join(", ")}</p>}
          {diffPreview.toRemove.length > 0 && <p className="text-amber-700">− Remove: {diffPreview.toRemove.map((e) => e.name).join(", ")}</p>}
          <div className="mt-1.5 flex gap-1.5">
            <button onClick={() => setDiffPreview(null)} className="rounded border border-gray-200 px-2 py-0.5 text-gray-600 hover:bg-white">Cancel</button>
            <button onClick={confirmUpdate} className="xb-head rounded px-2 py-0.5 text-black" style={{ background: ACCENT }}>Apply</button>
          </div>
        </div>
      )}

      <div className="flex gap-1.5">
        {isAppAdmin && <button onClick={() => setCreatingScope("global")} className="rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50">New global template</button>}
        {(isAppAdmin || isProgramLead) && <button onClick={() => setCreatingScope("program")} className="rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-gray-50">New program template</button>}
      </div>
      {creatingScope && (
        <div className="flex gap-1.5">
          <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Template name"
            className="flex-1 rounded border border-gray-200 px-1.5 py-1 text-[0.6875rem] outline-none" />
          <button onClick={createTemplate} className="xb-head rounded px-2 py-1 text-[0.6875rem] text-black" style={{ background: ACCENT }}>Create</button>
          <button onClick={() => setCreatingScope(null)} className="rounded border border-gray-200 px-2 py-1 text-[0.6875rem] text-gray-600 hover:bg-white">Cancel</button>
        </div>
      )}

      <div className="rounded border border-gray-200">
        {templates.length === 0 ? (
          <div className="px-2 py-3 text-center text-[0.6875rem] text-gray-300">No templates yet.</div>
        ) : templates.map((t) => {
          const assignedCalendarId = assignedCalendarsByTemplate.get(t.id);
          const canEditTemplate = t.program_id == null ? isAppAdmin : (isAppAdmin || isProgramLead);
          return (
            <div key={t.id} className="border-b border-gray-100 last:border-b-0">
              <div className="flex items-center justify-between px-2 py-1.5 text-[0.6875rem]">
                <button onClick={() => setEditingId(editingId === t.id ? null : t.id)} className="flex-1 text-left hover:underline">
                  {t.name} <span className="ml-1.5 rounded bg-gray-100 px-1 text-[0.625rem] text-gray-500">{t.program_id == null ? "Global" : "Program"}</span>
                </button>
                <div className="flex gap-1.5">
                  <button disabled={!canEdit} onClick={() => useTemplate(t)} className="rounded border border-gray-200 px-1.5 py-0.5 text-gray-600 hover:bg-gray-50 disabled:opacity-40">Use for this schedule</button>
                  {assignedCalendarId && <button disabled={!canEdit} onClick={() => startUpdateCheck(assignedCalendarId, t)} className="rounded border border-gray-200 px-1.5 py-0.5 text-gray-600 hover:bg-gray-50 disabled:opacity-40">Update from template…</button>}
                  {canEditTemplate && <button onClick={() => { if (window.confirm(`Delete template "${t.name}"?`)) templateDb.deleteTemplate(t.id).then(refresh).catch((e) => onToast(e.message)); }} className="text-gray-300 hover:text-red-500"><Trash2 size="0.75rem" /></button>}
                </div>
              </div>
              {editingId === t.id && (
                <TemplateEditor template={t} disabled={!canEditTemplate} exceptions={exceptionsByTemplate[t.id]}
                  onLoadExceptions={() => loadExceptions(t.id)} onToast={onToast} onChanged={() => refreshExceptions(t.id)} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TemplateEditor({ template, disabled, exceptions, onLoadExceptions, onToast, onChanged }) {
  useEffect(() => { onLoadExceptions(); }, [template.id]);
  const [week, setWeek] = useState(template.week);
  useEffect(() => { setWeek(template.week); }, [template.week]);

  async function setWeekPattern(newWeek) {
    const prior = week;
    setWeek(newWeek);
    try { await templateDb.updateTemplateWeek(template.id, newWeek); } catch (e) { onToast(e.message); setWeek(prior); }
  }
  async function addException(patch) {
    if (patch.endDate < patch.startDate) return { error: "End date can't be before start date." };
    try { await templateDb.upsertTemplateException(template.id, { start_date: patch.startDate, end_date: patch.endDate, name: patch.name, working: !!patch.working, intervals: null }); onChanged(); }
    catch (e) { return { error: e.message }; }
    return null;
  }
  async function updateException(id, patch) {
    if (patch.endDate < patch.startDate) return { error: "End date can't be before start date." };
    try {
      await templateDb.upsertTemplateException(template.id, { id, start_date: patch.startDate, end_date: patch.endDate, name: patch.name, working: !!patch.working, intervals: null });
      onChanged();
    } catch (e) { return { error: e.message }; }
    return null;
  }
  async function deleteException(id) {
    try { await templateDb.deleteTemplateException(id); onChanged(); } catch (e) { onToast(e.message); }
  }

  if (!exceptions) return <div className="px-3 py-2 text-[0.6875rem] text-gray-400">Loading…</div>;

  return (
    <div className="space-y-3 border-t border-gray-100 bg-gray-50 px-3 py-2">
      <WeeklyPatternEditor week={week} disabled={disabled} onSetWeek={setWeekPattern} />
      <ExceptionsEditor exceptions={exceptions} disabled={disabled} onAdd={addException} onUpdate={updateException} onDelete={deleteException} />
    </div>
  );
}

export function CalendarEditorDialog({ state, dispatch, canEdit, programId, isAppAdmin, isProgramLead, onToast, onClose }) {
  const [tab, setTab] = useState("calendar");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-2xl rounded-lg bg-white p-5 shadow-xl max-h-[88vh] overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <span className="xb-head text-sm text-black">Calendars</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size="1rem" /></button>
        </div>

        <div className="mb-3 flex gap-1 border-b border-gray-200">
          {[{ key: "calendar", label: "This schedule's calendar" }, { key: "templates", label: "Templates" }].map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`xb-head px-3 py-1.5 text-xs border-b-2 -mb-px ${tab === t.key ? "border-black text-black" : "border-transparent text-gray-400 hover:text-gray-600"}`}>
              {t.label}
            </button>
          ))}
        </div>

        {tab === "calendar"
          ? <ScheduleCalendarTab state={state} dispatch={dispatch} canEdit={canEdit} onToast={onToast} />
          : <TemplatesTab state={state} dispatch={dispatch} canEdit={canEdit} programId={programId} isAppAdmin={isAppAdmin} isProgramLead={isProgramLead} onToast={onToast} />}
      </div>
    </div>
  );
}
