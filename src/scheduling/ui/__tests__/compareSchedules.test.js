import { describe, it, expect } from "vitest";
import { compareVersions, detailsToCsv } from "../compareSchedules.js";
import { WEEK_PRESETS, toEngineCalendar } from "../calendarCommands.js";
import { toMinutes } from "../../time.js";

const calendar = toEngineCalendar({ week: WEEK_PRESETS["5-day"] }, []);

function row(id, uid, overrides = {}) {
  return {
    id, uid, name: `Task ${uid}`, parent_id: null, duration_min: 480, is_milestone: false, is_key_milestone: false,
    is_critical: false, constraint_type: null, percent_complete: 0, actual_start: null, actual_finish: null,
    early_start: "2026-01-05T08:00:00", early_finish: "2026-01-06T17:00:00", ...overrides,
  };
}
function computed(earlyStartIso, earlyFinishIso, isCritical = false) {
  return { earlyStart: toMinutes(earlyStartIso), earlyFinish: toMinutes(earlyFinishIso), isCritical };
}
function full(tasks, links, computedById) {
  return { kind: "full", tasks: Object.fromEntries(tasks.map((t) => [t.id, t])), links, computedById };
}

describe("compareVersions — full vs full", () => {
  const oldTasks = [
    row("a1", 1, {}), // will slip
    row("a2", 2, {}), // will pull in
    row("a3", 3, {}), // will enter critical
    row("a4", 4, { is_critical: true }), // will leave critical
    row("a5", 5, { is_key_milestone: true, is_milestone: true, duration_min: 0 }), // key milestone, moves
    row("a7", 7, {}), // removed in new
  ];
  const oldComputed = {
    a1: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"),
    a2: computed("2026-01-05T08:00:00", "2026-01-07T17:00:00"),
    a3: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"),
    a4: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00", true),
    a5: computed("2026-01-07T08:00:00", "2026-01-07T08:00:00"),
    a7: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"),
  };
  const oldLinks = [
    { id: "l1", pred_id: "a1", succ_id: "a2", type: "FS", lag_min: 0 }, // stays
    { id: "l2", pred_id: "a2", succ_id: "a3", type: "FS", lag_min: 0 }, // lag changes
    { id: "l3", pred_id: "a3", succ_id: "a4", type: "FS", lag_min: 0 }, // removed in new
  ];

  const newTasks = [
    row("b1", 1, { constraint_type: "MSO" }), // slipped + new hard constraint
    row("b2", 2, {}), // pulled in
    row("b3", 3, {}), // entered critical
    row("b4", 4, {}), // left critical
    row("b5", 5, { is_key_milestone: true, is_milestone: true, duration_min: 0 }), // moved
    row("b6", 6, {}), // added in new
  ];
  const newComputed = {
    b1: computed("2026-01-05T08:00:00", "2026-01-08T17:00:00"), // finish later -> slipped
    b2: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"), // finish earlier -> pulled in
    b3: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00", true), // now critical
    b4: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00", false), // no longer critical
    b5: computed("2026-01-08T08:00:00", "2026-01-08T08:00:00"), // milestone moved
    b6: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"),
  };
  const newLinks = [
    { id: "l1", pred_id: "b1", succ_id: "b2", type: "FS", lag_min: 0 }, // unchanged
    { id: "l2", pred_id: "b2", succ_id: "b3", type: "FS", lag_min: 480 }, // lag changed
    { id: "l4", pred_id: "b4", succ_id: "b5", type: "FS", lag_min: 0 }, // added
    // l3 (a3->a4) removed
  ];

  const result = compareVersions(full(oldTasks, oldLinks, oldComputed), full(newTasks, newLinks, newComputed), { calendar });

  it("counts added/removed tasks by uid", () => {
    expect(result.addedUids).toEqual([6]);
    expect(result.removedUids).toEqual([7]);
  });

  it("counts slipped vs pulled-in tasks", () => {
    expect(result.metrics.tasksSlipped).toBe(2); // uid 1 (task) and uid 5 (key milestone — slipping is slipping either way)
    expect(result.metrics.tasksPulledIn).toBe(1); // uid 2
  });

  it("computes PC movement (the project's own finish) in working and calendar days", () => {
    expect(result.metrics.pcMovement.workingDays).toBeGreaterThan(0); // new finish (uid 1, Jan 8) is later than old (uid 2, Jan 7)
    expect(result.metrics.pcMovement.calendarDays).toBeGreaterThan(0);
  });

  it("detects critical path entries and exits", () => {
    expect(result.metrics.criticalPathEntered).toBe(1); // uid 3
    expect(result.metrics.criticalPathLeft).toBe(1); // uid 4
  });

  it("detects logic changes: added, removed, changed", () => {
    expect(result.metrics.logicChanges).toEqual({ added: 1, removed: 1, changed: 1 });
  });

  it("flags a new hard constraint separately", () => {
    expect(result.metrics.newConstraintsAdded).toEqual({ count: 1, uids: [1] });
  });

  it("reports key milestone movements", () => {
    expect(result.metrics.keyMilestoneMovements).toHaveLength(1);
    expect(result.metrics.keyMilestoneMovements[0]).toMatchObject({ uid: 5 });
  });

  it("produces a detail row per changed task", () => {
    const row1 = result.details.find((d) => d.uid === 1);
    expect(row1.changeTypes).toContain("finish");
    expect(row1.changeTypes).toContain("constraint");
  });

  it("exports the detail rows to CSV with a header row", () => {
    const csv = detailsToCsv(result.details);
    expect(csv.split("\n")[0]).toBe("Task,Changes,Old Start,New Start,Old Finish,New Finish,Old Duration,New Duration,Old %,New %");
    expect(csv.split("\n")).toHaveLength(result.details.length + 1);
  });
});

describe("compareVersions — progress claimed", () => {
  it("sums percent gained and counts newly-started/finished tasks", () => {
    const oldTasks = [row("a1", 1, { percent_complete: 0 }), row("a2", 2, { percent_complete: 50, actual_start: "2026-01-05T08:00:00" })];
    const newTasks = [
      row("b1", 1, { percent_complete: 40, actual_start: "2026-01-05T08:00:00" }),
      row("b2", 2, { percent_complete: 100, actual_start: "2026-01-05T08:00:00", actual_finish: "2026-01-06T17:00:00" }),
    ];
    const computedById = { a1: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"), a2: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"), b1: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00"), b2: computed("2026-01-05T08:00:00", "2026-01-06T17:00:00") };
    const result = compareVersions(full(oldTasks, [], computedById), full(newTasks, [], computedById), { calendar });
    expect(result.metrics.progressClaimed).toEqual({ percentSum: 90, newlyStarted: 1, newlyFinished: 1 });
  });
});

describe("compareVersions — against a baseline", () => {
  it("computes start/finish/duration variance but marks the rest unavailable", () => {
    const newTasks = [row("b1", 1, {})];
    const newComputed = { b1: computed("2026-01-07T08:00:00", "2026-01-08T17:00:00") };
    const baseline = { kind: "baseline", data: { 1: { start: "2026-01-05T08:00:00", finish: "2026-01-06T17:00:00", duration_min: 480 } } };
    const result = compareVersions(baseline, full(newTasks, [], newComputed), { calendar });

    expect(result.metrics.tasksSlipped).toBe(1); // dates are comparable either way
    expect(result.metrics.criticalPathEntered).toEqual({ unavailable: true, reason: expect.any(String) });
    expect(result.metrics.logicChanges).toEqual({ unavailable: true, reason: expect.any(String) });
    expect(result.metrics.progressClaimed).toEqual({ unavailable: true, reason: expect.any(String) });
  });
});
