import { describe, it, expect } from "vitest";
import { parseDuration, formatDuration, parsePredecessors, formatPredecessors } from "../syntax.js";

describe("parseDuration", () => {
  it("parses every documented unit", () => {
    expect(parseDuration("5d")).toMatchObject({ minutes: 2400, isMilestone: false });
    expect(parseDuration("5")).toMatchObject({ minutes: 2400, isMilestone: false }); // bare number = days
    expect(parseDuration("2w")).toMatchObject({ minutes: 4800, isMilestone: false }); // 2 * 5d * 480
    expect(parseDuration("3h")).toMatchObject({ minutes: 180, isMilestone: false });
    expect(parseDuration("1mo")).toMatchObject({ minutes: 9600, isMilestone: false }); // 20d * 480
    expect(parseDuration("3ed")).toMatchObject({ minutes: 4320, isElapsed: true, isMilestone: false }); // 3 * 1440
  });

  it("treats 0d as a milestone", () => {
    expect(parseDuration("0d")).toMatchObject({ minutes: 0, isMilestone: true });
  });

  it("respects custom hours/day, days/week, days/month", () => {
    expect(parseDuration("1d", { hoursPerDay: 10 })).toMatchObject({ minutes: 600 });
    expect(parseDuration("1w", { hoursPerDay: 8, daysPerWeek: 6 })).toMatchObject({ minutes: 6 * 480 });
    expect(parseDuration("1mo", { hoursPerDay: 8, daysPerMonth: 22 })).toMatchObject({ minutes: 22 * 480 });
  });

  it("rejects bad input", () => {
    expect(parseDuration("")).toHaveProperty("error");
    expect(parseDuration(null)).toHaveProperty("error");
    expect(parseDuration("5x")).toHaveProperty("error");
    expect(parseDuration("abc")).toHaveProperty("error");
    expect(parseDuration("-5d")).toHaveProperty("error"); // negative duration
  });

  it("round-trips through formatDuration", () => {
    for (const text of ["2w", "3h", "1mo"]) {
      const { minutes } = parseDuration(text);
      expect(formatDuration(minutes)).toBe(text);
    }
  });

  it("prefers the largest evenly-dividing unit — 5 working days collapses to 1 week at the default 5d/week calendar", () => {
    const { minutes } = parseDuration("5d");
    expect(formatDuration(minutes)).toBe("1w"); // same 2400 minutes either way; not a lossy round trip, a deliberate simplification
  });

  it("formatDuration falls back to fractional days when nothing divides evenly", () => {
    expect(formatDuration(100)).toBe("0.21d");
  });
});

describe("parsePredecessors", () => {
  const resolveDisplayId = (id) => (id >= 1 && id <= 10 ? `task-${id}` : null);

  it("parses every documented form, bare id defaulting to FS", () => {
    const cases = [
      ["4", { predDisplayId: 4, type: "FS", lagMin: 0, lagFormat: "working" }],
      ["4FS", { predDisplayId: 4, type: "FS", lagMin: 0, lagFormat: "working" }],
      ["4SS+3d", { predDisplayId: 4, type: "SS", lagMin: 1440, lagFormat: "working" }],
      ["4FF-1d", { predDisplayId: 4, type: "FF", lagMin: -480, lagFormat: "working" }],
      ["4FS+50%", { predDisplayId: 4, type: "FS", lagMin: 50, lagFormat: "percent" }],
      ["4SS+2ed", { predDisplayId: 4, type: "SS", lagMin: 2880, lagFormat: "elapsed" }],
    ];
    for (const [text, expected] of cases) {
      const { links, errors } = parsePredecessors(text, { resolveDisplayId });
      expect(errors).toEqual([]);
      expect(links).toEqual([expected]);
    }
  });

  it("parses a comma-separated list", () => {
    const { links, errors } = parsePredecessors("4FS, 5SS+3d, 6", { resolveDisplayId });
    expect(errors).toEqual([]);
    expect(links.map((l) => l.predDisplayId)).toEqual([4, 5, 6]);
  });

  it("is case-insensitive on the link type", () => {
    const { links, errors } = parsePredecessors("4ss+3d", { resolveDisplayId });
    expect(errors).toEqual([]);
    expect(links[0]).toMatchObject({ type: "SS" });
  });

  it("returns [] with no errors for empty input", () => {
    expect(parsePredecessors("", { resolveDisplayId })).toEqual({ links: [], errors: [] });
    expect(parsePredecessors(null, { resolveDisplayId })).toEqual({ links: [], errors: [] });
  });

  it("errors on a reference to a nonexistent row", () => {
    const { links, errors } = parsePredecessors("99FS", { resolveDisplayId });
    expect(links).toEqual([]);
    expect(errors[0]).toMatch(/no row 99/);
  });

  it("errors on a self-reference", () => {
    const { links, errors } = parsePredecessors("4FS", { resolveDisplayId, ownDisplayId: 4 });
    expect(links).toEqual([]);
    expect(errors[0]).toMatch(/can't be its own predecessor/);
  });

  it("errors on an unparseable token but keeps parsing the rest", () => {
    const { links, errors } = parsePredecessors("not-a-token, 5FS", { resolveDisplayId });
    expect(links).toEqual([{ predDisplayId: 5, type: "FS", lagMin: 0, lagFormat: "working" }]);
    expect(errors).toHaveLength(1);
  });
});

describe("formatPredecessors", () => {
  it("round-trips a working-day lag", () => {
    const text = "4SS+3d";
    const { links } = parsePredecessors(text, { resolveDisplayId: (id) => `t${id}` });
    const dbRows = links.map((l) => ({ predId: `t${l.predDisplayId}`, type: l.type, lagMin: l.lagMin, lagFormat: l.lagFormat }));
    expect(formatPredecessors(dbRows, { displayIdFor: (predId) => Number(predId.slice(1)) })).toBe(text);
  });

  it("round-trips a percent lag", () => {
    const text = "4FS+50%";
    const { links } = parsePredecessors(text, { resolveDisplayId: (id) => `t${id}` });
    const dbRows = links.map((l) => ({ predId: `t${l.predDisplayId}`, type: l.type, lagMin: l.lagMin, lagFormat: l.lagFormat }));
    expect(formatPredecessors(dbRows, { displayIdFor: (predId) => Number(predId.slice(1)) })).toBe(text);
  });

  it("formats multiple links comma-separated", () => {
    const dbRows = [
      { predId: "a", type: "FS", lagMin: 0, lagFormat: "working" },
      { predId: "b", type: "SS", lagMin: 480, lagFormat: "working" },
    ];
    expect(formatPredecessors(dbRows, { displayIdFor: () => 1 })).toBe("1FS, 1SS+1d");
  });

  it("returns an empty string for no links", () => {
    expect(formatPredecessors([], { displayIdFor: () => 1 })).toBe("");
    expect(formatPredecessors(undefined, { displayIdFor: () => 1 })).toBe("");
  });
});
