import { toMinutes } from "./time.js";

/**
 * Compares our computeSchedule() output against the Start/Finish/TotalSlack/
 * Critical values MS Project itself wrote into the MSPDI file being tested.
 * Shared by golden.test.js (fixture-file regression tests) and
 * scheduleDb.importMspdiFile() (the "agreement report" returned to the
 * caller on every import) — written once here rather than duplicated.
 *
 * @param {Array} parsedTasks - parseMspdi(...).tasks
 * @param {Object} computedTasks - computeSchedule(...).tasks, keyed by the
 *   same id used for each parsed task's `uid` (true for golden.test.js's
 *   direct uid-as-id mapping; importMspdiFile passes its own uid-keyed view)
 * @returns {Array<{uid, name, field, msp, ours}>} mismatches, empty if none
 */
export function compareWithMsProject(parsedTasks, computedTasks) {
  const mismatches = [];
  for (const t of parsedTasks) {
    if (t.isSummary) continue;
    const ours = computedTasks[t.uid];
    if (!ours) {
      mismatches.push({ uid: t.uid, name: t.name, field: "(unscheduled)", msp: "-", ours: "-" });
      continue;
    }
    const mspStart = t.start ? toMinutes(t.start) : null;
    const mspFinish = t.finish ? toMinutes(t.finish) : null;
    if (mspStart != null && Math.abs(mspStart - ours.earlyStart) > 1) {
      mismatches.push({ uid: t.uid, name: t.name, field: "Start", msp: t.start, ours: ours.earlyStart });
    }
    if (mspFinish != null && Math.abs(mspFinish - ours.earlyFinish) > 1) {
      mismatches.push({ uid: t.uid, name: t.name, field: "Finish", msp: t.finish, ours: ours.earlyFinish });
    }
    if (t.totalSlackMin != null && Math.abs(t.totalSlackMin - ours.totalFloatMin) > 1) {
      mismatches.push({ uid: t.uid, name: t.name, field: "TotalSlack", msp: t.totalSlackMin, ours: ours.totalFloatMin });
    }
    if (t.critical !== ours.isCritical) {
      mismatches.push({ uid: t.uid, name: t.name, field: "Critical", msp: t.critical, ours: ours.isCritical });
    }
  }
  return mismatches;
}
