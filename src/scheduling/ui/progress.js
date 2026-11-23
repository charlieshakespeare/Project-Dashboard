/**
 * Pure, MS-Project-semantics progress-entry rules (PB-5). Each exported rule
 * is documented with the exact behaviour it implements. None of this touches
 * src/scheduling/engine.js — the engine already derives earlyStart/earlyFinish
 * from actualStart/actualFinish/remainingMin/percentComplete (its own Rule 11,
 * engine.js:241-263); this module only decides what a USER EDIT should write
 * back to the row so the engine's existing rule sees a consistent input.
 *
 * `edits` is a partial patch using the same snake_case keys as a task row —
 * only the field(s) the user just touched this edit, `null` meaning
 * "explicitly cleared" (as opposed to `undefined`/absent, meaning "untouched").
 */
import { toMinutes, fromMinutes } from "../time.js";
import { workingBetween } from "../calendar.js";

/**
 * Rule: entering Remaining Duration recomputes percent_complete so the two
 * stay consistent with the exact formula engine.js:255 uses in reverse
 * (remaining = round(duration * (1 - pct/100))  =>  pct = round(100 * (1 - remaining/duration))).
 * A zero-duration task (a milestone-shaped edge case) has no meaningful
 * fraction — treated as 100% once its remaining duration reaches 0, else 0%.
 */
function percentFromRemaining(durationMin, remainingMin) {
  if (!durationMin || durationMin <= 0) return remainingMin <= 0 ? 100 : 0;
  const pct = Math.round(100 * (1 - remainingMin / durationMin));
  return Math.max(0, Math.min(100, pct));
}

/**
 * Computes the full, consistent patch for a progress-field edit. `scheduled`
 * overrides which "current scheduled start/finish" to use for the two rules
 * that reference it (rule 1 below) — defaults to the row's own early_start/
 * early_finish (already kept current by MERGE_COMPUTED), but a caller with a
 * fresher computedById entry in hand (e.g. the bulk "update as scheduled"
 * action) can pass that instead.
 */
export function deriveProgressPatch(task, edits, scheduled = {}) {
  const earlyStartIso = scheduled.earlyStartIso ?? task.early_start;
  const earlyFinishIso = scheduled.earlyFinishIso ?? task.early_finish;
  const patch = { ...edits };

  // Rule: Remaining Duration edits update % complete consistently with the
  // engine's rule (see percentFromRemaining above) — and since the engine
  // prefers an explicit remaining_min over deriving it from percentComplete
  // (engine.js:255, `task.remainingMin ?? ...`), remaining_min stays exactly
  // as given; percent_complete is what gets recomputed to match it.
  if (edits.remaining_min != null) {
    patch.percent_complete = percentFromRemaining(task.duration_min, edits.remaining_min);
  }

  // Rule: a direct % Complete edit (not one just derived from Remaining
  // Duration above) clears remaining_min, so the engine falls back to
  // deriving remaining time FROM the new percentage (engine.js:255) instead
  // of silently keeping whatever was previously typed there.
  if (edits.percent_complete != null && edits.remaining_min == null) {
    patch.remaining_min = null;
  }

  // Rule: entering Actual Finish sets 100%.
  if (edits.actual_finish != null) {
    patch.percent_complete = 100;
  }

  // Rule: 100% sets Actual Finish = scheduled finish, unless the user is
  // already setting (or clearing) Actual Finish in this same edit.
  const resultingPercent = patch.percent_complete ?? task.percent_complete ?? 0;
  const resultingActualFinish = "actual_finish" in patch ? patch.actual_finish : task.actual_finish;
  if (resultingPercent >= 100 && resultingActualFinish == null) {
    patch.actual_finish = earlyFinishIso;
  }

  // Rule: entering % complete > 0 on a not-started task sets Actual Start =
  // current scheduled start.
  const resultingActualStart = "actual_start" in patch ? patch.actual_start : task.actual_start;
  if (resultingPercent > 0 && resultingActualStart == null) {
    patch.actual_start = earlyStartIso;
  }

  // Rule: clearing Actual Start clears progress entirely — the caller
  // confirms with the user BEFORE calling this with actual_start: null;
  // this function only computes the result once that's decided.
  if (edits.actual_start === null) {
    patch.actual_start = null;
    patch.actual_finish = null;
    patch.percent_complete = 0;
    patch.remaining_min = null;
  }

  return patch;
}

/** Rule: block Actual Finish < Actual Start — everything else (e.g. an actual
    date after the status date) is a soft warning, not blocked here. */
export function validateProgressPatch(task, patch) {
  const start = "actual_start" in patch ? patch.actual_start : task.actual_start;
  const finish = "actual_finish" in patch ? patch.actual_finish : task.actual_finish;
  if (start != null && finish != null && finish < start) {
    return { error: "Actual finish can't be before actual start." };
  }
  return null;
}

/** Rule: warn (not block) when an actual date falls after the status date.
    Computed outside the engine on purpose — see progress.js's header and the
    PB-5 plan's pre-flight notes (adding a new warning type to engine.js isn't
    a bug fix, so it doesn't belong there). */
export function actualAfterStatusDateWarnings(tasksById, statusDateIso) {
  if (!statusDateIso) return [];
  const statusDateMin = toMinutes(statusDateIso);
  const warnings = [];
  for (const task of Object.values(tasksById)) {
    const startMin = task.actual_start ? toMinutes(task.actual_start) : null;
    const finishMin = task.actual_finish ? toMinutes(task.actual_finish) : null;
    if ((startMin != null && startMin > statusDateMin) || (finishMin != null && finishMin > statusDateMin)) {
      warnings.push({ type: "actual-after-status-date", taskId: task.id });
    }
  }
  return warnings;
}

/**
 * Bulk "Update as scheduled to status date": for each selected, non-summary
 * task —
 *   - already finished by the status date (computed earlyFinish <= status
 *     date): actuals set as if fully complete (reuses deriveProgressPatch's
 *     actual_finish cascade, so percent_complete/actual_start follow the same
 *     rules as a manual edit would).
 *   - started but not finished by the status date: actual_start set, and
 *     percent_complete estimated from the working time already elapsed
 *     between the task's scheduled start and the status date (MS Project's
 *     own "update as scheduled" dialog does the same proportional estimate).
 *   - not yet started by the status date: left untouched.
 * calendarForTask/isSummary are injected rather than imported so this stays a
 * pure function independent of the reducer's calendar-resolution/hierarchy
 * logic (hierarchy.js, calendarCommands.js).
 */
export function tasksToUpdateAsScheduled(tasksById, computedById, statusDateIso, taskIds, { isSummary, calendarForTask }) {
  if (!statusDateIso) return [];
  const statusDateMin = toMinutes(statusDateIso);
  const patches = [];

  for (const id of taskIds) {
    const task = tasksById[id];
    const computed = computedById[id];
    if (!task || !computed || isSummary(id)) continue;

    const earlyStartIso = fromMinutes(computed.earlyStart);
    const earlyFinishIso = fromMinutes(computed.earlyFinish);

    if (computed.earlyFinish <= statusDateMin) {
      const patch = deriveProgressPatch(task, { actual_finish: earlyFinishIso }, { earlyStartIso, earlyFinishIso });
      patches.push({ id, patch });
    } else if (computed.earlyStart <= statusDateMin) {
      const calendar = calendarForTask(task);
      const elapsed = workingBetween(calendar, computed.earlyStart, statusDateMin);
      const pct = task.duration_min > 0 ? Math.max(0, Math.min(99, Math.round((elapsed / task.duration_min) * 100))) : 0;
      const patch = deriveProgressPatch(task, { actual_start: earlyStartIso, percent_complete: pct }, { earlyStartIso, earlyFinishIso });
      patches.push({ id, patch });
    }
    // else: not yet started by the status date — left untouched.
  }
  return patches;
}

function ancestorsOf(tasksById, id) {
  const result = [];
  let p = tasksById[id]?.parent_id;
  while (p) { result.push(p); p = tasksById[p]?.parent_id; }
  return result;
}

const FILTERS = {
  all: () => true,
  critical: (task, computed) => !!(computed?.isCritical ?? task.is_critical),
  incomplete: (task) => (task.percent_complete ?? 0) < 100,
  milestones: (task) => !!task.is_milestone,
  keyMilestones: (task) => !!task.is_key_milestone,
  slipping: (task, computed, ctx) => (ctx.varianceByTaskId?.[task.id]?.finishVar ?? 0) > 0,
  lateVsStatusDate: (task, computed, ctx) =>
    ctx.statusDateMin != null && computed != null && computed.earlyFinish <= ctx.statusDateMin && (task.percent_complete ?? 0) < 100,
  warnings: (task, computed, ctx) => ctx.warningTaskIds?.has(task.id) ?? false,
};

/** Returns the set of task ids that should be visible for `filterKey`, always
    including every ancestor of a match "for context" (per the brief) even
    though the ancestor itself may not match the filter. filterKey "all"
    (or an unknown key) short-circuits to every task. */
export function filterTasks(filterKey, tasksById, computedById, ctx = {}) {
  const test = FILTERS[filterKey] ?? FILTERS.all;
  if (test === FILTERS.all) return new Set(Object.keys(tasksById));

  const visible = new Set();
  for (const task of Object.values(tasksById)) {
    if (test(task, computedById[task.id], ctx)) {
      visible.add(task.id);
      for (const ancestorId of ancestorsOf(tasksById, task.id)) visible.add(ancestorId);
    }
  }
  return visible;
}

export const FILTER_KEYS = ["all", "critical", "incomplete", "slipping", "lateVsStatusDate", "milestones", "keyMilestones", "warnings"];
export const FILTER_LABELS = {
  all: "All", critical: "Critical", incomplete: "Incomplete", slipping: "Slipping",
  lateVsStatusDate: "Late vs status date", milestones: "Milestones", keyMilestones: "Key milestones", warnings: "Tasks with warnings",
};
