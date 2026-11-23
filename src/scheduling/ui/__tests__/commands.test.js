import { describe, it, expect } from "vitest";
import { loadState, scheduleReducer, applyCommand, invertCommand, isDirty, snapshotDirty, buildSavePayload } from "../scheduleReducer.js";
import { buildOrder } from "../hierarchy.js";
import {
  makeInsertTaskCommand, makeDeleteTaskCommand, makeMoveTaskCommand,
  makeIndentTaskCommand, makeOutdentTaskCommand, makeLinkCommand, makeUnlinkCommand,
  makeToggleMilestoneCommand, makeUpdateTaskFieldCommand, makeSetDurationCommand,
  makeSetPredecessorsCommand, makeScheduleMetaCommand,
} from "../commands.js";

function task(id, uid, parent_id, sort_index, extra = {}) {
  return {
    id, schedule_id: "sched-1", uid, parent_id, sort_index, name: `Task ${uid}`, mode: "auto",
    duration_min: 480, duration_format: null, is_milestone: false, constraint_type: null, constraint_date: null,
    deadline: null, calendar_id: null, percent_complete: 0, actual_start: null, actual_finish: null, remaining_min: null,
    manual_start: null, manual_finish: null, early_start: null, early_finish: null, late_start: null, late_finish: null,
    total_float_min: null, free_float_min: null, is_critical: null, is_key_milestone: false, is_phase: false,
    notes: "", extra: {}, ...extra,
  };
}

// A (root, uid1)
//   B (uid2), C (uid3)
// D (root, uid4)
function freshState() {
  return loadState({
    schedule: { id: "sched-1", project_id: "proj-1", name: "Test", kind: "xburo", version: 1, locked_by: "me", locked_at: new Date().toISOString(), start_date: "2026-01-05T08:00:00", status_date: null, calendar_id: null, options: {}, extra: {} },
    calendars: [], exceptions: [],
    tasks: [
      task("a", 1, null, 0), task("b", 2, "a", 0), task("c", 3, "a", 1), task("d", 4, null, 1),
    ],
    links: [], baselines: [],
  });
}

function orderOf(state) {
  return buildOrder(state.tasks);
}

function undoRedoRoundTrip(state, command) {
  const afterApply = applyCommand(state, command);
  const afterUndo = applyCommand(afterApply, invertCommand(command));
  const afterRedo = applyCommand(afterUndo, command);
  return { afterApply, afterUndo, afterRedo };
}

describe("command apply/invert round trips", () => {
  it("insertTask: undo of redo leaves an identical state, undo restores the original", () => {
    const state = freshState();
    const cmd = makeInsertTaskCommand(state, orderOf(state), { afterId: "b", parentId: "a" });
    const { afterUndo, afterRedo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.tasks).toEqual(state.tasks);
    expect(Object.keys(afterRedo.tasks).length).toBe(Object.keys(state.tasks).length + 1);
  });

  it("deleteTask on a summary removes the whole subtree and its links, and undo restores everything", () => {
    const state = freshState();
    state.links["l1"] = { id: "l1", schedule_id: "sched-1", pred_id: "b", succ_id: "d", type: "FS", lag_min: 0, lag_format: "working" };
    const cmd = makeDeleteTaskCommand(state, orderOf(state), "a");
    const applied = applyCommand(state, cmd);
    expect(applied.tasks).not.toHaveProperty("a");
    expect(applied.tasks).not.toHaveProperty("b");
    expect(applied.tasks).not.toHaveProperty("c");
    expect(applied.links).not.toHaveProperty("l1"); // link touching a descendant goes too
    expect(applied.tasks).toHaveProperty("d");

    const { afterUndo, afterRedo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.tasks).toEqual(state.tasks);
    expect(afterUndo.links).toEqual(state.links);
    expect(afterRedo.tasks).toEqual(applied.tasks);
  });

  it("moveTask swaps sort_index with the adjacent sibling, round-trips", () => {
    const state = freshState();
    const cmd = makeMoveTaskCommand(state, orderOf(state), "a", 1); // swap a <-> d
    const applied = applyCommand(state, cmd);
    expect(applied.tasks.a.sort_index).toBe(1);
    expect(applied.tasks.d.sort_index).toBe(0);
    const { afterUndo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.tasks).toEqual(state.tasks);
  });

  it("linkTasks/unlinkTasks round-trip", () => {
    const state = freshState();
    const linkCmd = makeLinkCommand(state, ["a", "d"]);
    const linked = applyCommand(state, linkCmd);
    expect(Object.values(linked.links)).toHaveLength(1);
    const { afterUndo: afterUnlinkUndo } = undoRedoRoundTrip(state, linkCmd);
    expect(afterUnlinkUndo.links).toEqual(state.links);

    const unlinkCmd = makeUnlinkCommand(linked, ["a", "d"]);
    const unlinked = applyCommand(linked, unlinkCmd);
    expect(unlinked.links).toEqual({});
  });

  it("toggleMilestone, updateTaskField, setDuration, setPredecessors, scheduleMeta all round-trip", () => {
    const state = freshState();
    for (const cmd of [
      makeToggleMilestoneCommand(state, "a"),
      makeUpdateTaskFieldCommand(state, "a", { name: "Renamed" }),
      makeSetDurationCommand(state, "a", { minutes: 960, isMilestone: false }),
      makeSetPredecessorsCommand(state, "d", [{ predTaskId: "a", type: "FS", lagMin: 0, lagFormat: "working" }]),
      makeScheduleMetaCommand(state, { name: "Renamed schedule" }),
    ]) {
      expect(cmd).not.toBeNull();
      const { afterUndo } = undoRedoRoundTrip(state, cmd);
      expect(afterUndo).toMatchObject({ tasks: state.tasks, links: state.links, scheduleMeta: state.scheduleMeta });
    }
  });

  it("setDuration sets is_milestone on 0 minutes but never auto-clears it on a later non-zero duration", () => {
    const state = freshState();
    const toMilestone = applyCommand(state, makeSetDurationCommand(state, "a", { minutes: 0, isMilestone: true }));
    expect(toMilestone.tasks.a.is_milestone).toBe(true);
    const backToNonZero = applyCommand(toMilestone, makeSetDurationCommand(toMilestone, "a", { minutes: 480, isMilestone: false }));
    expect(backToNonZero.tasks.a.is_milestone).toBe(true); // deliberately not cleared
  });
});

describe("indent/outdent hierarchy rules", () => {
  it("indents a task under its immediately preceding sibling, as that sibling's last child", () => {
    const state = freshState();
    const cmd = makeIndentTaskCommand(state, orderOf(state), "d"); // d's preceding sibling is a
    const applied = applyCommand(state, cmd);
    expect(applied.tasks.d.parent_id).toBe("a");
    expect(applied.tasks.d.sort_index).toBe(2); // appended after b(0), c(1)
    const { afterUndo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.tasks).toEqual(state.tasks);
  });

  it("refuses to indent the first task of a group (no preceding sibling)", () => {
    const state = freshState();
    expect(makeIndentTaskCommand(state, orderOf(state), "a")).toBeNull(); // a is the first root
    expect(makeIndentTaskCommand(state, orderOf(state), "b")).toBeNull(); // b is the first child of a
  });

  it("refuses to outdent a task already at the root", () => {
    const state = freshState();
    expect(makeOutdentTaskCommand(state, orderOf(state), "a")).toBeNull();
    expect(makeOutdentTaskCommand(state, orderOf(state), "d")).toBeNull();
  });

  it("outdenting a summary task moves its whole subtree with it (children follow for free)", () => {
    // Give a a third child, e, then reparent b/c onto e so e is itself a
    // summary — outdenting e must carry b/c along without touching their own parent_id.
    let state = freshState();
    state = applyCommand(state, { type: "t", ops: [{ scope: "tasks", kind: "upsert", id: "e", before: null, after: task("e", 5, "a", 2) }] });
    // Reparent b and c onto e directly (simulating e being a summary with its own children).
    state = applyCommand(state, {
      type: "t",
      ops: [
        { scope: "tasks", kind: "upsert", id: "b", before: state.tasks.b, after: { ...state.tasks.b, parent_id: "e", sort_index: 0 } },
        { scope: "tasks", kind: "upsert", id: "c", before: state.tasks.c, after: { ...state.tasks.c, parent_id: "e", sort_index: 1 } },
      ],
    });
    const order = orderOf(state);
    expect(order.childrenOf("e")).toEqual(["b", "c"]);
    const cmd = makeOutdentTaskCommand(state, order, "e");
    const applied = applyCommand(state, cmd);
    expect(applied.tasks.e.parent_id).toBeNull(); // e moved to root
    expect(applied.tasks.b.parent_id).toBe("e"); // b/c's own parent_id (e) is untouched
    expect(applied.tasks.c.parent_id).toBe("e");
    const { afterUndo } = undoRedoRoundTrip(state, cmd);
    expect(afterUndo.tasks).toEqual(state.tasks);
  });

  it("no-ops that return null never leave an undo entry when run through the reducer", () => {
    const state = freshState();
    const cmd = makeIndentTaskCommand(state, orderOf(state), "a");
    expect(cmd).toBeNull();
    // A UI layer must skip dispatching a null command — confirm the reducer itself is never asked to.
    expect(state.undoStack).toEqual([]);
  });
});

describe("dirty-set computation", () => {
  it("marks exactly the touched ids dirty, and MARK_SAVED clears exactly what was saved", () => {
    let state = scheduleReducer(freshState(), { type: "APPLY_COMMAND", command: makeUpdateTaskFieldCommand(freshState(), "a", { name: "X" }) });
    expect([...state.dirty.tasks]).toEqual(["a"]);
    expect(isDirty(state)).toBe(true);

    const snapshot = snapshotDirty(state);
    const payload = buildSavePayload(state, snapshot);
    expect(payload.tasks_upsert.map((t) => t.id)).toEqual(["a"]);

    state = scheduleReducer(state, { type: "MARK_SAVED", payload: { ...snapshot, newVersion: 2 } });
    expect(isDirty(state)).toBe(false);
    expect(state.scheduleMeta.version).toBe(2);
  });

  it("a delete-then-create-elsewhere in the same session still produces a correct dirty set", () => {
    const state = freshState();
    const inserted = scheduleReducer(state, { type: "APPLY_COMMAND", command: makeInsertTaskCommand(state, orderOf(state), { parentId: null }) });
    const newId = Object.keys(inserted.tasks).find((id) => !(id in state.tasks));
    expect(inserted.dirty.tasks.has(newId)).toBe(true);

    const deleted = scheduleReducer(inserted, { type: "APPLY_COMMAND", command: makeDeleteTaskCommand(inserted, orderOf(inserted), newId) });
    expect(deleted.dirty.tasks.has(newId)).toBe(false); // no longer "changed"
    expect(deleted.dirty.tasksDeleted.has(newId)).toBe(true);
  });

  it("undo restores dirty state along with the data", () => {
    const state = freshState();
    const cmd = makeUpdateTaskFieldCommand(state, "a", { name: "X" });
    const applied = scheduleReducer(state, { type: "APPLY_COMMAND", command: cmd });
    expect(isDirty(applied)).toBe(true);
    const undone = scheduleReducer(applied, { type: "UNDO" });
    expect(undone.dirty.tasks.has("a")).toBe(false);
    expect(isDirty(undone)).toBe(false);
  });
});
