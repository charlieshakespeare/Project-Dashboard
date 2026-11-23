import { describe, it, expect } from "vitest";
import { loadState, applyCommand, invertCommand } from "../scheduleReducer.js";
import { buildOrder } from "../hierarchy.js";
import { makeSetBaselineCommand, makeClearBaselineCommand, baselineWouldOverwrite, findBaselineByNumber } from "../baselineCommands.js";

function task(id, uid, parent_id, sort_index, overrides = {}) {
  return {
    id, schedule_id: "sched-1", uid, parent_id, sort_index, name: `Task ${uid}`, mode: "auto",
    duration_min: 480, early_start: "2026-01-05T08:00:00", early_finish: "2026-01-05T16:00:00",
    ...overrides,
  };
}

function freshState(baselines = []) {
  return loadState({
    schedule: { id: "sched-1", project_id: "proj-1", name: "Test", kind: "xburo", version: 1, start_date: "2026-01-05T08:00:00", status_date: null, calendar_id: null, options: {}, extra: {} },
    calendars: [], exceptions: [],
    tasks: [task("a", 1, null, 0), task("b", 2, null, 1)],
    links: [], baselines,
  });
}

function undoRedoRoundTrip(state, command) {
  const afterApply = applyCommand(state, command);
  const afterUndo = applyCommand(afterApply, invertCommand(command));
  const afterRedo = applyCommand(afterUndo, command);
  return { afterApply, afterUndo, afterRedo };
}

describe("makeSetBaselineCommand", () => {
  it("scope 'all' snapshots every task keyed by uid", () => {
    const state = freshState();
    const cmd = makeSetBaselineCommand(state, buildOrder(state.tasks), { number: 0, name: "Baseline", scope: "all", selectedIds: [] });
    const applied = applyCommand(state, cmd);
    const row = findBaselineByNumber(applied, 0);
    expect(row.data).toEqual({
      1: { start: "2026-01-05T08:00:00", finish: "2026-01-05T16:00:00", duration_min: 480 },
      2: { start: "2026-01-05T08:00:00", finish: "2026-01-05T16:00:00", duration_min: 480 },
    });
  });

  it("scope 'selection' merges into existing data, leaving other uids untouched", () => {
    const existing = { id: "bl-0", schedule_id: "sched-1", number: 0, name: "Baseline", captured_at: null, captured_by: null, data: { 1: { start: "old", finish: "old", duration_min: 1 }, 2: { start: "old2", finish: "old2", duration_min: 1 } } };
    const state = freshState([existing]);
    const cmd = makeSetBaselineCommand(state, buildOrder(state.tasks), { number: 0, name: null, scope: "selection", selectedIds: ["a"] });
    const applied = applyCommand(state, cmd);
    const row = findBaselineByNumber(applied, 0);
    expect(row.data[1]).toEqual({ start: "2026-01-05T08:00:00", finish: "2026-01-05T16:00:00", duration_min: 480 }); // re-snapshotted
    expect(row.data[2]).toEqual({ start: "old2", finish: "old2", duration_min: 1 }); // untouched
    expect(row.id).toBe("bl-0"); // same row, not a second baseline at number 0
  });

  it("returns null for an empty selection", () => {
    const state = freshState();
    expect(makeSetBaselineCommand(state, buildOrder(state.tasks), { number: 0, name: null, scope: "selection", selectedIds: [] })).toBeNull();
  });

  it("undo of a new baseline removes it; undo of an overwrite restores the prior data", () => {
    const state = freshState();
    const createCmd = makeSetBaselineCommand(state, buildOrder(state.tasks), { number: 0, name: "B0", scope: "all", selectedIds: [] });
    const { afterUndo: afterCreateUndo } = undoRedoRoundTrip(state, createCmd);
    expect(Object.keys(afterCreateUndo.baselines)).toHaveLength(0);

    const afterCreate = applyCommand(state, createCmd);
    const overwriteCmd = makeSetBaselineCommand(afterCreate, buildOrder(afterCreate.tasks), { number: 0, name: "B0 renamed", scope: "all", selectedIds: [] });
    const { afterUndo } = undoRedoRoundTrip(afterCreate, overwriteCmd);
    expect(findBaselineByNumber(afterUndo, 0).name).toBe("B0");
  });
});

describe("makeClearBaselineCommand", () => {
  it("deletes the baseline row for that number", () => {
    const existing = { id: "bl-0", schedule_id: "sched-1", number: 0, name: "B0", captured_at: null, captured_by: null, data: {} };
    const state = freshState([existing]);
    const applied = applyCommand(state, makeClearBaselineCommand(state, 0));
    expect(findBaselineByNumber(applied, 0)).toBeNull();
  });

  it("returns null when there's nothing to clear", () => {
    const state = freshState();
    expect(makeClearBaselineCommand(state, 5)).toBeNull();
  });
});

describe("baselineWouldOverwrite", () => {
  it("is false when no baseline exists yet at that number", () => {
    const state = freshState();
    expect(baselineWouldOverwrite(state, 0, "all", ["a", "b"])).toBe(false);
  });

  it("is true for scope 'all' when the existing baseline has any data", () => {
    const existing = { id: "bl-0", number: 0, data: { 1: {} } };
    const state = freshState([existing]);
    expect(baselineWouldOverwrite(state, 0, "all", [])).toBe(true);
  });

  it("for scope 'selection', only true if a targeted task's uid already has data", () => {
    const existing = { id: "bl-0", number: 0, data: { 1: {} } };
    const state = freshState([existing]);
    expect(baselineWouldOverwrite(state, 0, "selection", ["a"])).toBe(true); // a is uid 1
    expect(baselineWouldOverwrite(state, 0, "selection", ["b"])).toBe(false); // b is uid 2, no data yet
  });
});
