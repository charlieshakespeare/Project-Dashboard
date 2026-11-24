import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMspdi } from "../mspdi.js";
import { computeSchedule } from "../engine.js";
import { mapParsedToImportPayload, mapRowsToEngineInput, mapComputedToTaskPatch } from "../mapping.js";

const XML = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "..", "__testdata__", "synthetic.xml"),
  "utf8"
);

function byName(tasks, name) {
  return tasks.find((t) => t.name === name);
}

describe("mapParsedToImportPayload", () => {
  const parsed = parseMspdi(XML);
  const payload = mapParsedToImportPayload(parsed, { name: "Test import", kind: "xburo", filename: "synthetic.xml" });

  it("carries schedule-level fields and resolves the default calendar id", () => {
    expect(payload.schedule.name).toBe("Test import");
    expect(payload.schedule.kind).toBe("xburo");
    expect(payload.schedule.source).toBe("mspdi");
    expect(payload.schedule.start_date).toBe("2026-03-02T08:00:00");
    expect(payload.schedule.calendar_id).toBe(payload.calendars[0].id);
  });

  it("carries unconsumed root-level MSPDI elements into extra.raw (PB-7)", () => {
    const withExtra = parseMspdi(`<?xml version="1.0"?><Project><Name>X</Name><StartDate>2026-01-05T08:00:00</StartDate><Company>Acme</Company></Project>`);
    const p = mapParsedToImportPayload(withExtra, {});
    expect(p.schedule.extra.raw).toEqual({ Company: "Acme" });
  });

  it("generates one calendar carrying the parsed week pattern", () => {
    expect(payload.calendars).toHaveLength(1);
    expect(payload.calendars[0].week[2]).toEqual([{ from: 480, to: 720 }, { from: 780, to: 1020 }]);
  });

  it("maps the calendar exception onto the generated calendar id, dates unconverted", () => {
    expect(payload.exceptions).toHaveLength(1);
    expect(payload.exceptions[0].calendar_id).toBe(payload.calendars[0].id);
    expect(payload.exceptions[0].start_date).toBe("2026-12-25T00:00:00");
    expect(payload.exceptions[0].end_date).toBe("2026-12-25T23:59:00");
    expect(payload.exceptions[0].working).toBe(false);
  });

  it("skips the UID-0 project-summary task and maps every other task to a generated id", () => {
    expect(payload.tasks).toHaveLength(6);
    const ids = new Set(payload.tasks.map((t) => t.id));
    expect(ids.size).toBe(6); // all distinct
  });

  it("wires parent_id from OutlineLevel-derived parentUid, not from sibling order", () => {
    const phaseA = byName(payload.tasks, "Phase A");
    const design = byName(payload.tasks, "Design");
    const permit = byName(payload.tasks, "Permit");
    expect(design.parent_id).toBe(phaseA.id);
    expect(permit.parent_id).toBeNull(); // sibling of Phase A, not nested under it
  });

  it("carries the constraint type and date through untouched", () => {
    const design = byName(payload.tasks, "Design");
    expect(design.constraint_type).toBe("SNET");
    expect(design.constraint_date).toBe("2026-03-02T08:00:00");
  });

  it("carries manual_start/manual_finish for a manually scheduled task", () => {
    const build = byName(payload.tasks, "Build");
    expect(build.mode).toBe("manual");
    expect(build.manual_start).toBe("2026-03-16T08:00:00");
    expect(build.manual_finish).toBe("2026-03-18T17:00:00");
  });

  it("maps all 4 link types with the resolved task ids and converts tenths-of-a-minute lag", () => {
    const design = byName(payload.tasks, "Design");
    const review = byName(payload.tasks, "Review");
    const permit = byName(payload.tasks, "Permit");
    const build = byName(payload.tasks, "Build");
    const approval = byName(payload.tasks, "Approval");

    const linkFor = (succId) => payload.links.find((l) => l.succ_id === succId);

    expect(linkFor(review.id)).toMatchObject({ pred_id: design.id, type: "SS", lag_min: 24 });
    expect(linkFor(permit.id)).toMatchObject({ pred_id: design.id, type: "FS", lag_min: 0 });
    expect(linkFor(build.id)).toMatchObject({ pred_id: review.id, type: "FF" });
    expect(linkFor(approval.id)).toMatchObject({ pred_id: build.id, type: "SF" });
  });

  it("aggregates per-task Baseline entries into one row per baseline number, keyed by task uid", () => {
    expect(payload.baselines).toHaveLength(1);
    const baseline = payload.baselines[0];
    expect(baseline.number).toBe(0);
    // duration_min (snake_case) — matches the key PB-5's makeSetBaselineCommand/variance.js
    // use; was durationMin (camelCase) here, a silent mismatch fixed alongside this test.
    expect(baseline.data[2]).toMatchObject({ start: "2026-03-02T08:00:00", finish: "2026-03-06T17:00:00", duration_min: 2400 });
    expect(baseline.data[3]).toMatchObject({ start: "2026-03-09T08:00:00", finish: "2026-03-10T17:00:00", duration_min: 960 });
  });
});

describe("mapRowsToEngineInput + computeSchedule round trip", () => {
  const parsed = parseMspdi(XML);
  const payload = mapParsedToImportPayload(parsed, {});
  const engineInput = mapRowsToEngineInput({
    schedule: payload.schedule,
    calendars: payload.calendars,
    exceptions: payload.exceptions,
    tasks: payload.tasks,
    links: payload.links,
  });
  const { tasks: computed, warnings } = computeSchedule(engineInput);

  it("schedules every task without a cycle warning", () => {
    expect(warnings.some((w) => w.type === "cycle")).toBe(false);
    expect(Object.keys(computed)).toHaveLength(6);
  });

  it("rebuilds the calendar exception into the engine's startMin/endMin shape", () => {
    const [calendar] = Object.values(engineInput.calendars);
    expect(calendar.exceptions).toHaveLength(1);
    expect(calendar.exceptions[0].working).toBe(false);
  });

  it("honours the manual task's manual_start/manual_finish columns exactly — the gap this migration's extra columns exist to close", () => {
    const build = byName(payload.tasks, "Build");
    const result = computed[build.id];
    // 2026-03-16T08:00:00 and 2026-03-18T17:00:00, converted via the same
    // Date.UTC trick time.js itself uses, so this doesn't re-implement toMinutes.
    expect(result.earlyStart).toBe(Date.UTC(2026, 2, 16, 8, 0, 0) / 60000);
    expect(result.earlyFinish).toBe(Date.UTC(2026, 2, 18, 17, 0, 0) / 60000);
  });

  it("places the FS-linked task (Permit) at or after its predecessor's early finish", () => {
    const design = byName(payload.tasks, "Design");
    const permit = byName(payload.tasks, "Permit");
    expect(computed[permit.id].earlyStart).toBeGreaterThanOrEqual(computed[design.id].earlyFinish);
  });

  describe("mapComputedToTaskPatch", () => {
    const patch = mapComputedToTaskPatch(payload.tasks, computed);

    it("returns one patch row per task, with computed dates as ISO strings and pass-through fields intact", () => {
      expect(patch).toHaveLength(6);
      const design = byName(patch, "Design");
      expect(design.early_start).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
      expect(design.constraint_type).toBe("SNET"); // pass-through, untouched by the patch step
      expect(typeof design.is_critical).toBe("boolean");
    });
  });
});
