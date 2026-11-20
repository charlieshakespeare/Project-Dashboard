import { describe, it, expect } from "vitest";
import { toMinutes, fromMinutes } from "../time.js";
import { defaultCalendar, isWorking, nextWorkingStart, prevWorkingEnd, addWorking, workingBetween } from "../calendar.js";

const cal = defaultCalendar();
const t = (s) => toMinutes(s);
const f = (m) => fromMinutes(m);

describe("isWorking", () => {
  it("is true during a weekday morning slot", () => {
    expect(isWorking(cal, t("2026-03-02T09:00:00"))).toBe(true); // Monday
  });
  it("is false during the lunch break", () => {
    expect(isWorking(cal, t("2026-03-02T12:30:00"))).toBe(false);
  });
  it("is false on the weekend", () => {
    expect(isWorking(cal, t("2026-03-07T09:00:00"))).toBe(false); // Saturday
    expect(isWorking(cal, t("2026-03-08T09:00:00"))).toBe(false); // Sunday
  });
  it("treats 17:00 itself as the end boundary, not working", () => {
    expect(isWorking(cal, t("2026-03-02T17:00:00"))).toBe(false);
  });
});

describe("nextWorkingStart (weekend/lunch skip)", () => {
  it("leaves an already-working instant unchanged", () => {
    expect(f(nextWorkingStart(cal, t("2026-03-02T09:00:00")))).toBe("2026-03-02T09:00:00");
  });
  it("snaps across the lunch break to 13:00", () => {
    expect(f(nextWorkingStart(cal, t("2026-03-02T12:15:00")))).toBe("2026-03-02T13:00:00");
  });
  it("snaps a Friday-evening instant across the weekend to Monday 08:00", () => {
    expect(f(nextWorkingStart(cal, t("2026-03-06T18:00:00")))).toBe("2026-03-09T08:00:00");
  });
});

describe("prevWorkingEnd", () => {
  it("snaps a late-Friday instant back to Friday 17:00 (never Monday 08:00)", () => {
    expect(f(prevWorkingEnd(cal, t("2026-03-06T23:00:00")))).toBe("2026-03-06T17:00:00");
  });
  it("snaps a Sunday instant back across the weekend to Friday 17:00", () => {
    expect(f(prevWorkingEnd(cal, t("2026-03-08T10:00:00")))).toBe("2026-03-06T17:00:00");
  });
});

describe("workingBetween", () => {
  it("counts a single full working day as 8 hours (480 minutes)", () => {
    expect(workingBetween(cal, t("2026-03-02T08:00:00"), t("2026-03-02T17:00:00"))).toBe(480);
  });
  it("excludes the weekend entirely", () => {
    // Friday 08:00 -> Monday 08:00 should only count Friday's 480 working minutes.
    expect(workingBetween(cal, t("2026-03-06T08:00:00"), t("2026-03-09T08:00:00"))).toBe(480);
  });
  it("is 0 for a zero-length (milestone) range", () => {
    expect(workingBetween(cal, t("2026-03-02T09:00:00"), t("2026-03-02T09:00:00"))).toBe(0);
  });
});

describe("addWorking", () => {
  it("adds across a weekend correctly (forward)", () => {
    // Friday 08:00 + 480 min (1 day) of working time -> Monday 17:00
    // (Friday itself supplies all 480 minutes, landing exactly at its own close;
    // the *next* unit of work would roll to Monday, but 480 exactly closes Friday.)
    expect(f(addWorking(cal, t("2026-03-06T08:00:00"), 480))).toBe("2026-03-06T17:00:00");
  });
  it("rolls into the following Monday once Friday's capacity is exceeded", () => {
    expect(f(addWorking(cal, t("2026-03-06T08:00:00"), 481))).toBe("2026-03-09T08:01:00");
  });
  it("is the exact inverse going backward", () => {
    const start = t("2026-03-06T08:00:00");
    const end = addWorking(cal, start, 600);
    expect(addWorking(cal, end, -600)).toBe(start);
  });
  it("supports negative duration across the weekend", () => {
    expect(f(addWorking(cal, t("2026-03-09T10:00:00"), -600))).toBe("2026-03-06T08:00:00");
  });
});

describe("exceptions", () => {
  it("a full-day holiday exception blocks an otherwise-working weekday", () => {
    const calWithHoliday = {
      ...cal,
      exceptions: [{ startMin: t("2026-03-02T00:00:00"), endMin: t("2026-03-02T23:59:00"), working: false }],
    };
    expect(isWorking(calWithHoliday, t("2026-03-02T09:00:00"))).toBe(false);
    // The next working start should skip straight to Tuesday.
    expect(f(nextWorkingStart(calWithHoliday, t("2026-03-02T09:00:00")))).toBe("2026-03-03T08:00:00");
  });

  it("a multi-day exception blocks every day in its range", () => {
    const shutdown = {
      ...cal,
      exceptions: [{ startMin: t("2026-12-24T00:00:00"), endMin: t("2026-12-28T23:59:00"), working: false }],
    };
    expect(isWorking(shutdown, t("2026-12-25T09:00:00"))).toBe(false);
    expect(isWorking(shutdown, t("2026-12-28T09:00:00"))).toBe(false);
    expect(isWorking(shutdown, t("2026-12-29T09:00:00"))).toBe(true);
  });

  it("a working exception makes an otherwise-nonworking Saturday a work day", () => {
    const rdoMakeup = {
      ...cal,
      exceptions: [{
        startMin: t("2026-03-07T00:00:00"), endMin: t("2026-03-07T23:59:00"),
        working: true, intervals: [{ from: 8 * 60, to: 12 * 60 }],
      }],
    };
    expect(isWorking(rdoMakeup, t("2026-03-07T09:00:00"))).toBe(true); // Saturday, normally non-working
    expect(isWorking(rdoMakeup, t("2026-03-07T13:00:00"))).toBe(false); // outside the 8-12 override
  });
});

describe("multi-year span", () => {
  it("correctly counts working time across several years without drifting", () => {
    const start = t("2024-01-01T08:00:00");
    const end = t("2027-01-01T08:00:00");
    const minutes = workingBetween(cal, start, end);
    // Sanity bounds: ~3 years * ~260 working days/year * 480 min/day, generously bounded.
    expect(minutes).toBeGreaterThan(3 * 200 * 480);
    expect(minutes).toBeLessThan(3 * 280 * 480);
  });
});
