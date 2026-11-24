/**
 * Light DCMA-style quality checks for a contractor schedule (PB-6). Pure, no
 * React/DOM. Each check returns { key, count, taskIds }, except
 * "relationshipMix" (a reported statistic, not a pass/fail list) which also
 * carries `percent`.
 *
 * `dayMinutes` (a single calendar day's working minutes) is passed in by the
 * caller rather than computed here, so this module stays calendar-agnostic —
 * same split already used by variance.js's computeDurationVariance.
 */
import { actualAfterStatusDateWarnings } from "./progress.js"; // same directory now — lives alongside progress.js/variance.js (PB-5's other pure-but-React-free modules)

export const DEFAULT_THRESHOLDS = { largeLagDays: 5, highFloatDays: 20, longDurationDays: 44 };

const HARD_CONSTRAINTS = new Set(["MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"]);

function linksBySucc(links) {
  const m = new Map();
  for (const l of links) {
    if (!m.has(l.succ_id)) m.set(l.succ_id, []);
    m.get(l.succ_id).push(l);
  }
  return m;
}
function linksByPred(links) {
  const m = new Map();
  for (const l of links) {
    if (!m.has(l.pred_id)) m.set(l.pred_id, []);
    m.get(l.pred_id).push(l);
  }
  return m;
}

/** Open ends: a non-summary task missing a predecessor or a successor — except a
    root-level milestone with none of either, which is how a schedule's own
    Start/Finish milestones are modelled (DCMA's own stated exception). */
function openEnds(tasksById, links, isSummary) {
  const bySucc = linksBySucc(links);
  const byPred = linksByPred(links);
  const taskIds = [];
  for (const task of Object.values(tasksById)) {
    if (isSummary(task.id)) continue;
    const isRootMilestone = task.is_milestone && task.parent_id == null;
    const hasPred = (bySucc.get(task.id) ?? []).length > 0;
    const hasSucc = (byPred.get(task.id) ?? []).length > 0;
    if (isRootMilestone && (!hasPred || !hasSucc)) continue; // the schedule's own start/finish milestone
    if (!hasPred || !hasSucc) taskIds.push(task.id);
  }
  return { key: "openEnds", count: taskIds.length, taskIds };
}

function leads(links) {
  const rows = links.filter((l) => (l.lag_min ?? 0) < 0);
  return { key: "leads", count: rows.length, taskIds: rows.map((l) => l.succ_id) };
}

function largeLags(links, dayMinutes, thresholdDays) {
  const thresholdMin = thresholdDays * dayMinutes;
  const rows = links.filter((l) => l.lag_format !== "percent" && (l.lag_min ?? 0) > thresholdMin);
  return { key: "largeLags", count: rows.length, taskIds: rows.map((l) => l.succ_id) };
}

function relationshipMix(links) {
  const nonFs = links.filter((l) => l.type !== "FS");
  const percent = links.length ? Math.round((nonFs.length / links.length) * 100) : 0;
  return { key: "relationshipMix", count: nonFs.length, percent, taskIds: nonFs.map((l) => l.succ_id) };
}

function hardConstraints(tasksById) {
  const rows = Object.values(tasksById).filter((t) => HARD_CONSTRAINTS.has(t.constraint_type));
  return { key: "hardConstraints", count: rows.length, taskIds: rows.map((t) => t.id) };
}

function highFloat(tasksById, computedById, isSummary, dayMinutes, thresholdDays) {
  const thresholdMin = thresholdDays * dayMinutes;
  const rows = Object.values(tasksById).filter((t) => {
    if (isSummary(t.id)) return false;
    const floatMin = computedById[t.id]?.totalFloatMin ?? t.total_float_min;
    return floatMin != null && floatMin > thresholdMin;
  });
  return { key: "highFloat", count: rows.length, taskIds: rows.map((t) => t.id) };
}

function longDurations(tasksById, isSummary, dayMinutes, thresholdDays) {
  const thresholdMin = thresholdDays * dayMinutes;
  const rows = Object.values(tasksById).filter((t) => !isSummary(t.id) && (t.duration_min ?? 0) > thresholdMin);
  return { key: "longDurations", count: rows.length, taskIds: rows.map((t) => t.id) };
}

function missingStatusDate(statusDateIso) {
  return { key: "missingStatusDate", count: statusDateIso ? 0 : 1, taskIds: [] };
}

function actualsAfterStatusDate(tasksById, statusDateIso) {
  const warnings = actualAfterStatusDateWarnings(tasksById, statusDateIso);
  return { key: "actualsAfterStatusDate", count: warnings.length, taskIds: warnings.map((w) => w.taskId) };
}

/** A successor has started (actual_start set) while its FS predecessor hasn't
    finished (no actual_finish) — DCMA's "out of sequence" check, scoped to FS
    links per the brief's own "per FS logic" wording. */
function outOfSequenceProgress(tasksById, links) {
  const taskIds = [];
  for (const l of links) {
    if (l.type !== "FS") continue;
    const succ = tasksById[l.succ_id];
    const pred = tasksById[l.pred_id];
    if (!succ || !pred) continue;
    if (succ.actual_start != null && pred.actual_finish == null) taskIds.push(succ.id);
  }
  return { key: "outOfSequenceProgress", count: taskIds.length, taskIds: [...new Set(taskIds)] };
}

/**
 * runQualityChecks({ tasksById, links, computedById, isSummary, statusDateIso,
 *   dayMinutes, thresholds }) -> array of check results, in a fixed, stable order.
 */
export function runQualityChecks({ tasksById, links, computedById, isSummary, statusDateIso, dayMinutes, thresholds = {} }) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  return [
    openEnds(tasksById, links, isSummary),
    leads(links),
    largeLags(links, dayMinutes, t.largeLagDays),
    relationshipMix(links),
    hardConstraints(tasksById),
    highFloat(tasksById, computedById, isSummary, dayMinutes, t.highFloatDays),
    longDurations(tasksById, isSummary, dayMinutes, t.longDurationDays),
    missingStatusDate(statusDateIso),
    actualsAfterStatusDate(tasksById, statusDateIso),
    outOfSequenceProgress(tasksById, links),
  ];
}
