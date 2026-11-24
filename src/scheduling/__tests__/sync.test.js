import { describe, it, expect } from "vitest";
import { MILESTONE_CODE_MAP, buildSyncPayload, isProjectScheduleLinked } from "../sync.js";
import { WEEK_PRESETS, toEngineCalendar } from "../ui/calendarCommands.js";
import { toMinutes } from "../time.js";

const calendar = toEngineCalendar({ week: WEEK_PRESETS["5-day"] }, []);

function task(id, overrides = {}) {
  return { id, uid: overrides.uid ?? id, parent_id: null, sort_index: 0, name: id, ...overrides };
}
function computedAt(startIso, finishIso) {
  return { earlyStart: toMinutes(startIso), earlyFinish: toMinutes(finishIso) };
}
function stateOf(tasks, { options = {}, baselines = {} } = {}) {
  return { scheduleMeta: { options }, tasks: Object.fromEntries(tasks.map((t) => [t.id, t])), baselines };
}

describe("MILESTONE_CODE_MAP", () => {
  it("maps not started (no actual start, 0%) to P", () => {
    expect(MILESTONE_CODE_MAP({ percent_complete: 0 })).toBe("P");
    expect(MILESTONE_CODE_MAP({})).toBe("P");
  });
  it("maps started, not finished to IP", () => {
    expect(MILESTONE_CODE_MAP({ actual_start: "2026-03-01T08:00:00", percent_complete: 0 })).toBe("IP");
    expect(MILESTONE_CODE_MAP({ percent_complete: 40 })).toBe("IP");
  });
  it("maps complete to C", () => {
    expect(MILESTONE_CODE_MAP({ actual_finish: "2026-03-01T17:00:00", percent_complete: 40 })).toBe("C");
    expect(MILESTONE_CODE_MAP({ percent_complete: 100 })).toBe("C");
  });
});

describe("buildSyncPayload — start_date / pc_date", () => {
  it("start_date is the earliest start across all tasks, using actual_start where one exists", () => {
    const tasks = [
      task("a", { actual_start: "2026-03-10T08:00:00" }),
      task("b"),
    ];
    const computed = { a: computedAt("2026-03-12T08:00:00", "2026-03-13T17:00:00"), b: computedAt("2026-03-05T08:00:00", "2026-03-06T17:00:00") };
    const state = stateOf(tasks);
    // a's actual_start (03-10) beats its own early_start (03-12); b's early_start (03-05) is still earliest overall
    expect(buildSyncPayload(state, computed, calendar).start_date).toBe("2026-03-05");
  });

  it("pc_date prefers options.pc_task_uid's forecast finish", () => {
    const tasks = [task("pc", { uid: 99 }), task("other", { uid: 1, is_key_milestone: true })];
    const computed = { pc: computedAt("2026-01-01T08:00:00", "2026-06-30T17:00:00"), other: computedAt("2026-01-01T08:00:00", "2026-02-01T17:00:00") };
    const state = stateOf(tasks, { options: { pc_task_uid: 99 } });
    expect(buildSyncPayload(state, computed, calendar).pc_date).toBe("2026-06-30");
  });

  it("pc_date falls back to the latest-finishing key milestone when pc_task_uid is unset", () => {
    const tasks = [
      task("m1", { is_key_milestone: true }),
      task("m2", { is_key_milestone: true }),
      task("plain"),
    ];
    const computed = {
      m1: computedAt("2026-01-01T08:00:00", "2026-04-01T17:00:00"),
      m2: computedAt("2026-01-01T08:00:00", "2026-05-01T17:00:00"),
      plain: computedAt("2026-01-01T08:00:00", "2026-07-01T17:00:00"),
    };
    const state = stateOf(tasks);
    expect(buildSyncPayload(state, computed, calendar).pc_date).toBe("2026-05-01");
  });

  it("pc_date falls back to the schedule's own overall finish when there are no key milestones either", () => {
    const tasks = [task("a"), task("b")];
    const computed = { a: computedAt("2026-01-01T08:00:00", "2026-02-01T17:00:00"), b: computedAt("2026-01-01T08:00:00", "2026-03-01T17:00:00") };
    const state = stateOf(tasks);
    expect(buildSyncPayload(state, computed, calendar).pc_date).toBe("2026-03-01");
  });
});

describe("buildSyncPayload — milestones", () => {
  it("includes only non-summary tasks with is_key_milestone, sorted by forecast finish, with stable sequential sort", () => {
    const tasks = [
      task("summary", { is_key_milestone: true }),
      task("child", { parent_id: "summary", is_key_milestone: true, percent_complete: 100 }),
      task("later", { is_key_milestone: true }),
      task("earlier", { is_key_milestone: true, actual_start: "2026-01-01T08:00:00" }),
      task("not-a-milestone"),
    ];
    const computed = {
      summary: computedAt("2026-01-01T08:00:00", "2026-12-01T17:00:00"),
      child: computedAt("2026-01-01T08:00:00", "2026-01-10T17:00:00"),
      later: computedAt("2026-06-01T08:00:00", "2026-06-02T17:00:00"),
      earlier: computedAt("2026-02-01T08:00:00", "2026-02-02T17:00:00"),
      "not-a-milestone": computedAt("2026-01-01T08:00:00", "2026-01-02T17:00:00"),
    };
    const state = stateOf(tasks);
    const { milestones } = buildSyncPayload(state, computed, calendar);
    // "summary" has a child -> excluded even though is_key_milestone is set
    expect(milestones.map((m) => m.schedule_task_id)).toEqual(["child", "earlier", "later"]);
    expect(milestones.map((m) => m.sort)).toEqual([0, 1, 2]);
    expect(milestones.find((m) => m.schedule_task_id === "child").code).toBe("C");
    expect(milestones.find((m) => m.schedule_task_id === "earlier").code).toBe("IP");
    expect(milestones.find((m) => m.schedule_task_id === "later").code).toBe("P");
  });

  it("returns an empty milestones array when the schedule has zero key milestones", () => {
    const tasks = [task("a"), task("b")];
    const computed = { a: computedAt("2026-01-01T08:00:00", "2026-01-02T17:00:00"), b: computedAt("2026-01-01T08:00:00", "2026-01-03T17:00:00") };
    expect(buildSyncPayload(stateOf(tasks), computed, calendar).milestones).toEqual([]);
  });
});

describe("buildSyncPayload — next_milestone / next_date", () => {
  it("picks the first not-complete milestone by forecast date, formatted as zero-padded 'D Mon'", () => {
    const tasks = [
      task("done", { is_key_milestone: true, percent_complete: 100 }),
      task("next", { is_key_milestone: true }),
    ];
    const computed = {
      done: computedAt("2026-01-01T08:00:00", "2026-01-05T17:00:00"),
      next: computedAt("2026-01-01T08:00:00", "2026-03-05T17:00:00"),
    };
    const payload = buildSyncPayload(stateOf(tasks), computed, calendar);
    expect(payload.next_milestone).toBe("next");
    expect(payload.next_date).toBe("05 Mar");
  });

  it("formats a single-digit day with a leading zero", () => {
    const tasks = [task("m", { is_key_milestone: true })];
    const computed = { m: computedAt("2026-01-01T08:00:00", "2026-04-02T17:00:00") };
    expect(buildSyncPayload(stateOf(tasks), computed, calendar).next_date).toBe("02 Apr");
  });

  it("formats correctly across a year boundary", () => {
    const tasks = [task("m", { is_key_milestone: true })];
    const computed = { m: computedAt("2026-12-01T08:00:00", "2027-01-08T17:00:00") };
    expect(buildSyncPayload(stateOf(tasks), computed, calendar).next_date).toBe("08 Jan");
  });

  it("is empty when no incomplete milestone remains", () => {
    const tasks = [task("done", { is_key_milestone: true, percent_complete: 100 })];
    const computed = { done: computedAt("2026-01-01T08:00:00", "2026-01-05T17:00:00") };
    const payload = buildSyncPayload(stateOf(tasks), computed, calendar);
    expect(payload.next_milestone).toBe("");
    expect(payload.next_date).toBe("");
  });

  it("is empty for an empty schedule", () => {
    const payload = buildSyncPayload(stateOf([]), {}, calendar);
    expect(payload.next_milestone).toBe("");
    expect(payload.next_date).toBe("");
    expect(payload.start_date).toBe("");
    expect(payload.pc_date).toBe("");
    expect(payload.milestones).toEqual([]);
    expect(payload.phases).toEqual([]);
    expect(payload.pc_variance_days).toBeNull();
  });
});

describe("buildSyncPayload — phases", () => {
  it("includes is_phase tasks in display order with a stable id across two calls", () => {
    const tasks = [
      task("design", { is_phase: true, sort_index: 0 }),
      task("construction", { is_phase: true, sort_index: 1 }),
      task("not-a-phase", { sort_index: 2 }),
    ];
    const computed = {
      design: computedAt("2026-01-01T08:00:00", "2026-02-01T17:00:00"),
      construction: computedAt("2026-02-01T08:00:00", "2026-06-01T17:00:00"),
      "not-a-phase": computedAt("2026-01-01T08:00:00", "2026-01-02T17:00:00"),
    };
    const state = stateOf(tasks);
    const first = buildSyncPayload(state, computed, calendar).phases;
    const second = buildSyncPayload(state, computed, calendar).phases;
    expect(first).toEqual([
      { id: "design", name: "design", start: "2026-01-01", end: "2026-02-01" },
      { id: "construction", name: "construction", start: "2026-02-01", end: "2026-06-01" },
    ]);
    expect(second).toEqual(first); // stable across two syncs
  });
});

describe("buildSyncPayload — pc_variance_days", () => {
  it("is null when pc_task_uid isn't set", () => {
    const tasks = [task("a")];
    const computed = { a: computedAt("2026-01-01T08:00:00", "2026-02-01T17:00:00") };
    expect(buildSyncPayload(stateOf(tasks), computed, calendar).pc_variance_days).toBeNull();
  });

  it("is null when pc_task_uid is set but no baseline 0 entry exists for it", () => {
    const tasks = [task("pc", { uid: 7 })];
    const computed = { pc: computedAt("2026-01-01T08:00:00", "2026-02-01T17:00:00") };
    const state = stateOf(tasks, { options: { pc_task_uid: 7 }, baselines: {} });
    expect(buildSyncPayload(state, computed, calendar).pc_variance_days).toBeNull();
  });

  it("is the signed working-day variance against the pc task's baseline-0 entry", () => {
    const tasks = [task("pc", { uid: 7 })];
    // Monday 2026-01-05 -> Monday 2026-01-12 is 5 working days later (see variance.test.js)
    const computed = { pc: computedAt("2026-01-01T08:00:00", "2026-01-12T00:00:00") };
    const state = stateOf(tasks, {
      options: { pc_task_uid: 7 },
      baselines: { b0: { id: "b0", number: 0, data: { 7: { finish: "2026-01-05T00:00:00" } } } },
    });
    expect(buildSyncPayload(state, computed, calendar).pc_variance_days).toBe(5);
  });
});

describe("isProjectScheduleLinked", () => {
  it("is true when the project has a scheduleSync row", () => {
    expect(isProjectScheduleLinked({ scheduleSync: { scheduleId: "s1" } })).toBe(true);
  });
  it("is false when it doesn't", () => {
    expect(isProjectScheduleLinked({ scheduleSync: null })).toBe(false);
    expect(isProjectScheduleLinked({})).toBe(false);
  });
});
