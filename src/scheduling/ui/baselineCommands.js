/**
 * Baseline command creators — same {type, label, ops} shape as commands.js/
 * calendarCommands.js, operating on the new state.baselines map (PB-5;
 * scheduleReducer.js now treats it like every other editable slice).
 *
 * data is keyed by task UID (not id), per the brief, so a baseline snapshot
 * still means something across an MSPDI re-import that regenerates ids but
 * keeps the same MS-Project-style uids.
 *
 * captured_by isn't set here — save_schedule_changes always stamps it with
 * the calling user's auth.uid() server-side regardless of what's sent (PB-5
 * migration), so there's nothing meaningful for a pure, I/O-free command
 * creator to put there. The optimistic local copy shows it blank until the
 * next full reload; harmless, since it's a display-only field.
 */
import { upsertOp } from "./commands.js";

export function findBaselineByNumber(state, number) {
  return Object.values(state.baselines).find((b) => b.number === number) ?? null;
}

function snapshotOf(task) {
  return { start: task.early_start, finish: task.early_finish, duration_min: task.duration_min };
}

/** True if setting a baseline at `number` over `targetIds` (the ones about to
    be snapshotted) would overwrite data the existing baseline at that number
    already has — the caller confirms with the user before calling
    makeSetBaselineCommand when this is true. */
export function baselineWouldOverwrite(state, number, scope, targetIds) {
  const existing = findBaselineByNumber(state, number);
  if (!existing) return false;
  if (scope === "all") return Object.keys(existing.data ?? {}).length > 0;
  return targetIds.some((id) => {
    const uid = state.tasks[id]?.uid;
    return uid != null && existing.data?.[uid] != null;
  });
}

/** scope "all" replaces the baseline's whole data object (every task in
    orderInfo.order); scope "selection" merges just the selected tasks' uids
    into whatever data already exists for this baseline number, leaving every
    other uid's entry untouched. */
export function makeSetBaselineCommand(state, orderInfo, { number, name, scope, selectedIds }) {
  const existing = findBaselineByNumber(state, number);
  const targetIds = scope === "all" ? orderInfo.order : [...selectedIds];
  if (!targetIds.length) return null;

  const data = scope === "all" ? {} : { ...(existing?.data ?? {}) };
  for (const id of targetIds) {
    const task = state.tasks[id];
    if (!task) continue;
    data[task.uid] = snapshotOf(task);
  }

  const id = existing?.id ?? crypto.randomUUID();
  const row = {
    id, schedule_id: state.scheduleMeta.id, number,
    name: name ?? existing?.name ?? null,
    captured_at: new Date().toISOString(),
    captured_by: existing?.captured_by ?? null,
    data,
  };
  return { type: "setBaseline", label: `Set baseline ${number}`, ops: [upsertOp("baselines", id, existing ?? null, row)] };
}

export function makeClearBaselineCommand(state, number) {
  const existing = findBaselineByNumber(state, number);
  if (!existing) return null;
  return { type: "clearBaseline", label: `Clear baseline ${number}`, ops: [{ scope: "baselines", kind: "delete", id: existing.id, before: existing, after: null }] };
}
