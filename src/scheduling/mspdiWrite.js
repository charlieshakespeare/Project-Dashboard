import { formatIsoDuration } from "./time.js";
import { LINK_TYPES, CONSTRAINT_TYPES } from "./mspdi.js";

/**
 * MSPDI (MS Project XML) writer — the inverse of mspdi.js's parseMspdi(),
 * for a schedule as the reducer already shapes it (scheduleReducer.js's
 * state: scheduleMeta/calendars/exceptions/tasks/links/baselines, all keyed
 * by id except scheduleMeta). Pure — no React/DOM, no network.
 *
 * Element order is verified against Microsoft's own schema reference
 * (mspdi_pj12.xsd, Project 2007+ — the same version mspdi.js's own header
 * cites), not guessed; see PB-7's plan doc for the source-by-source list.
 * Manual/ManualStart/ManualFinish have no public schema page at all (a
 * Project 2010+ addition) — placed right after DurationFormat, matching both
 * real-world Project 2010+ exports and this repo's own synthetic.xml fixture,
 * flagged the same "corroborated, not confirmed" way mspdi.js's own header
 * flags the read side of the same three fields.
 *
 * Known, pre-existing limitation inherited from the reader: parseTask's own
 * `raw` capture stores an unconsumed element's .textContent, which silently
 * flattens any element with nested children (e.g. a real ExtendedAttribute or
 * OutlineCode) to its concatenated leaf text. That was already true for every
 * PB since PB-1; this writer doesn't attempt to reconstruct those two
 * specifically (dropped, not mis-written) and only round-trips genuinely
 * simple scalar unconsumed elements, which is what `raw` actually captures in
 * practice for every field the schema defines as a plain string/number/date.
 */

const LINK_TYPE_CODE = Object.fromEntries(Object.entries(LINK_TYPES).map(([code, name]) => [name, Number(code)]));
const CONSTRAINT_TYPE_CODE = Object.fromEntries(Object.entries(CONSTRAINT_TYPES).map(([code, name]) => [name, Number(code)]));
// One representative numeric code per semantic lag unit — DURATION_FORMAT_UNIT is
// many-to-one (estimated vs. not), so there's no single clean inverse; these three
// non-estimated codes are what mspdi.js's own lagFormatOf() defaults to on the way in.
const LAG_FORMAT_CODE = { working: 7, elapsed: 8, percent: 19 };

const BOOL_TASK_KEYS = new Set(["Milestone", "Summary", "Critical", "Manual"]);

// Project root, in mspdi_pj12.xsd sequence order, up to where Calendars/Tasks/
// Resources/Assignments (handled separately as containers) begin.
const PROJECT_TAG_ORDER = [
  "SaveVersion", "UID", "Name", "Title", "Subject", "Category", "Company", "Manager", "Author",
  "CreationDate", "Revision", "LastSaved", "ScheduleFromStart", "StartDate", "FinishDate", "FYStartDate",
  "CriticalSlackLimit", "CurrencyDigits", "CurrencySymbol", "CurrencyCode", "CurrencySymbolPosition",
  "CalendarUID", "DefaultStartTime", "DefaultFinishTime", "MinutesPerDay", "MinutesPerWeek", "DaysPerMonth",
  "DefaultTaskType", "DefaultFixedCostAccrual", "DefaultStandardRate", "DefaultOvertimeRate", "DurationFormat",
  "WorkFormat", "EditableActualCosts", "HonorConstraints", "EarnedValueMethod", "InsertedProjectsLikeSummary",
  "MultipleCriticalPaths", "NewTasksEffortDriven", "NewTasksEstimated", "SplitsInProgressTasks", "SpreadActualCost",
  "SpreadPercentComplete", "TaskUpdatesResource", "FiscalYearStart", "WeekStartDay", "MoveCompletedEndsBack",
  "MoveRemainingStartsBack", "MoveRemainingStartsForward", "MoveCompletedEndsForward", "BaselineForEarnedValue",
  "AutoAddNewResourcesAndTasks", "StatusDate", "CurrentDate", "MicrosoftProjectServerURL", "Autolink",
  "NewTaskStartDate", "DefaultTaskEVMethod", "ProjectExternallyEdited", "ExtendedCreationDate", "ActualsInSync",
  "RemoveFileProperties", "AdminProject",
];

// Task, in schema sequence order, up to PredecessorLink (handled separately, repeated
// per predecessor) — Manual/ManualStart/ManualFinish inserted per the header note above.
const TASK_TAG_ORDER = [
  "UID", "ID", "Name", "Type", "IsNull", "CreateDate", "Contact", "WBS", "WBSLevel", "OutlineNumber",
  "OutlineLevel", "Priority", "Start", "Finish", "Duration", "DurationFormat", "Manual", "ManualStart",
  "ManualFinish", "Work", "Stop", "Resume", "ResumeValid", "EffortDriven", "Recurring", "OverAllocated",
  "Estimated", "Milestone", "Summary", "Critical", "IsSubproject", "IsSubprojectReadOnly", "SubprojectName",
  "ExternalTask", "ExternalTaskProject", "EarlyStart", "EarlyFinish", "LateStart", "LateFinish", "StartVariance",
  "FinishVariance", "WorkVariance", "FreeSlack", "TotalSlack", "FixedCost", "FixedCostAccrual", "PercentComplete",
  "PercentWorkComplete", "Cost", "OvertimeCost", "OvertimeWork", "ActualStart", "ActualFinish", "ActualDuration",
  "ActualCost", "ActualOvertimeCost", "ActualWork", "ActualOvertimeWork", "RegularWork", "RemainingDuration",
  "RemainingCost", "RemainingWork", "RemainingOvertimeCost", "RemainingOvertimeWork", "ACWP", "CV",
  "ConstraintType", "CalendarUID", "ConstraintDate", "Deadline", "LevelAssignments", "LevelingCanSplit",
  "LevelingDelay", "LevelingDelayFormat", "PreLeveledStart", "PreLeveledFinish", "Hyperlink", "HyperlinkAddress",
  "HyperlinkSubAddress", "IgnoreResourceCalendar", "Notes", "HideBar", "Rollup", "BCWS", "BCWP",
  "PhysicalPercentComplete", "EarnedValueMethod",
];
// After PredecessorLink(s): ActualWorkProtected/ActualOvertimeWorkProtected are simple
// duration scalars, safe to round-trip from raw; ExtendedAttribute/OutlineCode/
// TimephasedData are skipped entirely (see the module header's flattening note).
const TASK_TAIL_RAW_ONLY = ["ActualWorkProtected", "ActualOvertimeWorkProtected"];

function escapeXml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function tag(name, value) {
  return value == null ? "" : `<${name}>${escapeXml(value)}</${name}>\n`;
}
function boolTag(name, value) {
  return `<${name}>${value ? 1 : 0}</${name}>\n`;
}
/** Writes every tag in `order`: the modeled value if we have one (even null — that
    still means "we modeled this, just has no value here", so raw is never consulted
    for it), else the original preserved text from `raw`. "Ours wins" falls out for
    free — a tag present in both never reaches the raw branch. */
function writeOrderedTags(order, modeled, raw, boolKeys = new Set()) {
  let xml = "";
  for (const key of order) {
    if (Object.prototype.hasOwnProperty.call(modeled, key)) {
      const v = modeled[key];
      if (boolKeys.has(key)) xml += boolTag(key, v);
      else xml += tag(key, v);
    } else if (raw[key] != null) {
      xml += tag(key, raw[key]);
    }
  }
  return xml;
}

function minuteOfDayToTime(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`;
}

function writeWeekDays(week) {
  let xml = "<WeekDays>\n";
  for (let dayType = 1; dayType <= 7; dayType++) {
    const intervals = week?.[dayType] ?? [];
    xml += "<WeekDay>\n" + tag("DayType", dayType) + boolTag("DayWorking", intervals.length > 0);
    if (intervals.length > 0) {
      xml += "<WorkingTimes>\n";
      for (const iv of intervals) xml += "<WorkingTime>\n" + tag("FromTime", minuteOfDayToTime(iv.from)) + tag("ToTime", minuteOfDayToTime(iv.to)) + "</WorkingTime>\n";
      xml += "</WorkingTimes>\n";
    }
    xml += "</WeekDay>\n";
  }
  return xml + "</WeekDays>\n";
}

function writeExceptions(exceptionRows) {
  if (!exceptionRows.length) return "";
  let xml = "<Exceptions>\n";
  for (const ex of exceptionRows) {
    xml += "<Exception>\n";
    xml += "<TimePeriod>\n" + tag("FromDate", `${ex.start_date}T00:00:00`) + tag("ToDate", `${ex.end_date}T23:59:00`) + "</TimePeriod>\n";
    xml += tag("Name", ex.name);
    xml += boolTag("DayWorking", ex.working);
    if (ex.working && ex.intervals?.length) {
      xml += "<WorkingTimes>\n";
      for (const iv of ex.intervals) xml += "<WorkingTime>\n" + tag("FromTime", minuteOfDayToTime(iv.from)) + tag("ToTime", minuteOfDayToTime(iv.to)) + "</WorkingTime>\n";
      xml += "</WorkingTimes>\n";
    }
    xml += "</Exception>\n";
  }
  return xml + "</Exceptions>\n";
}

function writeCalendar(cal, exceptionRows, calendarUid) {
  let xml = "<Calendar>\n";
  xml += tag("UID", calendarUid) + tag("Name", cal.name) + boolTag("IsBaseCalendar", cal.extra?.isBaseCalendar ?? true);
  xml += tag("BaseCalendarUID", cal.extra?.baseCalendarUid ?? -1);
  xml += writeWeekDays(cal.week);
  xml += writeExceptions(exceptionRows);
  xml += "<WorkWeeks></WorkWeeks>\n";
  return xml + "</Calendar>\n";
}

/** Groups by parent_id (sorted by sort_index, same as every other display-order
    computation in this app) and assigns outline numbers — a self-contained
    equivalent of hierarchy.js's buildOrder() rather than importing it from ui/,
    so this stays a standalone pure module like mspdi.js itself. */
function buildDisplayOrder(tasksById) {
  const byParent = new Map();
  for (const t of Object.values(tasksById)) {
    const key = t.parent_id ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(t);
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sort_index ?? 0) - (b.sort_index ?? 0));

  const order = [];
  const depthOf = new Map();
  const outlineNumberOf = new Map();
  function walk(parentKey, depth, prefix) {
    (byParent.get(parentKey) ?? []).forEach((t, i) => {
      const num = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
      order.push(t.id);
      depthOf.set(t.id, depth);
      outlineNumberOf.set(t.id, num);
      walk(t.id, depth + 1, num);
    });
  }
  walk(null, 0, "");
  return { order, depthOf, outlineNumberOf };
}

function writeProjectSummaryTask(tasksById) {
  const rows = Object.values(tasksById);
  const starts = rows.map((t) => t.early_start).filter(Boolean).sort();
  const finishes = rows.map((t) => t.early_finish).filter(Boolean).sort();
  const modeled = {
    UID: 0, ID: 0, Name: "", OutlineLevel: 0,
    Start: starts[0] ?? null, Finish: finishes[finishes.length - 1] ?? null,
    Summary: true,
  };
  return "<Task>\n" + writeOrderedTags(["UID", "ID", "Name", "OutlineLevel", "Start", "Finish", "Summary"], modeled, {}, new Set(["Summary"])) + "</Task>\n";
}

function writePredecessorLinks(links, uidByTaskId) {
  let xml = "";
  for (const link of links) {
    xml += "<PredecessorLink>\n";
    xml += tag("PredecessorUID", uidByTaskId.get(link.pred_id));
    xml += tag("Type", LINK_TYPE_CODE[link.type] ?? 1);
    xml += tag("LinkLag", Math.round((link.lag_min ?? 0) * 10));
    xml += tag("LagFormat", LAG_FORMAT_CODE[link.lag_format] ?? 7);
    xml += "</PredecessorLink>\n";
  }
  return xml;
}

function writeBaselines(task, baselineRows) {
  let xml = "";
  for (const b of baselineRows) {
    const entry = b.data?.[task.uid];
    if (!entry) continue;
    xml += "<Baseline>\n" + tag("Number", b.number) + tag("Start", entry.start) + tag("Finish", entry.finish);
    if (entry.duration_min != null) xml += tag("Duration", formatIsoDuration(entry.duration_min));
    xml += "</Baseline>\n";
  }
  return xml;
}

function writeTask(task, ctx) {
  const raw = task.extra?.raw ?? {};
  const isManual = task.mode === "manual";
  const modeled = {
    UID: task.uid, ID: ctx.displayId, Name: task.name ?? "",
    WBS: ctx.outlineNumber, OutlineNumber: ctx.outlineNumber, OutlineLevel: ctx.outlineLevel,
    Start: task.early_start, Finish: task.early_finish,
    Duration: formatIsoDuration(task.duration_min), DurationFormat: task.duration_format ?? "7",
    Manual: isManual, ManualStart: isManual ? task.manual_start : null, ManualFinish: isManual ? task.manual_finish : null,
    Milestone: !!task.is_milestone, Summary: ctx.isSummary, Critical: !!task.is_critical,
    EarlyStart: task.early_start, EarlyFinish: task.early_finish, LateStart: task.late_start, LateFinish: task.late_finish,
    FreeSlack: task.free_float_min != null ? task.free_float_min * 10 : null,
    TotalSlack: task.total_float_min != null ? task.total_float_min * 10 : null,
    PercentComplete: task.percent_complete,
    ActualStart: task.actual_start, ActualFinish: task.actual_finish,
    RemainingDuration: task.remaining_min != null ? formatIsoDuration(task.remaining_min) : null,
    ConstraintType: CONSTRAINT_TYPE_CODE[task.constraint_type ?? "ASAP"] ?? 0,
    CalendarUID: task.calendar_id ? ctx.calendarUidByRowId.get(task.calendar_id) ?? null : null,
    ConstraintDate: task.constraint_date, Deadline: task.deadline, Notes: task.notes,
  };

  let xml = "<Task>\n";
  xml += writeOrderedTags(TASK_TAG_ORDER, modeled, raw, BOOL_TASK_KEYS);
  xml += writePredecessorLinks(ctx.predecessorLinks, ctx.uidByTaskId);
  for (const key of TASK_TAIL_RAW_ONLY) if (raw[key] != null) xml += tag(key, raw[key]);
  xml += writeBaselines(task, ctx.baselineRows);
  return xml + "</Task>\n";
}

/** writeMspdi(state, {includeBaselines=true}) -> MSPDI XML string. `state` is
    scheduleReducer.js's shape (scheduleMeta/calendars/exceptions/tasks/links/
    baselines) — the same shape ScheduleBuilderPage already holds in memory. */
export function writeMspdi(state, { includeBaselines = true } = {}) {
  const scheduleRaw = state.scheduleMeta?.extra?.raw ?? {};
  const scheduleOptions = state.scheduleMeta?.options ?? {};
  const calendarRows = Object.values(state.calendars);
  const calendarUidByRowId = new Map(calendarRows.map((c, i) => [c.id, i + 1]));
  const exceptionsByCalendar = new Map();
  for (const ex of Object.values(state.exceptions)) {
    if (!exceptionsByCalendar.has(ex.calendar_id)) exceptionsByCalendar.set(ex.calendar_id, []);
    exceptionsByCalendar.get(ex.calendar_id).push(ex);
  }

  const modeledProject = {
    Name: state.scheduleMeta.name,
    StartDate: state.scheduleMeta.start_date,
    CalendarUID: state.scheduleMeta.calendar_id ? calendarUidByRowId.get(state.scheduleMeta.calendar_id) ?? null : null,
    MinutesPerDay: scheduleOptions.minutesPerDay ?? 480,
    MinutesPerWeek: scheduleOptions.minutesPerWeek ?? 2400,
    DaysPerMonth: scheduleOptions.daysPerMonth ?? 20,
    DurationFormat: 7,
    StatusDate: state.scheduleMeta.status_date,
  };

  let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Project xmlns="http://schemas.microsoft.com/project">\n';
  xml += writeOrderedTags(PROJECT_TAG_ORDER, modeledProject, scheduleRaw);

  xml += "<Calendars>\n";
  for (const cal of calendarRows) xml += writeCalendar(cal, exceptionsByCalendar.get(cal.id) ?? [], calendarUidByRowId.get(cal.id));
  xml += "</Calendars>\n";

  const { order, depthOf, outlineNumberOf } = buildDisplayOrder(state.tasks);
  const parentIds = new Set(Object.values(state.tasks).map((t) => t.parent_id).filter((id) => id != null));
  const uidByTaskId = new Map(Object.values(state.tasks).map((t) => [t.id, t.uid]));
  const linksBySucc = new Map();
  for (const l of Object.values(state.links)) {
    if (!linksBySucc.has(l.succ_id)) linksBySucc.set(l.succ_id, []);
    linksBySucc.get(l.succ_id).push(l);
  }
  const baselineRows = includeBaselines ? Object.values(state.baselines) : [];

  xml += "<Tasks>\n" + writeProjectSummaryTask(state.tasks);
  order.forEach((id, i) => {
    xml += writeTask(state.tasks[id], {
      displayId: i + 1, outlineLevel: depthOf.get(id) + 1, outlineNumber: outlineNumberOf.get(id),
      isSummary: parentIds.has(id), predecessorLinks: linksBySucc.get(id) ?? [], uidByTaskId, calendarUidByRowId, baselineRows,
    });
  });
  xml += "</Tasks>\n";

  xml += "</Project>\n";
  return xml;
}
