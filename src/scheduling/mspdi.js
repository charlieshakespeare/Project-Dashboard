import { parseIsoDuration } from "./time.js";

/**
 * MSPDI (MS Project XML) parser. Field/enum mappings below were verified
 * against Microsoft's own published schema reference (learn.microsoft.com /
 * msdn, the Project 2007+ schema modern Save-As-XML still produces) rather
 * than guessed — see PB-1's plan doc for the source-by-source table. The one
 * weaker mapping (Task Manual/ManualStart/ManualFinish, only corroborated via
 * a community thread rather than an official schema page) is flagged inline
 * below and should be the first thing checked against a real fixture.
 */

// PredecessorLink > Type — confirmed NOT alphabetical. Exported so mspdiWrite.js (PB-7)
// can build its own inverse lookups from the same source of truth rather than duplicating
// these numbers.
export const LINK_TYPES = { 0: "FF", 1: "FS", 2: "SF", 3: "SS" };
// Task > ConstraintType — confirmed 0-7.
export const CONSTRAINT_TYPES = { 0: "ASAP", 1: "ALAP", 2: "MSO", 3: "MFO", 4: "SNET", 5: "SNLT", 6: "FNET", 7: "FNLT" };
// DurationFormat / LagFormat share one code space (3-12 units x working/elapsed,
// 19-20 percent, 21 unspecified, 35-44/51-53 the same units again but
// "estimated" — the "?" suffix Project's own UI shows; the estimated flag
// doesn't change the underlying minutes, so it collapses to the same unit here).
export const DURATION_FORMAT_UNIT = {
  3: "min", 4: "min-elapsed", 5: "hour", 6: "hour-elapsed", 7: "day", 8: "day-elapsed",
  9: "week", 10: "week-elapsed", 11: "month", 12: "month-elapsed", 19: "percent", 20: "percent-elapsed",
  35: "min", 36: "min-elapsed", 37: "hour", 38: "hour-elapsed", 39: "day", 40: "day-elapsed",
  41: "week", 42: "week-elapsed", 43: "month", 44: "month-elapsed", 51: "percent", 52: "percent-elapsed",
};
function lagFormatOf(code) {
  const unit = DURATION_FORMAT_UNIT[Number(code)];
  if (!unit) return "working";
  if (unit.startsWith("percent")) return "percent";
  return unit.endsWith("-elapsed") ? "elapsed" : "working";
}

function child(el, tag) {
  if (!el) return null;
  for (const node of el.children) if (node.tagName === tag) return node;
  return null;
}
function childrenOf(el, tag) {
  if (!el) return [];
  return Array.from(el.children).filter((n) => n.tagName === tag);
}
function text(el, tag) {
  const c = child(el, tag);
  return c ? c.textContent : null;
}
function int(el, tag) {
  const v = text(el, tag);
  return v == null || v === "" ? null : Number.parseInt(v, 10);
}
function bool(el, tag) {
  const v = text(el, tag);
  return v === "1" || v === "true";
}
function duration(el, tag) {
  return parseIsoDuration(text(el, tag));
}

function parseCalendar(calEl, warnings) {
  const week = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
  const weekDaysEl = child(calEl, "WeekDays");
  for (const wd of childrenOf(weekDaysEl, "WeekDay")) {
    const dayType = int(wd, "DayType");
    if (dayType == null || !week[dayType]) continue;
    if (!bool(wd, "DayWorking")) continue;
    const timesEl = child(wd, "WorkingTimes");
    week[dayType] = childrenOf(timesEl, "WorkingTime").map((wt) => ({
      from: minuteOfDayFromTime(text(wt, "FromTime")),
      to: minuteOfDayFromTime(text(wt, "ToTime")),
    }));
  }

  const exceptions = [];
  const exceptionsEl = child(calEl, "Exceptions");
  for (const ex of childrenOf(exceptionsEl, "Exception")) {
    const periodEl = child(ex, "TimePeriod");
    const fromDate = text(periodEl, "FromDate");
    const toDate = text(periodEl, "ToDate");
    if (!fromDate || !toDate) { warnings.push({ type: "exception-missing-period", name: text(ex, "Name") }); continue; }
    const working = bool(ex, "DayWorking");
    const timesEl = child(ex, "WorkingTimes");
    const intervals = working ? childrenOf(timesEl, "WorkingTime").map((wt) => ({
      from: minuteOfDayFromTime(text(wt, "FromTime")),
      to: minuteOfDayFromTime(text(wt, "ToTime")),
    })) : undefined;
    exceptions.push({ startMinRaw: fromDate, endMinRaw: toDate, working, intervals, name: text(ex, "Name") });
  }

  // WorkWeek (custom date-ranged week patterns) is a different, out-of-v1
  // feature per the locked decisions — noted, not modelled.
  const workWeeksEl = child(calEl, "WorkWeeks");
  if (childrenOf(workWeeksEl, "WorkWeek").length > 0) {
    warnings.push({ type: "unsupported-workweek", calendarUid: int(calEl, "UID") });
  }

  return {
    uid: int(calEl, "UID"),
    name: text(calEl, "Name"),
    isBaseCalendar: bool(calEl, "IsBaseCalendar"),
    baseCalendarUid: int(calEl, "BaseCalendarUID"),
    week,
    exceptions, // startMinRaw/endMinRaw are ISO date strings here — the caller
                // (engine input builder) converts them via time.toMinutes(),
                // since this module stays calendar-shape-agnostic about how
                // its caller represents absolute time.
  };
}

function minuteOfDayFromTime(hhmmss) {
  if (!hhmmss) return 0;
  const [h, m] = hhmmss.split(":").map(Number);
  return h * 60 + m;
}

function parseTask(taskEl, warnings) {
  const uid = int(taskEl, "UID");
  const mapped = {
    uid,
    id: int(taskEl, "ID"),
    name: text(taskEl, "Name") ?? "",
    outlineLevel: int(taskEl, "OutlineLevel"),
    durationMin: duration(taskEl, "Duration"),
    durationFormat: int(taskEl, "DurationFormat"),
    isMilestone: bool(taskEl, "Milestone"),
    isSummary: bool(taskEl, "Summary"),
    active: text(taskEl, "Active") == null ? true : bool(taskEl, "Active"),
    constraintType: CONSTRAINT_TYPES[int(taskEl, "ConstraintType") ?? 0] ?? "ASAP",
    constraintDate: text(taskEl, "ConstraintDate"),
    deadline: text(taskEl, "Deadline"),
    calendarUid: int(taskEl, "CalendarUID"),
    percentComplete: int(taskEl, "PercentComplete") ?? 0,
    actualStart: text(taskEl, "ActualStart"),
    actualFinish: text(taskEl, "ActualFinish"),
    remainingMin: duration(taskEl, "RemainingDuration"),
    start: text(taskEl, "Start"),
    finish: text(taskEl, "Finish"),
    // Slack/float fields are documented in TENTHS of a minute, not whole
    // minutes (confirmed via Microsoft's TotalSlack/FreeSlack reference
    // examples) — divided by 10 here so everything downstream is plain minutes.
    totalSlackMin: divTenths(int(taskEl, "TotalSlack")),
    freeSlackMin: divTenths(int(taskEl, "FreeSlack")),
    critical: bool(taskEl, "Critical"),
    notes: text(taskEl, "Notes"),
    // Weaker mapping, flagged in the module header — check first against a real fixture.
    mode: bool(taskEl, "Manual") ? "manual" : "auto",
    manualStart: text(taskEl, "ManualStart"),
    manualFinish: text(taskEl, "ManualFinish"),
  };

  if (mapped.actualStart && mapped.actualFinish) {
    const s = Date.parse(mapped.actualStart.replace(/(\.\d+)?$/, ""));
    const f = Date.parse(mapped.actualFinish.replace(/(\.\d+)?$/, ""));
    if (!Number.isNaN(s) && !Number.isNaN(f) && f < s) {
      warnings.push({ type: "actual-finish-before-start", taskId: uid });
    }
  }

  // Every element not explicitly consumed above is kept verbatim for the
  // future lossless exporter (PB-7) — keyed by tag, last-one-wins for repeats.
  const raw = {};
  const known = new Set([
    "UID", "ID", "Name", "OutlineLevel", "Duration", "DurationFormat", "Milestone", "Summary", "Active",
    "ConstraintType", "ConstraintDate", "Deadline", "CalendarUID", "PercentComplete", "ActualStart",
    "ActualFinish", "RemainingDuration", "Start", "Finish", "TotalSlack", "FreeSlack", "Critical", "Notes",
    "Manual", "ManualStart", "ManualFinish", "PredecessorLink", "Baseline",
  ]);
  for (const node of taskEl.children) {
    if (!known.has(node.tagName)) raw[node.tagName] = node.textContent;
  }
  mapped.raw = raw;
  mapped.baselines = childrenOf(taskEl, "Baseline").map((b) => ({
    number: int(b, "Number"),
    start: text(b, "Start"),
    finish: text(b, "Finish"),
    duration: duration(b, "Duration"),
  }));

  return mapped;
}
function divTenths(v) {
  return v == null ? null : v / 10;
}

function parseLink(linkEl, warnings) {
  const typeCode = int(linkEl, "Type");
  const type = LINK_TYPES[typeCode ?? 1];
  if (!type) warnings.push({ type: "unknown-link-type", code: typeCode });
  const lagFormatCode = int(linkEl, "LagFormat");
  return {
    predUid: int(linkEl, "PredecessorUID"),
    type: type ?? "FS",
    lagMin: divTenths(int(linkEl, "LinkLag")) ?? 0, // tenths of a minute, same unit as slack
    lagFormat: lagFormatOf(lagFormatCode ?? 7),
  };
}

/**
 * parseMspdi(xmlString) -> { project, calendars, tasks, links, baselines, raw, warnings }
 *
 * Pure — no React, no Supabase, no network. Uses only the browser's global
 * DOMParser (provided by happy-dom in tests, by the real browser in prod).
 */
export function parseMspdi(xmlString) {
  const warnings = [];
  const doc = new DOMParser().parseFromString(xmlString, "application/xml");
  const parserError = doc.querySelector?.("parsererror");
  if (parserError) {
    return { project: null, calendars: [], tasks: [], links: [], baselines: [], raw: {}, warnings: [{ type: "parse-error", message: parserError.textContent }] };
  }
  const root = doc.documentElement;

  const project = {
    name: text(root, "Name"),
    title: text(root, "Title"),
    startDate: text(root, "StartDate"),
    statusDate: text(root, "StatusDate"),
    currentDate: text(root, "CurrentDate"),
    defaultCalendarUid: int(root, "CalendarUID"),
    minutesPerDay: int(root, "MinutesPerDay") ?? 480,
    minutesPerWeek: int(root, "MinutesPerWeek") ?? 2400,
    daysPerMonth: int(root, "DaysPerMonth") ?? 20,
    defaultDurationUnit: lagFormatOf(int(root, "DurationFormat") ?? 7),
  };

  // Every root-level element not explicitly consumed above, kept verbatim for the
  // exporter (PB-7) to merge back in on the way out — same "known tags" pattern
  // parseTask() already uses for task-level elements (t.raw), just not populated
  // here until now (this top-level `raw` used to always come back empty).
  const projectRaw = {};
  const knownProjectTags = new Set([
    "Name", "Title", "StartDate", "StatusDate", "CurrentDate", "CalendarUID",
    "MinutesPerDay", "MinutesPerWeek", "DaysPerMonth", "DurationFormat",
    "Calendars", "Tasks", "Resources", "Assignments",
  ]);
  for (const node of root.children) {
    if (!knownProjectTags.has(node.tagName)) projectRaw[node.tagName] = node.textContent;
  }

  const calendars = childrenOf(child(root, "Calendars"), "Calendar").map((c) => parseCalendar(c, warnings));

  const taskEls = childrenOf(child(root, "Tasks"), "Task");
  const tasks = [];
  const links = [];
  for (const taskEl of taskEls) {
    const uid = int(taskEl, "UID");
    // UID 0 is the implicit project-summary task MS Project always emits —
    // confirmed MSPDI convention, explicitly skipped rather than scheduled.
    if (uid === 0) continue;
    const t = parseTask(taskEl, warnings);
    if (!t.active) {
      warnings.push({ type: "inactive-task-excluded", taskId: uid });
      continue;
    }
    tasks.push(t);
    for (const linkEl of childrenOf(taskEl, "PredecessorLink")) {
      const link = parseLink(linkEl, warnings);
      if (link.predUid == null) { warnings.push({ type: "link-missing-predecessor", taskId: uid }); continue; }
      links.push({ ...link, succUid: uid });
    }
  }

  // parentId derived from OutlineLevel via a level stack — MSPDI tasks are
  // emitted in outline order, each one's parent being the most recent task
  // at outlineLevel-1.
  const stack = []; // [{ uid, level }]
  for (const t of tasks) {
    while (stack.length && stack[stack.length - 1].level >= t.outlineLevel) stack.pop();
    t.parentUid = stack.length ? stack[stack.length - 1].uid : null;
    stack.push({ uid: t.uid, level: t.outlineLevel });
  }

  return { project, calendars, tasks, links, baselines: tasks.flatMap((t) => t.baselines.map((b) => ({ ...b, taskUid: t.uid }))), raw: projectRaw, warnings };
}
