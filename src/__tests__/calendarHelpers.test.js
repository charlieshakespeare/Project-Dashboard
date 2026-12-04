import { describe, it, expect } from "vitest";
import {
  dayKey,
  monthGrid,
  weekGrid,
  formatWeekRange,
  getQuickDatePresets,
  computeCalendarStats,
  matchesQuickStatFilter,
  matchesSearchQuery,
  groupAgendaItems,
} from "../calendarHelpers.js";

describe("monthGrid", () => {
  it("returns 42 days starting on Monday and covering the target month", () => {
    const days = monthGrid(2026, 11); // December 2026 (Dec 1 is Tuesday)
    expect(days).toHaveLength(42);
    expect(days[0].getDay()).toBe(1); // Monday
    expect(dayKey(days[0])).toBe("2026-11-30");
    expect(days.some((d) => dayKey(d) === "2026-12-01")).toBe(true);
    expect(days.some((d) => dayKey(d) === "2026-12-31")).toBe(true);
  });
});

describe("weekGrid", () => {
  it("returns 7 Monday-to-Sunday days for a mid-week date", () => {
    const fri = new Date(2026, 11, 4); // Friday 2026-12-04
    const days = weekGrid(fri);
    expect(days).toHaveLength(7);
    expect(days.map(dayKey)).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
  });

  it("handles Sunday input as the end of its Monday-first week", () => {
    const sun = new Date(2026, 11, 6); // Sunday 2026-12-06
    const days = weekGrid(sun);
    expect(dayKey(days[0])).toBe("2026-11-30");
    expect(dayKey(days[6])).toBe("2026-12-06");
  });
});

describe("formatWeekRange", () => {
  it("formats same-month and cross-month week ranges cleanly", () => {
    const sameMonth = weekGrid(new Date(2026, 11, 9)); // Dec 7..13
    expect(formatWeekRange(sameMonth)).toContain("7 – 13");

    const crossMonth = weekGrid(new Date(2026, 11, 4)); // Nov 30..Dec 6
    expect(crossMonth).toHaveLength(7);
    const label = formatWeekRange(crossMonth);
    expect(label).toContain("30");
    expect(label).toContain("6");
    expect(label).toContain("–");
  });
});

describe("getQuickDatePresets", () => {
  it("computes Today, Tomorrow, +3 days, and Next Mon from mid-week (Friday)", () => {
    const fri = new Date(2026, 11, 4); // Fri 2026-12-04
    const presets = getQuickDatePresets(fri);
    expect(presets).toEqual([
      { key: "today", label: "Today", value: "2026-12-04" },
      { key: "tomorrow", label: "Tomorrow", value: "2026-12-05" },
      { key: "plus3", label: "+3 days", value: "2026-12-07" },
      { key: "next_mon", label: "Next Mon", value: "2026-12-07" },
    ]);
  });

  it("picks strictly next week's Monday when today is Monday", () => {
    const mon = new Date(2026, 11, 7); // Mon 2026-12-07
    const presets = getQuickDatePresets(mon);
    expect(presets.find((p) => p.key === "next_mon").value).toBe("2026-12-14");
  });

  it("picks tomorrow when today is Sunday", () => {
    const sun = new Date(2026, 11, 6); // Sun 2026-12-06
    const presets = getQuickDatePresets(sun);
    expect(presets.find((p) => p.key === "next_mon").value).toBe("2026-12-07");
  });
});

describe("computeCalendarStats & matchesQuickStatFilter", () => {
  const today = new Date(2026, 11, 4); // Fri 2026-12-04
  const items = [
    { uid: "1", closed: false, dueDate: "2026-12-02" }, // overdue
    { uid: "2", closed: false, dueDate: "2026-12-04" }, // today + week
    { uid: "3", closed: false, dueDate: "2026-12-08" }, // week (+4d)
    { uid: "4", closed: false, dueDate: "2026-12-15" }, // later
    { uid: "5", closed: false, dueDate: null },         // unscheduled
    { uid: "6", closed: true, dueDate: "2026-12-01" },  // closed (ignored)
  ];

  it("counts open items into overdue, dueToday, thisWeek, and unscheduled", () => {
    expect(computeCalendarStats(items, today)).toEqual({
      overdue: 1,
      dueToday: 1,
      thisWeek: 2,
      unscheduled: 1,
      totalOpen: 5,
    });
  });

  it("filters items accurately for each KPI stat key", () => {
    expect(items.filter((i) => matchesQuickStatFilter(i, "overdue", today)).map((i) => i.uid)).toEqual(["1"]);
    expect(items.filter((i) => matchesQuickStatFilter(i, "today", today)).map((i) => i.uid)).toEqual(["2"]);
    expect(items.filter((i) => matchesQuickStatFilter(i, "week", today)).map((i) => i.uid)).toEqual(["2", "3"]);
    expect(items.filter((i) => matchesQuickStatFilter(i, "unscheduled", today)).map((i) => i.uid)).toEqual(["5"]);
    expect(items.filter((i) => matchesQuickStatFilter(i, null, today))).toHaveLength(6);
  });
});

describe("groupAgendaItems", () => {
  const today = new Date(2026, 11, 2); // Wed 2026-12-02 (week ends Sun Dec 6)

  it("groups items chronologically and omits empty buckets", () => {
    const items = [
      { uid: "late", dueDate: "2026-12-20", urgency: "low" },
      { uid: "none", dueDate: null, urgency: "high" },
      { uid: "od", dueDate: "2026-12-01", urgency: "medium" },
      { uid: "tod", dueDate: "2026-12-02", urgency: "high" },
      { uid: "tom", dueDate: "2026-12-03", urgency: "medium" },
      { uid: "tw", dueDate: "2026-12-05", urgency: "medium" }, // Saturday
      { uid: "nw", dueDate: "2026-12-09", urgency: "medium" }, // Next Wed
    ];

    const buckets = groupAgendaItems(items, null, today);
    expect(buckets.map((b) => b.key)).toEqual([
      "overdue",
      "today",
      "tomorrow",
      "this_week",
      "next_week",
      "later",
      "unscheduled",
    ]);
    expect(buckets[0].items.map((i) => i.uid)).toEqual(["od"]);
    expect(buckets[3].items.map((i) => i.uid)).toEqual(["tw"]);
    expect(buckets[4].items.map((i) => i.uid)).toEqual(["nw"]);
  });

  it("omits buckets with zero items and applies comparator within buckets", () => {
    const items = [
      { uid: "a", dueDate: "2026-12-02", rank: 1 },
      { uid: "b", dueDate: "2026-12-02", rank: 3 },
    ];
    const buckets = groupAgendaItems(items, (x, y) => y.rank - x.rank, today);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].key).toBe("today");
    expect(buckets[0].items.map((i) => i.uid)).toEqual(["b", "a"]);
  });
});

describe("matchesSearchQuery", () => {
  const sample = {
    kind: "rfi",
    title: "RFI-014: Slab reinforcement",
    projectName: "Water Treatment Plant",
    assigneeName: "Alice Smith",
    statusLabel: "Open",
  };

  it("matches case-insensitively across title, project, assignee, status, and kind", () => {
    expect(matchesSearchQuery(sample, "")).toBe(true);
    expect(matchesSearchQuery(sample, "slab")).toBe(true);
    expect(matchesSearchQuery(sample, "water")).toBe(true);
    expect(matchesSearchQuery(sample, "alice")).toBe(true);
    expect(matchesSearchQuery(sample, "rfi")).toBe(true);
    expect(matchesSearchQuery(sample, "roofing")).toBe(false);
  });
});
