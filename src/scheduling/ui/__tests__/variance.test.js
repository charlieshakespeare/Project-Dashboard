import { describe, it, expect } from "vitest";
import { workingDaysBetween, computeVariance, computeDurationVariance, rollupBaselineForSummary } from "../variance.js";
import { WEEK_PRESETS, toEngineCalendar } from "../calendarCommands.js";
import { toMinutes } from "../../time.js";
import { buildOrder } from "../hierarchy.js";

const calendarRow = { week: WEEK_PRESETS["5-day"] };

function task(id, parent_id, uid) {
  return { id, uid, parent_id };
}

describe("workingDaysBetween", () => {
  it("counts Mon-Fri working days, skipping the weekend", () => {
    const calendar = toEngineCalendar(calendarRow, []);
    // Monday 2026-01-05 -> Monday 2026-01-12: 5 working days (Mon-Fri) + the weekend, then the next Monday
    const a = toMinutes("2026-01-05T00:00:00");
    const b = toMinutes("2026-01-12T00:00:00");
    expect(workingDaysBetween(calendar, a, b)).toBe(5);
  });

  it("excludes a holiday exception from the count", () => {
    const exceptions = [{ calendar_id: "c", start_date: "2026-01-07T00:00:00", end_date: "2026-01-07T23:59:00", working: false, intervals: null }];
    const calendar = toEngineCalendar(calendarRow, exceptions);
    const a = toMinutes("2026-01-05T00:00:00");
    const b = toMinutes("2026-01-12T00:00:00");
    expect(workingDaysBetween(calendar, a, b)).toBe(4); // one of the 5 weekdays is now a holiday
  });

  it("is order-independent", () => {
    const calendar = toEngineCalendar(calendarRow, []);
    const a = toMinutes("2026-01-05T00:00:00");
    const b = toMinutes("2026-01-12T00:00:00");
    expect(workingDaysBetween(calendar, b, a)).toBe(workingDaysBetween(calendar, a, b));
  });
});

describe("computeVariance", () => {
  const calendar = toEngineCalendar(calendarRow, []);

  it("is positive when the current date is later than the baseline (slipped)", () => {
    const baseline = toMinutes("2026-01-05T00:00:00");
    const current = toMinutes("2026-01-12T00:00:00");
    expect(computeVariance(calendar, current, baseline)).toBe(5);
  });

  it("is negative when the current date is earlier than the baseline (ahead)", () => {
    const baseline = toMinutes("2026-01-12T00:00:00");
    const current = toMinutes("2026-01-05T00:00:00");
    expect(computeVariance(calendar, current, baseline)).toBe(-5);
  });

  it("is null if either side is missing", () => {
    expect(computeVariance(calendar, null, 100)).toBeNull();
    expect(computeVariance(calendar, 100, null)).toBeNull();
  });
});

describe("computeDurationVariance", () => {
  const calendar = toEngineCalendar(calendarRow, []); // XBURO 5-day: Monday = 450 working min/day

  it("is positive when the duration grew", () => {
    expect(computeDurationVariance(calendar, 900, 450)).toBe(1); // grew by exactly 1 day's worth
  });
  it("is negative when the duration shrank", () => {
    expect(computeDurationVariance(calendar, 0, 450)).toBe(-1);
  });
  it("is null if either side is missing", () => {
    expect(computeDurationVariance(calendar, null, 450)).toBeNull();
    expect(computeDurationVariance(calendar, 450, null)).toBeNull();
  });
});

describe("rollupBaselineForSummary", () => {
  const tasksById = { root: task("root", null, 1), a: task("a", "root", 2), b: task("b", "root", 3) };
  const orderInfo = buildOrder(tasksById);

  it("returns the summary's own stored entry if it has one", () => {
    const data = { 1: { start: 10, finish: 20, duration_min: 10 } };
    expect(rollupBaselineForSummary(data, orderInfo, tasksById, "root")).toEqual({ start: 10, finish: 20, duration_min: 10 });
  });

  it("rolls up min start / max finish from children when the summary has no stored entry", () => {
    const data = { 2: { start: 5, finish: 15 }, 3: { start: 10, finish: 25 } };
    expect(rollupBaselineForSummary(data, orderInfo, tasksById, "root")).toEqual({ start: 5, finish: 25, duration_min: null });
  });

  it("skips children with no baseline data at all", () => {
    const data = { 2: { start: 5, finish: 15 } }; // nothing for uid 3
    expect(rollupBaselineForSummary(data, orderInfo, tasksById, "root")).toEqual({ start: 5, finish: 15, duration_min: null });
  });

  it("returns null if neither the summary nor any child has baseline data", () => {
    expect(rollupBaselineForSummary({}, orderInfo, tasksById, "root")).toBeNull();
  });
});
