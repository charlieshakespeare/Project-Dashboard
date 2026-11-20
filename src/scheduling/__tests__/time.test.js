import { describe, it, expect } from "vitest";
import { toMinutes, fromMinutes, parseIsoDuration, formatIsoDuration } from "../time.js";

describe("toMinutes / fromMinutes", () => {
  it("round-trips a full datetime", () => {
    const m = toMinutes("2026-03-02T08:00:00");
    expect(fromMinutes(m)).toBe("2026-03-02T08:00:00");
  });

  it("defaults time-of-day to midnight when omitted", () => {
    expect(fromMinutes(toMinutes("2026-03-02"))).toBe("2026-03-02T00:00:00");
  });

  it("is immune to the host's local timezone / DST (packs components as UTC)", () => {
    // 2026-03-08 is a Sunday in the US DST-transition week; a naive
    // `new Date(string)` diff across it can be off by 60 minutes depending
    // on the host's zone. toMinutes must not be.
    const before = toMinutes("2026-03-08T00:00:00");
    const after = toMinutes("2026-03-09T00:00:00");
    expect(after - before).toBe(24 * 60);
  });

  it("one day apart is exactly 1440 minutes apart, any time of year", () => {
    expect(toMinutes("2026-06-02T00:00:00") - toMinutes("2026-06-01T00:00:00")).toBe(1440);
  });
});

describe("parseIsoDuration / formatIsoDuration", () => {
  it("parses PT40H0M0S as 2400 minutes (40 hours)", () => {
    expect(parseIsoDuration("PT40H0M0S")).toBe(2400);
  });
  it("parses PT0H0M0S (milestone) as 0", () => {
    expect(parseIsoDuration("PT0H0M0S")).toBe(0);
  });
  it("parses minutes and fractional seconds", () => {
    expect(parseIsoDuration("PT1H30M0S")).toBe(90);
  });
  it("round-trips through formatIsoDuration", () => {
    expect(formatIsoDuration(parseIsoDuration("PT16H0M0S"))).toBe("PT16H0M0S");
  });
  it("returns null for an empty/missing value", () => {
    expect(parseIsoDuration("")).toBeNull();
    expect(parseIsoDuration(null)).toBeNull();
  });
});
