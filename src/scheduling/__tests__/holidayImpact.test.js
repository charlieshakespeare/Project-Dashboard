import { describe, it, expect } from "vitest";
import { computeSchedule } from "../engine.js";
import { mapRowsToEngineInput } from "../mapping.js";
import { fromMinutes } from "../time.js";
import { WEEK_PRESETS } from "../ui/calendarCommands.js";
import { holidaysToExceptionRows } from "../holidays/index.js";

/**
 * Exercises the EXISTING engine (computeSchedule/calendar.js — untouched by PB-4)
 * with a calendar that gains a public-holiday exception, confirming dates shift by
 * exactly the expected amount. Per the PB-4 plan's testing section.
 */
function task(id, overrides = {}) {
  return {
    id, parent_id: null, sort_index: 0, name: id, mode: "auto", duration_min: 450, duration_format: null,
    is_milestone: false, constraint_type: null, constraint_date: null, deadline: null, calendar_id: null,
    percent_complete: 0, actual_start: null, actual_finish: null, remaining_min: null,
    manual_start: null, manual_finish: null, ...overrides,
  };
}

function buildEngineInput(exceptionRows) {
  const calendarId = "cal-1";
  return mapRowsToEngineInput({
    schedule: { start_date: "2026-01-05T08:00:00", status_date: null, calendar_id: calendarId, options: {} }, // 2026-01-05 is a Monday
    calendars: [{ id: calendarId, week: WEEK_PRESETS["5-day"] }],
    exceptions: exceptionRows.map((r) => ({ ...r, calendar_id: calendarId })),
    tasks: [
      task("a", { duration_min: 450 }), // 1 day (7.5h) — Monday 08:30-17:00 on the 5-day preset
      task("b", { duration_min: 450 }),
    ],
    links: [{ pred_id: "a", succ_id: "b", type: "FS", lag_min: 0, lag_format: "working" }],
  });
}

describe("adding a public holiday shifts the computed dates by exactly the lost working day", () => {
  it("B starts Tuesday with no holiday, and Wednesday once Tuesday becomes a non-working holiday", () => {
    const before = computeSchedule(buildEngineInput([])).tasks;
    expect(fromMinutes(before.b.earlyStart).slice(0, 10)).toBe("2026-01-06"); // Tuesday

    const holidayRows = holidaysToExceptionRows([{ date: "2026-01-06", name: "Test Holiday" }]);
    const after = computeSchedule(buildEngineInput(holidayRows)).tasks;
    expect(fromMinutes(after.b.earlyStart).slice(0, 10)).toBe("2026-01-07"); // Wednesday — Tuesday skipped

    // A itself is unaffected — only B, whose start depends on the now-missing working day
    expect(after.a.earlyStart).toBe(before.a.earlyStart);
  });
});
