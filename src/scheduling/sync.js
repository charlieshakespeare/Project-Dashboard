/**
 * PB-8: pure mapping from a schedule's reducer state + its computed columns
 * into the payload apply_schedule_sync (0019_dashboard_sync.sql) writes back
 * onto the dashboard's existing projects fields and register_items rows. No
 * Supabase/React — scheduleDb.js is the only caller that turns this into a
 * network call.
 *
 * computeVariance is imported from ui/variance.js (not duplicated) — it has
 * no React/DOM dependency of its own, and reusing PB-5's own
 * tested working-day arithmetic here is preferable to reimplementing
 * calendar-aware day counting a second time, even though this file
 * otherwise keeps itself standalone like mspdi.js/mspdiWrite.js do.
 */
import { toMinutes, fromMinutes } from "./time.js";
import { computeVariance } from "./ui/variance.js";

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** minutes -> "YYYY-MM-DD", "" if null. */
function toIsoDate(minutes) {
  if (minutes == null) return "";
  return fromMinutes(minutes).slice(0, 10);
}

/** "YYYY-MM-DD" -> "5 Mar" with a zero-padded day, e.g. "05 Mar" — matches the
    one existing formatter in the codebase that already produces this exact
    shape (ProgramReviewDashboard.jsx's formatDateLabel), but derived directly
    from the ISO string's own digits rather than Date#toLocaleDateString, so
    it's deterministic regardless of host locale/timezone — this module is
    unit-tested and must not depend on either. */
function toDdMon(isoDate) {
  const m = ISO_DATE_RE.exec(isoDate ?? "");
  if (!m) return "";
  const [, , mo, d] = m;
  return `${d} ${MONTH_ABBR[Number(mo) - 1]}`;
}

/** not started (no actual start, 0%) -> P; started, not finished -> IP; complete -> C. */
export const MILESTONE_CODE_MAP = (task) => {
  const pct = task.percent_complete ?? 0;
  if (task.actual_finish || pct >= 100) return "C";
  if (task.actual_start || pct > 0) return "IP";
  return "P";
};

/** Display order + "has children" check, off parent_id/sort_index only —
    deliberately not importing ui/hierarchy.js's buildOrder, same reasoning
    PB-7's mspdiWrite.js already used for its own buildDisplayOrder: keeps
    this file standalone rather than pulling in a ui/ module that carries
    more than this one needs. */
function buildLocalOrder(tasksById) {
  const byParent = new Map();
  for (const t of Object.values(tasksById)) {
    const key = t.parent_id ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(t);
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sort_index ?? 0) - (b.sort_index ?? 0));
  const order = [];
  function walk(parentKey) {
    for (const t of byParent.get(parentKey) ?? []) {
      order.push(t.id);
      walk(t.id);
    }
  }
  walk(null);
  const isSummary = (id) => (byParent.get(id) ?? []).length > 0;
  return { order, isSummary };
}

/**
 * scheduleState: the reducer's {scheduleMeta, tasks, baselines} shape.
 * computed: computedById from useScheduleEngine (minutes, keyed by task id).
 * calendar: resolveScheduleCalendar(scheduleState).calendar — passed in by
 * the caller (ScheduleBuilderPage already resolves it for its own baseline
 * variance column) rather than re-resolved here, since that resolution lives
 * in ui/calendarCommands.js.
 */
export function buildSyncPayload(scheduleState, computed, calendar) {
  const tasksById = scheduleState.tasks;
  const ids = Object.keys(tasksById);
  const { order, isSummary } = buildLocalOrder(tasksById);
  const options = scheduleState.scheduleMeta?.options ?? {};

  let startMin = null;
  let scheduleFinishMin = null;
  for (const id of ids) {
    const task = tasksById[id];
    const c = computed[id];
    if (!c) continue;
    const effectiveStartMin = task.actual_start ? toMinutes(task.actual_start) : c.earlyStart;
    if (effectiveStartMin != null && (startMin == null || effectiveStartMin < startMin)) startMin = effectiveStartMin;
    if (c.earlyFinish != null && (scheduleFinishMin == null || c.earlyFinish > scheduleFinishMin)) scheduleFinishMin = c.earlyFinish;
  }

  const milestoneEntries = [];
  for (const id of order) {
    const task = tasksById[id];
    const c = computed[id];
    if (!task?.is_key_milestone || isSummary(id) || !c) continue;
    milestoneEntries.push({
      schedule_task_id: id,
      name: task.name ?? "",
      finishMin: c.earlyFinish,
      code: MILESTONE_CODE_MAP(task),
    });
  }
  milestoneEntries.sort((a, b) => (a.finishMin ?? 0) - (b.finishMin ?? 0));
  const milestones = milestoneEntries.map((m, i) => ({
    schedule_task_id: m.schedule_task_id, name: m.name, date: toIsoDate(m.finishMin), code: m.code, sort: i,
  }));

  // pc_date: options.pc_task_uid's forecast finish -> else the latest-finishing
  // key milestone -> else the schedule's own overall finish.
  let pcFinishMin = null;
  let pcTaskUidResolved = null;
  if (options.pc_task_uid != null) {
    const pcTaskId = ids.find((id) => tasksById[id].uid === options.pc_task_uid);
    if (pcTaskId && computed[pcTaskId]) {
      pcFinishMin = computed[pcTaskId].earlyFinish;
      pcTaskUidResolved = options.pc_task_uid;
    }
  }
  if (pcFinishMin == null && milestoneEntries.length > 0) {
    const latest = milestoneEntries.reduce((max, m) => (m.finishMin > (max?.finishMin ?? -Infinity) ? m : max), null);
    pcFinishMin = latest?.finishMin ?? null;
  }
  if (pcFinishMin == null) pcFinishMin = scheduleFinishMin;

  // next_milestone/next_date: first not-complete milestone, by forecast date.
  const nextEntry = milestoneEntries.find((m) => m.code !== "C");

  const phases = order
    .filter((id) => tasksById[id]?.is_phase)
    .map((id) => {
      const task = tasksById[id];
      const c = computed[id];
      return { id, name: task.name ?? "", start: toIsoDate(c?.earlyStart), end: toIsoDate(c?.earlyFinish) };
    });

  // pc_variance_days: only meaningful when a specific task is pinned as the
  // PC milestone (the fallbacks above have no single task to compare a
  // baseline against) and that task has a baseline-0 entry.
  let pcVarianceDays = null;
  if (calendar && pcFinishMin != null && pcTaskUidResolved != null) {
    const baseline0 = Object.values(scheduleState.baselines ?? {}).find((b) => b.number === 0);
    const entry = baseline0?.data?.[pcTaskUidResolved];
    if (entry?.finish) pcVarianceDays = computeVariance(calendar, pcFinishMin, toMinutes(entry.finish));
  }

  return {
    start_date: toIsoDate(startMin),
    pc_date: toIsoDate(pcFinishMin),
    next_milestone: nextEntry?.name ?? "",
    next_date: nextEntry ? toDdMon(toIsoDate(nextEntry.finishMin)) : "",
    milestones,
    phases,
    pc_variance_days: pcVarianceDays,
  };
}

/** Fed by db.js's loadProgramData(), which batches schedule_project_summary
    alongside actions/register_items/project_contacts — one query for the
    whole program, never a per-component query. */
export function isProjectScheduleLinked(project) {
  return project.scheduleSync != null;
}
