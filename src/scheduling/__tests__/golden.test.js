import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMspdi } from "../mspdi.js";
import { computeSchedule } from "../engine.js";
import { toMinutes } from "../time.js";
import { compareWithMsProject } from "../compare.js";

const FIXTURES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "__fixtures__");

function fixtureFiles() {
  if (!existsSync(FIXTURES_DIR)) return [];
  return readdirSync(FIXTURES_DIR).filter((f) => f.toLowerCase().endsWith(".xml"));
}

/**
 * Builds the engine's calendar shape from a parsed MSPDI calendar, converting
 * its raw exception date strings through time.toMinutes() — mspdi.js itself
 * stays calendar-shape-agnostic about how absolute time is represented.
 */
function toEngineCalendar(parsedCal) {
  return {
    week: parsedCal.week,
    exceptions: parsedCal.exceptions.map((e) => ({
      startMin: toMinutes(e.startMinRaw),
      endMin: toMinutes(e.endMinRaw),
      working: e.working,
      intervals: e.intervals,
    })),
  };
}

function toEngineInput(parsed) {
  const calendars = {};
  for (const c of parsed.calendars) calendars[c.uid] = toEngineCalendar(c);
  return {
    projectStart: parsed.project.startDate,
    statusDate: parsed.project.statusDate,
    calendars,
    defaultCalendarId: parsed.project.defaultCalendarUid,
    tasks: parsed.tasks.map((t) => ({
      id: t.uid, parentId: t.parentUid, name: t.name, mode: t.mode,
      durationMin: t.durationMin, isMilestone: t.isMilestone,
      constraintType: t.constraintType, constraintDate: t.constraintDate, deadline: t.deadline,
      calendarId: t.calendarUid, percentComplete: t.percentComplete,
      actualStart: t.actualStart, actualFinish: t.actualFinish, remainingMin: t.remainingMin,
      manualStart: t.manualStart, manualFinish: t.manualFinish,
    })),
    links: parsed.links.map((l) => ({ predId: l.predUid, succId: l.succUid, type: l.type, lagMin: l.lagMin, lagFormat: l.lagFormat })),
  };
}

const files = fixtureFiles();

describe("golden tests against real MS Project output", () => {
  if (files.length === 0) {
    it.skip("no fixtures in src/scheduling/__fixtures__ yet — drop real *.xml exports there to run this", () => {});
    // eslint-disable-next-line no-console
    console.log("[golden.test.js] 0 fixtures found in src/scheduling/__fixtures__ — skipping golden validation.");
    return;
  }

  for (const file of files) {
    describe(file, () => {
      const xml = readFileSync(resolve(FIXTURES_DIR, file), "utf8");
      const parsed = parseMspdi(xml);
      const { tasks: computed } = computeSchedule(toEngineInput(parsed));

      it("parses without a fatal error", () => {
        expect(parsed.project).toBeTruthy();
      });

      it("matches MS Project's own Start/Finish/TotalSlack/Critical for every non-summary task (within 1 minute on dates, exact on Critical)", () => {
        const mismatches = compareWithMsProject(parsed.tasks, computed);
        if (mismatches.length > 0) {
          // eslint-disable-next-line no-console
          console.table(mismatches);
        }
        expect(mismatches).toEqual([]);
      });
    });
  }
});
