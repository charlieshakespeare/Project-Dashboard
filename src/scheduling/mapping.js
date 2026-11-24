import { toMinutes, fromMinutes } from "./time.js";

/**
 * Pure mappers between the three shapes a schedule passes through:
 *   parseMspdi() output  --mapParsedToImportPayload-->  create_schedule_from_import's jsonb payload
 *   DB rows (scheduleDb.loadSchedule)  --mapRowsToEngineInput-->  computeSchedule() input
 *   computeSchedule() output  --mapComputedToTaskPatch-->  save_schedule_changes's tasks_upsert[] shape
 *
 * No React, no Supabase, no DOM — scheduleDb.js is the only caller, and it
 * owns the actual network calls. crypto.randomUUID() (global in Node 19+,
 * every evergreen browser, and happy-dom's test environment) is used so
 * links/parent/calendar references can point at a row's final id before
 * that row has ever reached the database.
 */

/** parseMspdi(xmlString) output + {name, kind, filename} -> create_schedule_from_import(p_project_id, payload)'s payload. */
export function mapParsedToImportPayload(parsed, meta = {}) {
  const calendarIdByUid = new Map();
  const calendars = parsed.calendars.map((c) => {
    const id = crypto.randomUUID();
    calendarIdByUid.set(c.uid, id);
    return {
      id,
      name: c.name ?? "Standard",
      week: c.week,
      extra: { isBaseCalendar: c.isBaseCalendar, baseCalendarUid: c.baseCalendarUid },
    };
  });

  const exceptions = [];
  for (const c of parsed.calendars) {
    const calendarId = calendarIdByUid.get(c.uid);
    for (const ex of c.exceptions) {
      exceptions.push({
        id: crypto.randomUUID(),
        calendar_id: calendarId,
        start_date: ex.startMinRaw,
        end_date: ex.endMinRaw,
        name: ex.name,
        working: ex.working,
        intervals: ex.intervals ?? null,
      });
    }
  }

  const taskIdByUid = new Map();
  for (const t of parsed.tasks) taskIdByUid.set(t.uid, crypto.randomUUID());

  const tasks = parsed.tasks.map((t) => ({
    id: taskIdByUid.get(t.uid),
    uid: t.uid,
    parent_id: t.parentUid != null ? taskIdByUid.get(t.parentUid) ?? null : null,
    sort_index: t.id ?? 0,
    name: t.name,
    mode: t.mode,
    duration_min: t.durationMin,
    duration_format: t.durationFormat != null ? String(t.durationFormat) : null,
    is_milestone: t.isMilestone,
    constraint_type: t.constraintType,
    constraint_date: t.constraintDate,
    deadline: t.deadline,
    calendar_id: t.calendarUid != null ? calendarIdByUid.get(t.calendarUid) ?? null : null,
    percent_complete: t.percentComplete,
    actual_start: t.actualStart,
    actual_finish: t.actualFinish,
    remaining_min: t.remainingMin,
    manual_start: t.manualStart,
    manual_finish: t.manualFinish,
    notes: t.notes,
    extra: { raw: t.raw },
  }));

  const links = parsed.links
    .map((l) => {
      const pred_id = taskIdByUid.get(l.predUid);
      const succ_id = taskIdByUid.get(l.succUid);
      if (!pred_id || !succ_id) return null; // dangling reference — mspdi.js already warned
      return { id: crypto.randomUUID(), pred_id, succ_id, type: l.type, lag_min: l.lagMin, lag_format: l.lagFormat };
    })
    .filter(Boolean);

  // One row per baseline NUMBER (schedule-wide), data keyed by task uid —
  // parsed.baselines is already flattened per-task-per-number by mspdi.js.
  const baselinesByNumber = new Map();
  for (const b of parsed.baselines ?? []) {
    const number = b.number ?? 0;
    if (!baselinesByNumber.has(number)) {
      baselinesByNumber.set(number, {
        id: crypto.randomUUID(), number, name: `Baseline ${number}`, captured_at: null, data: {},
      });
    }
    // duration_min (snake_case), not durationMin — matches the key PB-5's own
    // makeSetBaselineCommand writes and variance.js/rollupBaselineForSummary read;
    // the camelCase key here was a pre-existing mismatch that silently left
    // Baseline Duration/Duration Var blank for any baseline imported this way.
    baselinesByNumber.get(number).data[b.taskUid] = { start: b.start, finish: b.finish, duration_min: b.duration };
  }

  return {
    schedule: {
      id: crypto.randomUUID(),
      name: meta.name ?? parsed.project?.name ?? "Imported schedule",
      kind: meta.kind ?? "xburo",
      start_date: parsed.project?.startDate,
      status_date: parsed.project?.statusDate,
      calendar_id: parsed.project?.defaultCalendarUid != null
        ? calendarIdByUid.get(parsed.project.defaultCalendarUid) ?? null
        : null,
      // minutesPerDay/Week + daysPerMonth aren't columns of their own — stashed in the
      // same generic options bucket the app's own schedule settings already use, purely
      // so the exporter (PB-7) can round-trip a file that customised them instead of
      // always falling back to the 480/2400/20 defaults.
      options: {
        minutesPerDay: parsed.project?.minutesPerDay,
        minutesPerWeek: parsed.project?.minutesPerWeek,
        daysPerMonth: parsed.project?.daysPerMonth,
      },
      source: "mspdi",
      source_filename: meta.filename ?? null,
      // Unconsumed root-level MSPDI elements (parsed.raw — PB-7) ride in the same
      // generic extra bucket task-level raw already uses, for the exporter to merge
      // back in on the way out.
      extra: { raw: parsed.raw ?? {} },
    },
    calendars,
    exceptions,
    tasks,
    links,
    baselines: Array.from(baselinesByNumber.values()),
  };
}

/** scheduleDb.loadSchedule()'s DB rows -> computeSchedule(input) shape. */
export function mapRowsToEngineInput({ schedule, calendars, exceptions, tasks, links }) {
  const exceptionsByCalendar = new Map();
  for (const ex of exceptions) {
    const list = exceptionsByCalendar.get(ex.calendar_id) ?? [];
    list.push({
      startMin: toMinutes(ex.start_date),
      endMin: toMinutes(ex.end_date),
      working: ex.working,
      intervals: ex.intervals ?? undefined,
    });
    exceptionsByCalendar.set(ex.calendar_id, list);
  }

  const engineCalendars = {};
  for (const c of calendars) {
    engineCalendars[c.id] = { week: c.week, exceptions: exceptionsByCalendar.get(c.id) ?? [] };
  }

  return {
    projectStart: schedule.start_date,
    statusDate: schedule.status_date ?? null,
    calendars: engineCalendars,
    defaultCalendarId: schedule.calendar_id ?? undefined,
    options: schedule.options ?? {},
    tasks: tasks.map((t) => ({
      id: t.id,
      parentId: t.parent_id,
      sortIndex: t.sort_index,
      name: t.name,
      mode: t.mode,
      durationMin: t.duration_min,
      isMilestone: t.is_milestone,
      constraintType: t.constraint_type,
      constraintDate: t.constraint_date,
      deadline: t.deadline,
      calendarId: t.calendar_id,
      percentComplete: t.percent_complete,
      actualStart: t.actual_start,
      actualFinish: t.actual_finish,
      remainingMin: t.remaining_min,
      manualStart: t.manual_start,
      manualFinish: t.manual_finish,
    })),
    links: links.map((l) => ({ predId: l.pred_id, succId: l.succ_id, type: l.type, lagMin: l.lag_min, lagFormat: l.lag_format })),
  };
}

/**
 * computeSchedule(...).tasks (minutes, keyed by task id) + the same task
 * rows passed into mapRowsToEngineInput -> save_schedule_changes's
 * tasks_upsert[] shape (ISO datetime strings, via time.fromMinutes).
 * Only the computed columns change — everything else on the row passes
 * through untouched, since save_schedule_changes upserts whole rows.
 */
export function mapComputedToTaskPatch(taskRows, computedById) {
  return taskRows
    .map((t) => {
      const c = computedById[t.id];
      if (!c) return null;
      return {
        id: t.id,
        uid: t.uid,
        parent_id: t.parent_id,
        sort_index: t.sort_index,
        name: t.name,
        mode: t.mode,
        duration_min: t.duration_min,
        duration_format: t.duration_format,
        is_milestone: t.is_milestone,
        constraint_type: t.constraint_type,
        constraint_date: t.constraint_date,
        deadline: t.deadline,
        calendar_id: t.calendar_id,
        percent_complete: c.percentComplete ?? t.percent_complete,
        actual_start: t.actual_start,
        actual_finish: t.actual_finish,
        remaining_min: t.remaining_min,
        manual_start: t.manual_start,
        manual_finish: t.manual_finish,
        notes: t.notes,
        extra: t.extra,
        early_start: fromMinutes(c.earlyStart),
        early_finish: fromMinutes(c.earlyFinish),
        late_start: fromMinutes(c.lateStart),
        late_finish: fromMinutes(c.lateFinish),
        total_float_min: c.totalFloatMin,
        free_float_min: c.freeFloatMin,
        is_critical: c.isCritical,
      };
    })
    .filter(Boolean);
}
