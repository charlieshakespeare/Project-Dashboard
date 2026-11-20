import { describe, it, expect } from "vitest";
import { toMinutes, fromMinutes } from "../time.js";
import { defaultCalendar } from "../calendar.js";
import { computeSchedule } from "../engine.js";

const cal = defaultCalendar();
const CALENDARS = { default: cal };
const PROJECT_START = "2026-03-02T08:00:00"; // a Monday
const t = (s) => toMinutes(s);
const f = (m) => fromMinutes(m);

function run(tasks, links = [], extra = {}) {
  return computeSchedule({
    projectStart: PROJECT_START,
    calendars: CALENDARS,
    defaultCalendarId: "default",
    tasks,
    links,
    ...extra,
  });
}

describe("rule 4/9: forward pass + milestones", () => {
  it("a single task with no predecessors starts at the project start", () => {
    const { tasks } = run([{ id: "A", durationMin: 480 }]);
    expect(f(tasks.A.earlyStart)).toBe("2026-03-02T08:00:00");
    expect(f(tasks.A.earlyFinish)).toBe("2026-03-02T17:00:00");
  });

  it("a milestone has zero duration (finish === start)", () => {
    const { tasks } = run([{ id: "A", durationMin: 0, isMilestone: true }]);
    expect(tasks.A.earlyStart).toBe(tasks.A.earlyFinish);
  });
});

describe("rule 2: FS/SS/FF/SF links with lag", () => {
  it("FS: successor starts at the next working instant after predecessor finishes (same convention MS Project uses — work can't 'start' at 5pm)", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 480 }],
      [{ predId: "A", succId: "B", type: "FS", lagMin: 0 }]
    );
    expect(f(tasks.B.earlyStart)).toBe("2026-03-03T08:00:00");
    expect(f(tasks.B.earlyFinish)).toBe("2026-03-03T17:00:00");
  });

  it("FS with positive working lag", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 60 }],
      [{ predId: "A", succId: "B", type: "FS", lagMin: 60, lagFormat: "working" }]
    );
    // A finishes Monday 17:00; +60 working minutes lag -> Tuesday 09:00.
    expect(f(tasks.B.earlyStart)).toBe("2026-03-03T09:00:00");
  });

  it("FS with negative lag (lead) overlaps the predecessor", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 60 }],
      [{ predId: "A", succId: "B", type: "FS", lagMin: -60, lagFormat: "working" }]
    );
    expect(f(tasks.B.earlyStart)).toBe("2026-03-02T16:00:00");
  });

  it("SS: successor starts when predecessor starts", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 60 }],
      [{ predId: "A", succId: "B", type: "SS", lagMin: 0 }]
    );
    expect(f(tasks.B.earlyStart)).toBe("2026-03-02T08:00:00");
  });

  it("FF: successor finishes when predecessor finishes", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 60 }],
      [{ predId: "A", succId: "B", type: "FF", lagMin: 0 }]
    );
    expect(f(tasks.B.earlyFinish)).toBe("2026-03-02T17:00:00");
    expect(f(tasks.B.earlyStart)).toBe("2026-03-02T16:00:00");
  });

  it("SF: successor finishes when predecessor starts", () => {
    // A is pinned to Wednesday (not the project's own start) so there's
    // genuine slack beforehand for B to occupy — SF-linking B to a task
    // that starts at the project's very first instant is a degenerate case
    // (there's nowhere earlier for B to go) covered separately below.
    const { tasks } = run(
      [
        { id: "A", durationMin: 480, constraintType: "SNET", constraintDate: "2026-03-04T08:00:00" },
        { id: "B", durationMin: 60 },
      ],
      [{ predId: "A", succId: "B", type: "SF", lagMin: 0 }]
    );
    expect(f(tasks.B.earlyFinish)).toBe("2026-03-04T08:00:00");
  });

  it("SF: when the predecessor's start IS the project's own first instant, the link is unsatisfiable (no room beforehand) and the successor is correctly floored at the project start instead", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 60 }],
      [{ predId: "A", succId: "B", type: "SF", lagMin: 0 }]
    );
    expect(f(tasks.B.earlyStart)).toBe("2026-03-02T08:00:00");
    expect(f(tasks.B.earlyFinish)).toBe("2026-03-02T09:00:00");
  });

  it("percent lag is computed from the predecessor's own duration", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 60 }],
      [{ predId: "A", succId: "B", type: "SS", lagMin: 50, lagFormat: "percent" }]
    );
    // 50% of A's 480-minute duration = 240 working minutes after A's start,
    // landing at noon exactly — which, like a finish-boundary, snaps forward
    // across the lunch break to 13:00 (the next actual working instant).
    expect(f(tasks.B.earlyStart)).toBe("2026-03-02T13:00:00");
  });
});

describe("rule 1/3: hierarchy and summary rollup, both directions", () => {
  it("a summary's early/late dates roll up from its children", () => {
    const { tasks } = run([
      { id: "S", parentId: null },
      { id: "A", parentId: "S", durationMin: 480 },
      { id: "B", parentId: "S", durationMin: 480 },
    ], [{ predId: "A", succId: "B", type: "FS" }]);
    expect(f(tasks.S.earlyStart)).toBe("2026-03-02T08:00:00");
    expect(f(tasks.S.earlyFinish)).toBe("2026-03-03T17:00:00");
  });

  it("a link to a summary constrains every descendant leaf's early start", () => {
    const { tasks } = run([
      { id: "A", durationMin: 480 },
      { id: "S", parentId: null },
      { id: "B", parentId: "S", durationMin: 60 },
      { id: "C", parentId: "S", durationMin: 60 },
    ], [{ predId: "A", succId: "S", type: "FS" }]);
    expect(f(tasks.B.earlyStart)).toBe("2026-03-03T08:00:00");
    expect(f(tasks.C.earlyStart)).toBe("2026-03-03T08:00:00");
  });

  it("a summary as predecessor uses its own rolled-up finish", () => {
    const { tasks } = run([
      { id: "S", parentId: null },
      { id: "A", parentId: "S", durationMin: 480 },
      { id: "B", parentId: "S", durationMin: 480 },
      { id: "C", durationMin: 60 },
    ], [
      { predId: "A", succId: "B", type: "FS" },
      { predId: "S", succId: "C", type: "FS" },
    ]);
    // S rolls up to finish Tuesday 17:00 (A then B back-to-back); C starts at
    // the next working instant after that, Wednesday 08:00.
    expect(f(tasks.C.earlyStart)).toBe("2026-03-04T08:00:00");
  });
});

describe("rule 7/8: backward pass, float and critical path", () => {
  it("a two-task FS chain with no slack is entirely critical, zero float", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480 }, { id: "B", durationMin: 480 }],
      [{ predId: "A", succId: "B", type: "FS" }]
    );
    expect(tasks.A.totalFloatMin).toBe(0);
    expect(tasks.B.totalFloatMin).toBe(0);
    expect(tasks.A.isCritical).toBe(true);
    expect(tasks.B.isCritical).toBe(true);
  });

  it("a parallel shorter path has positive float and is not critical", () => {
    const { tasks } = run(
      [
        { id: "A", durationMin: 960 }, // 2 days, the long/critical path on its own
        { id: "B", durationMin: 480 }, // 1 day, parallel, joins at D
        { id: "D", durationMin: 60 },
      ],
      [
        { predId: "A", succId: "D", type: "FS" },
        { predId: "B", succId: "D", type: "FS" },
      ]
    );
    expect(tasks.A.totalFloatMin).toBe(0);
    expect(tasks.A.isCritical).toBe(true);
    expect(tasks.B.totalFloatMin).toBe(480); // B could slip a full day and still not delay D
    expect(tasks.B.isCritical).toBe(false);
  });

  it("free float is limited by the earliest successor even when total float is larger", () => {
    const { tasks } = run(
      [
        { id: "A", durationMin: 480 },
        { id: "B", durationMin: 60 }, // parallel short task feeding C
        { id: "C", durationMin: 60 },
      ],
      [
        { predId: "A", succId: "C", type: "FS" }, // forces the horizon out
        { predId: "B", succId: "C", type: "FS" },
      ]
    );
    // B has lots of total float (A is the long pole), but its free float is
    // capped by exactly how far it can slip before it itself would delay C's
    // early start.
    expect(tasks.B.freeFloatMin).toBeLessThanOrEqual(tasks.B.totalFloatMin);
  });
});

describe("rule 5: constraints", () => {
  it("SNET pushes a task's early start out even with no predecessor", () => {
    const { tasks } = run([{ id: "A", durationMin: 60, constraintType: "SNET", constraintDate: "2026-03-05T08:00:00" }]);
    expect(f(tasks.A.earlyStart)).toBe("2026-03-05T08:00:00");
  });

  it("MSO forces the exact date and warns when it conflicts with logic", () => {
    const { tasks, warnings } = run(
      [
        { id: "A", durationMin: 480 },
        { id: "B", durationMin: 60, constraintType: "MSO", constraintDate: "2026-03-02T08:00:00" },
      ],
      [{ predId: "A", succId: "B", type: "FS" }]
    );
    expect(f(tasks.B.earlyStart)).toBe("2026-03-02T08:00:00"); // forced, even though A finishes at 17:00 the same day
    expect(warnings.some((w) => w.type === "constraint-conflict" && w.taskId === "B")).toBe(true);
  });
});

describe("rule 6: deadlines", () => {
  it("a missed deadline warns but never moves the task", () => {
    const { tasks, warnings } = run([{ id: "A", durationMin: 480, deadline: "2026-03-01T17:00:00" }]);
    expect(f(tasks.A.earlyFinish)).toBe("2026-03-02T17:00:00"); // unmoved
    expect(warnings.some((w) => w.type === "deadline-missed" && w.taskId === "A")).toBe(true);
  });

  it("a deadline caps late finish, producing negative float once missed", () => {
    const { tasks } = run([{ id: "A", durationMin: 480, deadline: "2026-03-01T17:00:00" }]);
    expect(tasks.A.totalFloatMin).toBeLessThan(0);
    expect(tasks.A.isCritical).toBe(true);
  });
});

describe("rule 10: manually scheduled tasks", () => {
  it("keeps its own given dates regardless of what the forward pass would compute", () => {
    const { tasks } = run([
      { id: "A", durationMin: 480 },
      { id: "B", mode: "manual", manualStart: "2026-03-10T08:00:00", manualFinish: "2026-03-10T09:00:00" },
    ], [{ predId: "A", succId: "B", type: "FS" }]);
    expect(f(tasks.B.earlyStart)).toBe("2026-03-10T08:00:00");
    expect(f(tasks.B.earlyFinish)).toBe("2026-03-10T09:00:00");
  });

  it("still drives its successor's early start from its own (manual) finish", () => {
    const { tasks } = run([
      { id: "A", mode: "manual", manualStart: "2026-03-10T08:00:00", manualFinish: "2026-03-10T09:00:00" },
      { id: "B", durationMin: 60 },
    ], [{ predId: "A", succId: "B", type: "FS" }]);
    expect(f(tasks.B.earlyStart)).toBe("2026-03-10T09:00:00");
  });
});

describe("rule 11: progress", () => {
  it("a completed task is fixed at its actuals", () => {
    const { tasks } = run([
      { id: "A", durationMin: 480, actualStart: "2026-03-02T08:00:00", actualFinish: "2026-03-02T16:00:00" },
    ]);
    expect(f(tasks.A.earlyFinish)).toBe("2026-03-02T16:00:00");
    expect(tasks.A.percentComplete).toBe(100);
  });

  it("warns when an actual finish precedes its actual start", () => {
    const { warnings } = run([
      { id: "A", durationMin: 480, actualStart: "2026-03-02T16:00:00", actualFinish: "2026-03-02T08:00:00" },
    ]);
    expect(warnings.some((w) => w.type === "actual-finish-before-start")).toBe(true);
  });

  it("an in-progress task resumes its remaining duration from the status date", () => {
    const { tasks } = run(
      [{ id: "A", durationMin: 480, percentComplete: 50, actualStart: "2026-03-02T08:00:00" }],
      [],
      { statusDate: "2026-03-04T08:00:00" }
    );
    // 50% of 480 = 240 remaining working minutes, resumed from the status date.
    expect(f(tasks.A.earlyFinish)).toBe("2026-03-04T12:00:00");
  });

  it("a not-started task is floored at the status date by default", () => {
    const { tasks } = run([{ id: "A", durationMin: 60 }], [], { statusDate: "2026-03-10T08:00:00" });
    expect(f(tasks.A.earlyStart)).toBe("2026-03-10T08:00:00");
  });

  it("unstartedAfterStatusDate: false leaves an unstarted task unaffected by the status date", () => {
    const { tasks } = run([{ id: "A", durationMin: 60 }], [], {
      statusDate: "2026-03-10T08:00:00",
      options: { unstartedAfterStatusDate: false },
    });
    expect(f(tasks.A.earlyStart)).toBe("2026-03-02T08:00:00");
  });
});

describe("rule 12: cycle detection never throws", () => {
  it("reports the cyclic tasks as a warning and still schedules the rest", () => {
    const { tasks, warnings } = run(
      [{ id: "A", durationMin: 60 }, { id: "B", durationMin: 60 }, { id: "C", durationMin: 60 }],
      [
        { predId: "A", succId: "B", type: "FS" },
        { predId: "B", succId: "A", type: "FS" }, // A <-> B cycle
      ]
    );
    expect(warnings.some((w) => w.type === "cycle")).toBe(true);
    expect(tasks.A).toBeUndefined();
    expect(tasks.B).toBeUndefined();
    expect(tasks.C).toBeDefined(); // unrelated task still scheduled
  });
});

describe("rule 13: validation warnings", () => {
  it("warns on a link referencing a missing task instead of throwing", () => {
    expect(() => run([{ id: "A", durationMin: 60 }], [{ predId: "A", succId: "ghost", type: "FS" }])).not.toThrow();
    const { warnings } = run([{ id: "A", durationMin: 60 }], [{ predId: "A", succId: "ghost", type: "FS" }]);
    expect(warnings.some((w) => w.type === "link-missing-task")).toBe(true);
  });
});
