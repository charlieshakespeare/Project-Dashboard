/**
 * Pure baseline-variance math (PB-5). Consumes calendar.js's existing exported
 * isWorking() the same way ScheduleGantt.jsx's NonWorkingShading and
 * MonthPreview.jsx already do — nothing here is added to calendar.js itself.
 */
import { isWorking } from "../calendar.js";

const DAY_MIN = 24 * 60;

/** A day counts as "working" if it has a working interval covering 9am OR 2pm —
    two samples, not one, so this works for both a lunch-split calendar (e.g.
    8-12 & 1-5) and a non-split one, without depending on either sample landing
    inside whichever exact hours a given calendar happens to use. isWorking()
    is calendar.js's own exported function — this still only consumes it. */
export function isWorkingDay(calendar, dayStartMin) {
  return isWorking(calendar, dayStartMin + 9 * 60) || isWorking(calendar, dayStartMin + 14 * 60);
}

/** Counts calendar working days between two minute-marks (order-independent). */
export function workingDaysBetween(calendar, aMin, bMin) {
  const lo = Math.min(aMin, bMin);
  const hi = Math.max(aMin, bMin);
  let count = 0;
  for (let d = Math.floor(lo / DAY_MIN) * DAY_MIN; d < hi; d += DAY_MIN) {
    if (isWorkingDay(calendar, d)) count++;
  }
  return count;
}

/** Signed working-day variance: positive = currentMin is later than baselineMin
    (late/grew), negative = earlier (ahead/shrank), per the brief. */
export function computeVariance(calendar, currentMin, baselineMin) {
  if (currentMin == null || baselineMin == null) return null;
  const days = workingDaysBetween(calendar, baselineMin, currentMin);
  return currentMin >= baselineMin ? days : -days;
}

/** A single working day's length, derived from the calendar's own Monday
    working-minutes total (falling back to a standard 8h/480min day if Monday
    has none) — reasonable for any calendar with a roughly uniform working
    day, which covers every preset this app ships (calendarCommands.js's
    WEEK_PRESETS). Shared by computeDurationVariance and qualityChecks.js's
    largeLags/highFloat/longDurations thresholds — a duration or a lag has no
    calendar days of its own to count the way two absolute dates do. */
export function dayMinutesOf(calendar) {
  const monday = calendar.week?.[2] ?? [];
  return monday.reduce((sum, iv) => sum + (iv.to - iv.from), 0) || 480;
}

export function computeDurationVariance(calendar, currentDurationMin, baselineDurationMin) {
  if (currentDurationMin == null || baselineDurationMin == null) return null;
  return Math.round((currentDurationMin - baselineDurationMin) / dayMinutesOf(calendar));
}

/** A summary's baseline entry if one was actually stored for it (data is keyed
    by uid, not id), else the min start / max finish of its children's baseline
    entries (recursing through nested summaries), skipping any child with no
    baseline data at all. Returns null if neither the summary nor any
    descendant has baseline data. Duration isn't meaningful for a rolled-up
    summary (it's not one continuous task), so it's left null — only
    start/finish drive the Gantt baseline bar and the Start/Finish Var columns. */
export function rollupBaselineForSummary(baselineData, orderInfo, tasksById, summaryId) {
  const ownUid = tasksById[summaryId]?.uid;
  if (ownUid != null && baselineData[ownUid]) return baselineData[ownUid];

  let start = null;
  let finish = null;
  for (const childId of orderInfo.childrenOf(summaryId)) {
    const entry = orderInfo.isSummary(childId)
      ? rollupBaselineForSummary(baselineData, orderInfo, tasksById, childId)
      : baselineData[tasksById[childId]?.uid];
    if (!entry) continue;
    if (entry.start != null && (start == null || entry.start < start)) start = entry.start;
    if (entry.finish != null && (finish == null || entry.finish > finish)) finish = entry.finish;
  }
  return start == null && finish == null ? null : { start, finish, duration_min: null };
}
