import { describe, it, expect } from "vitest";
import {
  deriveProgressPatch, validateProgressPatch, actualAfterStatusDateWarnings,
  tasksToUpdateAsScheduled, filterTasks,
} from "../progress.js";
import { WEEK_PRESETS } from "../calendarCommands.js";
import { toMinutes } from "../../time.js";

function task(id, overrides = {}) {
  return {
    id, parent_id: null, sort_index: 0, name: id, mode: "auto", duration_min: 480, duration_format: null,
    is_milestone: false, is_key_milestone: false, is_critical: false, constraint_type: null, constraint_date: null,
    deadline: null, calendar_id: null, percent_complete: 0, actual_start: null, actual_finish: null, remaining_min: null,
    manual_start: null, manual_finish: null, early_start: "2026-01-05T08:30:00", early_finish: "2026-01-06T17:00:00",
    ...overrides,
  };
}

describe("deriveProgressPatch", () => {
  it("entering remaining duration recomputes percent complete (inverse of engine.js's own formula)", () => {
    const t = task("a", { duration_min: 480, percent_complete: 0 });
    const patch = deriveProgressPatch(t, { remaining_min: 120 }); // 1 - 120/480 = 75%
    expect(patch.percent_complete).toBe(75);
    expect(patch.remaining_min).toBe(120); // stays exactly as given — engine prefers it over the percent
  });

  it("a direct percent edit clears remaining_min so the engine re-derives it", () => {
    const t = task("a", { remaining_min: 200 });
    const patch = deriveProgressPatch(t, { percent_complete: 40 });
    expect(patch.remaining_min).toBeNull();
  });

  it("entering actual finish sets 100%", () => {
    const t = task("a");
    const patch = deriveProgressPatch(t, { actual_finish: "2026-01-06T17:00:00" });
    expect(patch.percent_complete).toBe(100);
  });

  it("reaching 100% sets actual finish to the scheduled finish, if not already set", () => {
    const t = task("a", { early_finish: "2026-01-06T17:00:00" });
    const patch = deriveProgressPatch(t, { percent_complete: 100 });
    expect(patch.actual_finish).toBe("2026-01-06T17:00:00");
  });

  it("does not override an actual finish the same edit is explicitly setting", () => {
    const t = task("a", { early_finish: "2026-01-06T17:00:00" });
    const patch = deriveProgressPatch(t, { percent_complete: 100, actual_finish: "2026-01-07T17:00:00" });
    expect(patch.actual_finish).toBe("2026-01-07T17:00:00");
  });

  it("entering percent > 0 on a not-started task sets actual start to the scheduled start", () => {
    const t = task("a", { early_start: "2026-01-05T08:30:00", actual_start: null });
    const patch = deriveProgressPatch(t, { percent_complete: 30 });
    expect(patch.actual_start).toBe("2026-01-05T08:30:00");
  });

  it("does not touch actual start if it's already set", () => {
    const t = task("a", { actual_start: "2026-01-04T08:30:00" });
    const patch = deriveProgressPatch(t, { percent_complete: 30 });
    expect(patch.actual_start).toBeUndefined();
  });

  it("a scheduled-dates override (e.g. from a fresher computedById entry) is used instead of the row's own early_start/finish", () => {
    const t = task("a");
    const patch = deriveProgressPatch(t, { percent_complete: 100 }, { earlyStartIso: "2026-02-01T08:30:00", earlyFinishIso: "2026-02-02T17:00:00" });
    expect(patch.actual_finish).toBe("2026-02-02T17:00:00");
  });

  it("clearing actual start clears all progress back to not-started", () => {
    const t = task("a", { actual_start: "2026-01-05T08:30:00", actual_finish: "2026-01-06T17:00:00", percent_complete: 100, remaining_min: 0 });
    const patch = deriveProgressPatch(t, { actual_start: null });
    expect(patch).toEqual({ actual_start: null, actual_finish: null, percent_complete: 0, remaining_min: null });
  });
});

describe("validateProgressPatch", () => {
  it("blocks an actual finish before actual start", () => {
    const t = task("a", { actual_start: "2026-01-06T08:30:00" });
    expect(validateProgressPatch(t, { actual_finish: "2026-01-05T17:00:00" })?.error).toMatch(/can't be before/);
  });
  it("allows a valid actual finish on/after actual start", () => {
    const t = task("a", { actual_start: "2026-01-05T08:30:00" });
    expect(validateProgressPatch(t, { actual_finish: "2026-01-06T17:00:00" })).toBeNull();
  });
  it("is unaffected when only one of the two is set", () => {
    const t = task("a");
    expect(validateProgressPatch(t, { actual_start: "2026-01-05T08:30:00" })).toBeNull();
  });
});

describe("actualAfterStatusDateWarnings", () => {
  it("warns when an actual date is after the status date", () => {
    const tasksById = { a: task("a", { actual_start: "2026-01-10T08:30:00" }) };
    const warnings = actualAfterStatusDateWarnings(tasksById, "2026-01-05T00:00:00");
    expect(warnings).toEqual([{ type: "actual-after-status-date", taskId: "a" }]);
  });
  it("returns nothing with no status date set", () => {
    const tasksById = { a: task("a", { actual_start: "2026-01-10T08:30:00" }) };
    expect(actualAfterStatusDateWarnings(tasksById, null)).toEqual([]);
  });
  it("returns nothing when actuals are on/before the status date", () => {
    const tasksById = { a: task("a", { actual_start: "2026-01-04T08:30:00" }) };
    expect(actualAfterStatusDateWarnings(tasksById, "2026-01-05T00:00:00")).toEqual([]);
  });
});

describe("tasksToUpdateAsScheduled", () => {
  const isSummary = (id) => id === "summary";
  const calendarForTask = () => ({ week: WEEK_PRESETS["5-day"], exceptions: [] });

  it("marks a task finished by the status date as 100% complete with actuals set", () => {
    const earlyStart = toMinutes("2026-01-05T08:30:00");
    const earlyFinish = toMinutes("2026-01-05T17:00:00");
    const tasksById = { a: task("a", { early_start: "2026-01-05T08:30:00", early_finish: "2026-01-05T17:00:00" }) };
    const computedById = { a: { earlyStart, earlyFinish } };
    const statusDateIso = "2026-01-10T00:00:00"; // well after the task's finish
    const result = tasksToUpdateAsScheduled(tasksById, computedById, statusDateIso, ["a"], { isSummary, calendarForTask });
    expect(result).toHaveLength(1);
    expect(result[0].patch.percent_complete).toBe(100);
    expect(result[0].patch.actual_finish).toBe("2026-01-05T17:00:00");
  });

  it("leaves a not-yet-started task untouched", () => {
    const tasksById = { a: task("a") };
    const computedById = { a: { earlyStart: toMinutes("2026-02-01T08:30:00"), earlyFinish: toMinutes("2026-02-02T17:00:00") } };
    const statusDateIso = "2026-01-05T00:00:00"; // well before the task's start
    const result = tasksToUpdateAsScheduled(tasksById, computedById, statusDateIso, ["a"], { isSummary, calendarForTask });
    expect(result).toEqual([]);
  });

  it("sets actual start and an elapsed-working-time percent estimate for a task in progress at the status date", () => {
    // Mon 08:30 -> Tue 17:00 on the 5-day calendar (08:30-12:30 & 13:30-17:00 = 450 working min/day) is a 900-min (2-day) span.
    const earlyStart = toMinutes("2026-01-05T08:30:00");
    const earlyFinish = toMinutes("2026-01-06T17:00:00");
    const tasksById = { a: task("a", { duration_min: 900, early_start: "2026-01-05T08:30:00", early_finish: "2026-01-06T17:00:00" }) };
    const computedById = { a: { earlyStart, earlyFinish } };
    const statusDateIso = "2026-01-06T08:30:00"; // exactly 1 of the 2 working days elapsed
    const result = tasksToUpdateAsScheduled(tasksById, computedById, statusDateIso, ["a"], { isSummary, calendarForTask });
    expect(result).toHaveLength(1);
    expect(result[0].patch.actual_start).toBe("2026-01-05T08:30:00");
    expect(result[0].patch.percent_complete).toBe(50);
    expect(result[0].patch.actual_finish).toBeUndefined(); // not finished yet
  });

  it("skips summary tasks", () => {
    const tasksById = { summary: task("summary") };
    const computedById = { summary: { earlyStart: toMinutes("2026-01-05T08:30:00"), earlyFinish: toMinutes("2026-01-05T17:00:00") } };
    const result = tasksToUpdateAsScheduled(tasksById, computedById, "2026-01-10T00:00:00", ["summary"], { isSummary, calendarForTask });
    expect(result).toEqual([]);
  });

  it("returns nothing with no status date", () => {
    const tasksById = { a: task("a") };
    const result = tasksToUpdateAsScheduled(tasksById, {}, null, ["a"], { isSummary, calendarForTask });
    expect(result).toEqual([]);
  });
});

describe("filterTasks", () => {
  const tasksById = {
    root: task("root", { parent_id: null }),
    child: task("child", { parent_id: "root", is_critical: true, percent_complete: 50 }),
    milestone: task("milestone", { parent_id: "root", is_milestone: true, duration_min: 0 }),
  };

  it("'all' returns every task", () => {
    expect(filterTasks("all", tasksById, {})).toEqual(new Set(["root", "child", "milestone"]));
  });

  it("'critical' matches the critical task and includes its ancestor for context", () => {
    const visible = filterTasks("critical", tasksById, {});
    expect(visible).toEqual(new Set(["child", "root"]));
  });

  it("'milestones' matches only milestone tasks, plus ancestors", () => {
    expect(filterTasks("milestones", tasksById, {})).toEqual(new Set(["milestone", "root"]));
  });

  it("'slipping' reads from ctx.varianceByTaskId", () => {
    const visible = filterTasks("slipping", tasksById, {}, { varianceByTaskId: { child: { finishVar: 2 } } });
    expect(visible).toEqual(new Set(["child", "root"]));
  });

  it("'warnings' reads from ctx.warningTaskIds", () => {
    const visible = filterTasks("warnings", tasksById, {}, { warningTaskIds: new Set(["milestone"]) });
    expect(visible).toEqual(new Set(["milestone", "root"]));
  });
});
