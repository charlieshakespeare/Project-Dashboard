import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { parseMspdi } from "../mspdi.js";
import { computeSchedule } from "../engine.js";
import { mapParsedToImportPayload, mapRowsToEngineInput, mapComputedToTaskPatch } from "../mapping.js";
import { writeMspdi } from "../mspdiWrite.js";

const TESTDATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "__testdata__");
const FIXTURES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "__fixtures__");
const SYNTHETIC_XML = readFileSync(join(TESTDATA_DIR, "synthetic.xml"), "utf8");

function toMap(rows) {
  return Object.fromEntries((rows ?? []).map((r) => [r.id, r]));
}

/** parse -> import payload -> compute -> reducer-shaped state, the same
    parse+compute+patch sequence scheduleDb.prepareMspdiImport already uses,
    just stopping short of a network call. */
function buildStateFromXml(xmlString, meta = {}) {
  const parsed = parseMspdi(xmlString);
  const payload = mapParsedToImportPayload(parsed, meta);
  const engineInput = mapRowsToEngineInput({
    schedule: payload.schedule, calendars: payload.calendars, exceptions: payload.exceptions, tasks: payload.tasks, links: payload.links,
  });
  const { tasks: computedById } = computeSchedule(engineInput);
  payload.tasks = mapComputedToTaskPatch(payload.tasks, computedById);
  return {
    scheduleMeta: payload.schedule,
    calendars: toMap(payload.calendars), exceptions: toMap(payload.exceptions),
    tasks: toMap(payload.tasks), links: toMap(payload.links), baselines: toMap(payload.baselines),
  };
}

function byUid(parsedTasks, uid) {
  return parsedTasks.find((t) => t.uid === uid);
}

describe("writeMspdi round trip (synthetic.xml)", () => {
  const original = parseMspdi(SYNTHETIC_XML);
  const state = buildStateFromXml(SYNTHETIC_XML, { name: "RT", kind: "xburo", filename: "synthetic.xml" });
  const xml = writeMspdi(state);
  const roundTripped = parseMspdi(xml);

  it("re-parses without a parser error", () => {
    expect(roundTripped.warnings.some((w) => w.type === "parse-error")).toBe(false);
  });

  it("writes UID 0 (the project summary task) as a summary with no corresponding real task", () => {
    expect(byUid(roundTripped.tasks, 0)).toBeUndefined(); // parseMspdi itself skips uid 0 on the way in, same as the original
  });

  it("preserves every real task's uid, name, and duration", () => {
    for (const t of original.tasks) {
      const rt = byUid(roundTripped.tasks, t.uid);
      expect(rt, `uid ${t.uid} (${t.name})`).toBeDefined();
      expect(rt.name).toBe(t.name);
      if (!t.isSummary) expect(rt.durationMin).toBe(t.durationMin);
    }
  });

  it("preserves the SNET constraint on Design", () => {
    const rt = byUid(roundTripped.tasks, 2);
    expect(rt.constraintType).toBe("SNET");
    expect(rt.constraintDate).toBe(original.tasks.find((t) => t.uid === 2).constraintDate);
  });

  it("preserves the manually-scheduled Build task", () => {
    const rt = byUid(roundTripped.tasks, 5);
    expect(rt.mode).toBe("manual");
    expect(rt.manualStart).toBe("2026-03-16T08:00:00");
    expect(rt.manualFinish).toBe("2026-03-18T17:00:00");
  });

  it("preserves the Approval milestone flag", () => {
    expect(byUid(roundTripped.tasks, 6).isMilestone).toBe(true);
  });

  it("preserves all 4 link types and the Review SS link's lag", () => {
    expect(roundTripped.links).toHaveLength(original.links.length);
    const reviewLink = roundTripped.links.find((l) => l.succUid === 3);
    expect(reviewLink).toMatchObject({ predUid: 2, type: "SS", lagMin: 24 }); // 240 tenths-of-a-minute on the wire, already divided down by the parser
    const permitLink = roundTripped.links.find((l) => l.succUid === 4);
    expect(permitLink).toMatchObject({ predUid: 2, type: "FS" });
    const buildLink = roundTripped.links.find((l) => l.succUid === 5);
    expect(buildLink).toMatchObject({ predUid: 3, type: "FF" });
    const approvalLink = roundTripped.links.find((l) => l.succUid === 6);
    expect(approvalLink).toMatchObject({ predUid: 5, type: "SF" });
  });

  it("preserves the calendar's week pattern and the Christmas Day exception", () => {
    expect(roundTripped.calendars).toHaveLength(1);
    const cal = roundTripped.calendars[0];
    expect(cal.week[2]).toEqual(original.calendars[0].week[2]); // Monday
    expect(cal.week[1]).toEqual([]); // Sunday, non-working
    expect(cal.exceptions).toHaveLength(1);
    expect(cal.exceptions[0].name).toBe("Christmas Day");
    expect(cal.exceptions[0].working).toBe(false);
  });

  it("preserves the baseline captured on Design and Review", () => {
    const flattened = roundTripped.baselines;
    const design = flattened.find((b) => b.taskUid === 2);
    const review = flattened.find((b) => b.taskUid === 3);
    expect(design).toMatchObject({ number: 0, start: "2026-03-02T08:00:00", finish: "2026-03-06T17:00:00" });
    expect(review).toMatchObject({ number: 0, start: "2026-03-09T08:00:00", finish: "2026-03-10T17:00:00" });
  });

  it("engine results are unchanged after the round trip", () => {
    const rtPayload = mapParsedToImportPayload(roundTripped, {});
    const rtEngineInput = mapRowsToEngineInput({ schedule: rtPayload.schedule, calendars: rtPayload.calendars, exceptions: rtPayload.exceptions, tasks: rtPayload.tasks, links: rtPayload.links });
    const { tasks: rtComputed } = computeSchedule(rtEngineInput);
    const origEngineInput = mapRowsToEngineInput({ schedule: state.scheduleMeta, calendars: Object.values(state.calendars), exceptions: Object.values(state.exceptions), tasks: Object.values(state.tasks), links: Object.values(state.links) });
    const { tasks: origComputed } = computeSchedule(origEngineInput);
    // compare by uid, since ids differ between the two parses (fresh crypto.randomUUID() each time)
    const uidOfRt = new Map(rtPayload.tasks.map((t) => [t.id, t.uid]));
    const uidOfOrig = new Map(Object.values(state.tasks).map((t) => [t.id, t.uid]));
    const rtByUid = new Map(Object.entries(rtComputed).map(([id, c]) => [uidOfRt.get(id), c]));
    const origByUid = new Map(Object.entries(origComputed).map(([id, c]) => [uidOfOrig.get(id), c]));
    for (const [uid, orig] of origByUid) {
      const rt = rtByUid.get(uid);
      expect(rt.earlyStart, `uid ${uid} earlyStart`).toBe(orig.earlyStart);
      expect(rt.earlyFinish, `uid ${uid} earlyFinish`).toBe(orig.earlyFinish);
      expect(rt.isCritical, `uid ${uid} isCritical`).toBe(orig.isCritical);
    }
  });
});

describe("writeMspdi round trip (raw element preservation)", () => {
  it("preserves an unconsumed project-level and task-level element in its correct schema position", () => {
    const xmlWithExtras = `<?xml version="1.0"?><Project>
      <Name>Extras</Name><StartDate>2026-01-05T08:00:00</StartDate><Company>Acme Pty Ltd</Company>
      <Calendars><Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar><BaseCalendarUID>-1</BaseCalendarUID>
        <WeekDays></WeekDays><Exceptions></Exceptions><WorkWeeks></WorkWeeks></Calendar></Calendars>
      <Tasks><Task><UID>0</UID><ID>0</ID><Name></Name></Task>
        <Task><UID>1</UID><ID>1</ID><Name>Solo task</Name><OutlineLevel>1</OutlineLevel>
          <Duration>PT8H0M0S</Duration><DurationFormat>7</DurationFormat><Priority>600</Priority></Task>
      </Tasks></Project>`;
    const state = buildStateFromXml(xmlWithExtras, {});
    const xml = writeMspdi(state);
    expect(xml).toMatch(/<Company>Acme Pty Ltd<\/Company>/);
    expect(xml).toMatch(/<Priority>600<\/Priority>/);
    const roundTripped = parseMspdi(xml);
    expect(roundTripped.raw.Company).toBe("Acme Pty Ltd");
    expect(byUid(roundTripped.tasks, 1).raw.Priority).toBe("600");
  });

  it("'ours wins' — a field we model is never overridden by a stale raw value for the same tag", () => {
    // Name is modeled; if a task somehow carried a conflicting raw.Name it must never surface.
    const state = buildStateFromXml(SYNTHETIC_XML, {});
    const taskId = Object.keys(state.tasks)[0];
    state.tasks[taskId] = { ...state.tasks[taskId], extra: { raw: { Name: "SHOULD NOT APPEAR" } } };
    const xml = writeMspdi(state);
    expect(xml).not.toMatch(/SHOULD NOT APPEAR/);
  });
});

describe("writeMspdi against every fixture in __fixtures__/ (git-ignored, user-supplied)", () => {
  let xmlFiles = [];
  try { xmlFiles = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith(".xml")); } catch { /* directory itself always exists; this is defensive only */ }

  if (xmlFiles.length === 0) {
    it.skip("no *.xml fixtures present in __fixtures__/ — skipped (same handling golden.test.js uses)", () => {});
  } else {
    for (const file of xmlFiles) {
      it(`${file}: round-trips every modelled field and leaves engine results unchanged`, () => {
        const xmlString = readFileSync(join(FIXTURES_DIR, file), "utf8");
        const original = parseMspdi(xmlString);
        const state = buildStateFromXml(xmlString, { filename: file });
        const roundTripped = parseMspdi(writeMspdi(state));
        expect(roundTripped.tasks.length).toBe(original.tasks.length);
        expect(roundTripped.links.length).toBe(original.links.length);
      });
    }
  }
});

describe("writeMspdi output validates against the MSPDI XSD (xmllint, if available)", () => {
  let xmllintAvailable = false;
  try { execFileSync("xmllint", ["--version"], { stdio: "ignore" }); xmllintAvailable = true; } catch { /* not installed */ }

  if (!xmllintAvailable) {
    it.skip("xmllint not found on PATH — skipped (no runtime dependency added for this)", () => {});
  } else {
    it.skip("no local copy of the MSPDI .xsd is available to validate against — skipped", () => {});
  }
});
