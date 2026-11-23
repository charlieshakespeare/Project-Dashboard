import { describe, it, expect } from "vitest";
import qld from "../qld.json";
import { publicHolidaysForYears, showDaysForLocality, showDayLocalities, holidaysToExceptionRows, holidaysSource } from "../index.js";

describe("qld.json integrity", () => {
  it("has a source URL and retrieval date", () => {
    expect(qld.source).toMatch(/^https:\/\//);
    expect(qld.retrievedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("every date is a valid, parseable YYYY-MM-DD", () => {
    for (const [year, rows] of Object.entries(qld.publicHolidays)) {
      for (const h of rows) {
        expect(h.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(h.date.slice(0, 4)).toBe(year);
        expect(Number.isNaN(new Date(h.date).getTime())).toBe(false);
        expect(h.name).toBeTruthy();
      }
    }
  });

  it("has no duplicate dates within a year", () => {
    for (const rows of Object.values(qld.publicHolidays)) {
      const dates = rows.map((h) => h.date);
      expect(new Set(dates).size).toBe(dates.length);
    }
  });

  it("show-day localities are present (even if empty, per the user's explicit no-dates-yet answer)", () => {
    expect(showDayLocalities()).toEqual(expect.arrayContaining(["ekka", "dalby_chinchilla"]));
  });
});

describe("publicHolidaysForYears", () => {
  it("returns the bundled years and skips years not in the bundle", () => {
    const rows = publicHolidaysForYears([2026, 2030, 2099]);
    expect(rows.some((h) => h.date === "2026-01-01")).toBe(true);
    expect(rows.every((h) => h.date.startsWith("2026"))).toBe(true); // 2030 is bundled empty, 2099 isn't bundled at all
  });
});

describe("showDaysForLocality", () => {
  it("returns an empty list until dates are added", () => {
    expect(showDaysForLocality("ekka", [2026, 2027])).toEqual([]);
  });
});

describe("holidaysSource", () => {
  it("exposes source/retrievedAt/note", () => {
    const s = holidaysSource();
    expect(s.source).toBe(qld.source);
    expect(s.retrievedAt).toBe(qld.retrievedAt);
  });
});

describe("holidaysToExceptionRows", () => {
  it("maps to the schedule_calendar_exceptions row shape", () => {
    const rows = holidaysToExceptionRows([{ date: "2026-12-25", name: "Christmas Day" }]);
    expect(rows).toEqual([{ start_date: "2026-12-25", end_date: "2026-12-25", name: "Christmas Day", working: false, intervals: null }]);
  });

  it("excludes partial-day entries by default", () => {
    const rows = holidaysToExceptionRows([
      { date: "2026-12-24", name: "Christmas Eve", partialDay: true },
      { date: "2026-12-25", name: "Christmas Day" },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("Christmas Day");
  });

  it("includes partial-day entries when explicitly requested", () => {
    const rows = holidaysToExceptionRows([{ date: "2026-12-24", name: "Christmas Eve", partialDay: true }], { includePartialDay: true });
    expect(rows).toHaveLength(1);
  });
});
