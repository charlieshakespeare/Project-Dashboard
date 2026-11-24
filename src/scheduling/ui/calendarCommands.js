/**
 * Calendar/exception command creators for a schedule's OWN calendar (program-
 * and global-level templates aren't owned by any single schedule, so they're
 * edited directly via calendarTemplateDb.js instead — see that file).
 *
 * Same conventions as commands.js: a command is { type, label, ops }, every op
 * carries full before/after row snapshots. Functions that can fail on bad user
 * input (overlapping intervals, a bad date range) return { error } instead of
 * a command, mirroring syntax.js's parse-error convention; functions that are
 * only ever a no-op (nothing to add/remove) return null, like commands.js.
 */
import { upsertOp, shallowEqual } from "./commands.js";
import { toMinutes } from "../time.js";
import { defaultCalendar } from "../calendar.js";

const MINUTES_PER_DAY = 24 * 60;

function workDay(fromMin, toMin) {
  return [{ from: fromMin, to: toMin }];
}
function workDaySplit(morningFrom, lunchFrom, lunchTo, eveningTo) {
  return [{ from: morningFrom, to: lunchFrom }, { from: lunchTo, to: eveningTo }];
}

/** XBURO standard: Mon-Fri 8:30-5, 1hr lunch (12:30-1:30) = 7.5h/day. Lunch window
    is an assumed default (hours+lunch length were given, not the exact midday split) —
    editable immediately like any other interval. */
const XBURO_DAY = workDaySplit(8 * 60 + 30, 12 * 60 + 30, 13 * 60 + 30, 17 * 60);
const ALL_DAY = workDay(0, MINUTES_PER_DAY);

export const WEEK_PRESETS = {
  "5-day": { 1: [], 2: XBURO_DAY, 3: XBURO_DAY, 4: XBURO_DAY, 5: XBURO_DAY, 6: XBURO_DAY, 7: [] },
  "6-day": { 1: [], 2: XBURO_DAY, 3: XBURO_DAY, 4: XBURO_DAY, 5: XBURO_DAY, 6: XBURO_DAY, 7: XBURO_DAY },
  "7-day": { 1: XBURO_DAY, 2: XBURO_DAY, 3: XBURO_DAY, 4: XBURO_DAY, 5: XBURO_DAY, 6: XBURO_DAY, 7: XBURO_DAY },
  "24-hour": { 1: ALL_DAY, 2: ALL_DAY, 3: ALL_DAY, 4: ALL_DAY, 5: ALL_DAY, 6: ALL_DAY, 7: ALL_DAY },
};

/** Rejects out-of-range or overlapping intervals. Returns an error string, or null if valid. */
export function validateIntervals(intervals) {
  for (const iv of intervals) {
    if (iv.from < 0 || iv.to > MINUTES_PER_DAY || iv.from >= iv.to) {
      return `Invalid interval ${iv.from}-${iv.to} — must be within 00:00-24:00 and start before it ends.`;
    }
  }
  const sorted = [...intervals].sort((a, b) => a.from - b.from);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].from < sorted[i - 1].to) return "Working intervals can't overlap.";
  }
  return null;
}

/** Creates the schedule's own calendar if it doesn't have one yet, then sets `week` on it.
    Both the create and the patch go through one atomic, undoable command. */
export function makeSetWeekPatternCommand(state, week, { name = "Standard" } = {}) {
  for (const intervals of Object.values(week)) {
    const err = validateIntervals(intervals);
    if (err) return { error: err };
  }
  const existingId = state.scheduleMeta.calendar_id;
  const existing = existingId ? state.calendars[existingId] : null;

  if (existing) {
    const after = { ...existing, week };
    return shallowEqual(existing.week, after.week) ? null
      : { type: "setWeekPattern", label: "Edit weekly calendar", ops: [upsertOp("calendars", existing.id, existing, after)] };
  }

  const newId = crypto.randomUUID();
  const newCalendar = { id: newId, program_id: null, schedule_id: state.scheduleMeta.id, name, week, extra: {} };
  const schedBefore = state.scheduleMeta;
  const schedAfter = { ...schedBefore, calendar_id: newId };
  return {
    type: "setWeekPattern", label: "Edit weekly calendar",
    ops: [
      upsertOp("calendars", newId, null, newCalendar),
      { scope: "scheduleMeta", kind: "upsert", id: schedBefore.id, before: schedBefore, after: schedAfter },
    ],
  };
}

export function makeAddExceptionCommand(state, calendarId, { startDate, endDate, name, working, intervals = null }) {
  if (endDate < startDate) return { error: "End date can't be before start date." };
  if (working && intervals) {
    const err = validateIntervals(intervals);
    if (err) return { error: err };
  }
  const id = crypto.randomUUID();
  const row = { id, calendar_id: calendarId, start_date: startDate, end_date: endDate, name, working: !!working, intervals: working ? intervals : null };
  return { type: "addException", label: `Add ${name || "exception"}`, ops: [upsertOp("exceptions", id, null, row)] };
}

export function makeUpdateExceptionCommand(state, exceptionId, patch) {
  const before = state.exceptions[exceptionId];
  if (!before) return null;
  if (patch.endDate != null && patch.startDate != null && patch.endDate < patch.startDate) return { error: "End date can't be before start date." };
  if ((patch.working ?? before.working) && (patch.intervals ?? before.intervals)) {
    const err = validateIntervals(patch.intervals ?? before.intervals);
    if (err) return { error: err };
  }
  const after = {
    ...before,
    start_date: patch.startDate ?? before.start_date, end_date: patch.endDate ?? before.end_date,
    name: patch.name ?? before.name, working: patch.working ?? before.working,
    intervals: patch.intervals ?? before.intervals,
  };
  return shallowEqual(before, after) ? null : { type: "updateException", label: "Edit exception", ops: [upsertOp("exceptions", exceptionId, before, after)] };
}

export function makeDeleteExceptionCommand(state, exceptionId) {
  const before = state.exceptions[exceptionId];
  if (!before) return null;
  return { type: "deleteException", label: `Remove ${before.name || "exception"}`, ops: [{ scope: "exceptions", kind: "delete", id: exceptionId, before, after: null }] };
}

/** Builds calendar.js's { week, exceptions } engine shape for ONE calendar + its exception
    rows — reused by ScheduleGantt (non-working shading) and the calendar editor's month
    preview. Mirrors mapping.js's mapRowsToEngineInput, scoped to a single calendar instead
    of every calendar in a schedule. */
export function toEngineCalendar(calendarRow, exceptionRows) {
  return {
    week: calendarRow.week,
    exceptions: exceptionRows.map((e) => ({ startMin: toMinutes(e.start_date), endMin: toMinutes(e.end_date), working: e.working, intervals: e.intervals })),
  };
}

/** Resolves the open schedule's own calendar (falling back to calendar.js's
    placeholder if it doesn't have one yet) into the engine shape, plus the
    named, non-working exceptions on it (holidays/shutdowns/RDO/wet weather,
    as opposed to an ordinary weekly-pattern non-working day) — shared by
    ScheduleGantt (shading/tooltips) and ScheduleGrid (baseline variance). */
export function resolveScheduleCalendar(state) {
  const calendarId = state.scheduleMeta.calendar_id;
  const calendarRow = calendarId ? state.calendars[calendarId] : null;
  if (!calendarRow) return { calendar: defaultCalendar(), namedExceptions: [] };
  const exceptionRows = Object.values(state.exceptions).filter((e) => e.calendar_id === calendarId);
  const named = exceptionRows
    .filter((e) => !e.working && e.name)
    .map((e) => ({ startMin: Math.floor(toMinutes(e.start_date) / MINUTES_PER_DAY) * MINUTES_PER_DAY, endMin: toMinutes(e.end_date), name: e.name }));
  return { calendar: toEngineCalendar(calendarRow, exceptionRows), namedExceptions: named };
}

function exceptionKey(e) {
  return `${e.start_date}|${e.end_date}|${e.name}|${!!e.working}`;
}

/** Splits candidate exception rows ({start_date,end_date,name,working,intervals}, no id)
    into ones not already present vs. duplicates, against a plain array of existing rows —
    used by both the holidays and RDO "skip existing" flows so the dialog can preview before
    confirming. Takes a plain array (not `state`) so it works for template exceptions too,
    which aren't part of any open schedule's reducer state. */
export function partitionNewExceptions(existingRows, candidateRows) {
  const existingKeys = new Set(existingRows.map(exceptionKey));
  const toAdd = [];
  const duplicates = [];
  for (const row of candidateRows) (existingKeys.has(exceptionKey(row)) ? duplicates : toAdd).push(row);
  return { toAdd, duplicates };
}

/** Bulk-adds already-deduped exception rows (the caller runs partitionNewExceptions first
    and lets the user confirm the preview) as one undoable command. */
export function makeAddExceptionsCommand(state, calendarId, rows, label) {
  if (!rows.length) return null;
  const ops = rows.map((r) => {
    const id = crypto.randomUUID();
    return upsertOp("exceptions", id, null, { id, calendar_id: calendarId, ...r });
  });
  return { type: "addExceptions", label, ops };
}

export function makeAddShutdownCommand(state, calendarId, { startDate, endDate, name = "Shutdown" }) {
  return makeAddExceptionCommand(state, calendarId, { startDate, endDate, name, working: false });
}

/** dates: array of ISO "YYYY-MM-DD" strings (pasted or picked), each a separate non-working day. */
export function makeAddRdoCommand(state, calendarId, dates, name = "RDO") {
  const rows = dates.map((d) => ({ start_date: d, end_date: d, name, working: false, intervals: null }));
  const existingRows = Object.values(state.exceptions).filter((e) => e.calendar_id === calendarId);
  const { toAdd } = partitionNewExceptions(existingRows, rows);
  return makeAddExceptionsCommand(state, calendarId, toAdd, "Add RDO calendar");
}

/** dates: array of ISO date strings. note, if given, is folded into the exception's name
    (schedule_calendar_exceptions has no separate notes column) — the "Wet days recorded"
    counter matches on a "Wet weather" name prefix so a note never breaks the count. */
export function makeRecordWetDayCommand(state, calendarId, dates, note) {
  const name = note ? `Wet weather (${note})` : "Wet weather";
  const rows = dates.map((d) => ({ start_date: d, end_date: d, name, working: false, intervals: null }));
  return makeAddExceptionsCommand(state, calendarId, rows, "Record wet day(s)");
}

/** holidayRows: already-deduped (via partitionNewExceptions) {start_date,end_date,name,working,intervals} rows from holidaysToExceptionRows(). */
export function makeAddHolidaysCommand(state, calendarId, holidayRows) {
  return makeAddExceptionsCommand(state, calendarId, holidayRows, "Add Queensland public holidays");
}

/** Clones a template's week + exceptions into a NEW schedule-owned calendar. Does not
    change schedule.calendar_id — use commands.js's makeScheduleMetaCommand separately
    if the caller wants to also set it as the schedule's default. extra.templateSnapshot
    records exactly what was copied so a later "Update from template" can diff against
    this point rather than against the live (possibly user-edited) schedule calendar. */
export function makeAssignTemplateCommand(state, template, templateExceptions) {
  const newCalId = crypto.randomUUID();
  const snapshot = templateExceptions.map((e) => ({ start_date: e.start_date, end_date: e.end_date, name: e.name, working: e.working, intervals: e.intervals }));
  const newCalendar = {
    id: newCalId, program_id: null, schedule_id: state.scheduleMeta.id, name: template.name, week: template.week,
    extra: { templateSourceId: template.id, templateSnapshot: snapshot },
  };
  const ops = [upsertOp("calendars", newCalId, null, newCalendar)];
  for (const e of templateExceptions) {
    const id = crypto.randomUUID();
    ops.push(upsertOp("exceptions", id, null, { id, calendar_id: newCalId, start_date: e.start_date, end_date: e.end_date, name: e.name, working: e.working, intervals: e.intervals }));
  }
  return { type: "assignTemplate", label: `Use template "${template.name}"`, ops };
}

/** Diffs a schedule calendar's last-known template snapshot against the template's
    CURRENT exceptions (not against the schedule calendar's live rows, which may include
    the user's own unrelated additions) — see calendarCommands.js header / PB-4 plan deviation #2. */
export function diffTemplateUpdate(calendar, currentTemplateExceptions) {
  const snapshot = calendar.extra?.templateSnapshot ?? [];
  const snapshotKeys = new Set(snapshot.map(exceptionKey));
  const currentKeys = new Set(currentTemplateExceptions.map(exceptionKey));
  const toAdd = currentTemplateExceptions.filter((e) => !snapshotKeys.has(exceptionKey(e)));
  const toRemove = snapshot.filter((e) => !currentKeys.has(exceptionKey(e)));
  return { toAdd, toRemove };
}

export function makeUpdateFromTemplateCommand(state, calendarId, currentTemplateExceptions) {
  const calendar = state.calendars[calendarId];
  if (!calendar) return null;
  const { toAdd, toRemove } = diffTemplateUpdate(calendar, currentTemplateExceptions);
  if (!toAdd.length && !toRemove.length) return null;

  const removeKeys = new Set(toRemove.map(exceptionKey));
  const ops = [];
  for (const e of Object.values(state.exceptions)) {
    if (e.calendar_id === calendarId && removeKeys.has(exceptionKey(e))) {
      ops.push({ scope: "exceptions", kind: "delete", id: e.id, before: e, after: null });
    }
  }
  for (const e of toAdd) {
    const id = crypto.randomUUID();
    ops.push(upsertOp("exceptions", id, null, { id, calendar_id: calendarId, start_date: e.start_date, end_date: e.end_date, name: e.name, working: e.working, intervals: e.intervals }));
  }
  const newSnapshot = currentTemplateExceptions.map((e) => ({ start_date: e.start_date, end_date: e.end_date, name: e.name, working: e.working, intervals: e.intervals }));
  ops.push(upsertOp("calendars", calendarId, calendar, { ...calendar, extra: { ...calendar.extra, templateSnapshot: newSnapshot } }));

  return { type: "updateFromTemplate", label: "Update from template", ops };
}
