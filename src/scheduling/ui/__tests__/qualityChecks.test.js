import { describe, it, expect } from "vitest";
import { runQualityChecks, DEFAULT_THRESHOLDS } from "../qualityChecks.js";

const DAY_MIN = 480; // 8h, matches the brief's own largeLagDays/highFloatDays/longDurationDays being "working day" counts

function task(id, overrides = {}) {
  return {
    id, parent_id: null, name: id, duration_min: 480, constraint_type: null,
    is_milestone: false, actual_start: null, actual_finish: null, percent_complete: 0,
    total_float_min: 0, ...overrides,
  };
}
function link(pred_id, succ_id, overrides = {}) {
  return { pred_id, succ_id, type: "FS", lag_min: 0, lag_format: "working", ...overrides };
}
const noSummaries = () => false;

function find(results, key) {
  return results.find((r) => r.key === key);
}

describe("openEnds", () => {
  it("flags a non-summary task with no predecessor or successor", () => {
    const tasksById = { a: task("a") };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "openEnds")).toMatchObject({ count: 1, taskIds: ["a"] });
  });
  it("does not flag a middle task that has both a predecessor and a successor", () => {
    // a and c are genuine open ends here (no milestone exemption) — only b, which has
    // both a predecessor (a) and a successor (c), is the thing this test is checking.
    const tasksById = { a: task("a"), b: task("b"), c: task("c") };
    const links = [link("a", "b"), link("b", "c")];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "openEnds").taskIds).not.toContain("b");
  });
  it("excludes the schedule's own root-level start/finish milestones", () => {
    const tasksById = { start: task("start", { is_milestone: true }), a: task("a"), finish: task("finish", { is_milestone: true }) };
    const links = [link("start", "a"), link("a", "finish")];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "openEnds")).toMatchObject({ count: 0 });
  });
});

describe("leads", () => {
  it("flags a negative-lag link", () => {
    const tasksById = { a: task("a"), b: task("b") };
    const links = [link("a", "b", { lag_min: -60 })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "leads")).toMatchObject({ count: 1, taskIds: ["b"] });
  });
  it("does not flag a zero or positive lag", () => {
    const tasksById = { a: task("a"), b: task("b") };
    const links = [link("a", "b", { lag_min: 60 })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "leads")).toMatchObject({ count: 0 });
  });
});

describe("largeLags", () => {
  it("flags a working lag over the threshold", () => {
    const tasksById = { a: task("a"), b: task("b") };
    const links = [link("a", "b", { lag_min: (DEFAULT_THRESHOLDS.largeLagDays + 1) * DAY_MIN })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "largeLags")).toMatchObject({ count: 1, taskIds: ["b"] });
  });
  it("does not flag a lag at or under the threshold", () => {
    const tasksById = { a: task("a"), b: task("b") };
    const links = [link("a", "b", { lag_min: DEFAULT_THRESHOLDS.largeLagDays * DAY_MIN })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "largeLags")).toMatchObject({ count: 0 });
  });
  it("ignores percent-format lags (not a day count)", () => {
    const tasksById = { a: task("a"), b: task("b") };
    const links = [link("a", "b", { lag_min: 9999, lag_format: "percent" })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "largeLags")).toMatchObject({ count: 0 });
  });
});

describe("relationshipMix", () => {
  it("reports the non-FS percentage, not pass/fail", () => {
    const tasksById = { a: task("a"), b: task("b"), c: task("c") };
    const links = [link("a", "b"), link("b", "c", { type: "SS" })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "relationshipMix")).toMatchObject({ count: 1, percent: 50 });
  });
});

describe("hardConstraints", () => {
  it("flags a hard constraint type", () => {
    const tasksById = { a: task("a", { constraint_type: "MSO" }) };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "hardConstraints")).toMatchObject({ count: 1, taskIds: ["a"] });
  });
  it("does not flag ASAP/no constraint", () => {
    const tasksById = { a: task("a", { constraint_type: null }) };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "hardConstraints")).toMatchObject({ count: 0 });
  });
});

describe("highFloat", () => {
  it("flags float over the threshold", () => {
    const tasksById = { a: task("a") };
    const computedById = { a: { totalFloatMin: (DEFAULT_THRESHOLDS.highFloatDays + 1) * DAY_MIN } };
    const results = runQualityChecks({ tasksById, links: [], computedById, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "highFloat")).toMatchObject({ count: 1, taskIds: ["a"] });
  });
  it("does not flag float at or under the threshold", () => {
    const tasksById = { a: task("a") };
    const computedById = { a: { totalFloatMin: DEFAULT_THRESHOLDS.highFloatDays * DAY_MIN } };
    const results = runQualityChecks({ tasksById, links: [], computedById, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "highFloat")).toMatchObject({ count: 0 });
  });
});

describe("longDurations", () => {
  it("flags a duration over the threshold", () => {
    const tasksById = { a: task("a", { duration_min: (DEFAULT_THRESHOLDS.longDurationDays + 1) * DAY_MIN }) };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "longDurations")).toMatchObject({ count: 1, taskIds: ["a"] });
  });
  it("does not flag a duration at or under the threshold", () => {
    const tasksById = { a: task("a", { duration_min: DEFAULT_THRESHOLDS.longDurationDays * DAY_MIN }) };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "longDurations")).toMatchObject({ count: 0 });
  });
});

describe("missingStatusDate", () => {
  it("flags a missing status date", () => {
    const results = runQualityChecks({ tasksById: {}, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "missingStatusDate")).toMatchObject({ count: 1 });
  });
  it("does not flag when a status date is set", () => {
    const results = runQualityChecks({ tasksById: {}, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: "2026-01-05T00:00:00", dayMinutes: DAY_MIN });
    expect(find(results, "missingStatusDate")).toMatchObject({ count: 0 });
  });
});

describe("actualsAfterStatusDate", () => {
  it("flags an actual date after the status date", () => {
    const tasksById = { a: task("a", { actual_start: "2026-01-10T08:00:00" }) };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: "2026-01-05T00:00:00", dayMinutes: DAY_MIN });
    expect(find(results, "actualsAfterStatusDate")).toMatchObject({ count: 1, taskIds: ["a"] });
  });
  it("does not flag an actual date on or before the status date", () => {
    const tasksById = { a: task("a", { actual_start: "2026-01-04T08:00:00" }) };
    const results = runQualityChecks({ tasksById, links: [], computedById: {}, isSummary: noSummaries, statusDateIso: "2026-01-05T00:00:00", dayMinutes: DAY_MIN });
    expect(find(results, "actualsAfterStatusDate")).toMatchObject({ count: 0 });
  });
});

describe("outOfSequenceProgress", () => {
  it("flags a successor started before its FS predecessor finished", () => {
    const tasksById = { a: task("a", { actual_finish: null }), b: task("b", { actual_start: "2026-01-05T08:00:00" }) };
    const links = [link("a", "b")];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "outOfSequenceProgress")).toMatchObject({ count: 1, taskIds: ["b"] });
  });
  it("does not flag when the predecessor already finished", () => {
    const tasksById = { a: task("a", { actual_finish: "2026-01-04T17:00:00" }), b: task("b", { actual_start: "2026-01-05T08:00:00" }) };
    const links = [link("a", "b")];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "outOfSequenceProgress")).toMatchObject({ count: 0 });
  });
  it("does not flag a non-FS link", () => {
    const tasksById = { a: task("a", { actual_finish: null }), b: task("b", { actual_start: "2026-01-05T08:00:00" }) };
    const links = [link("a", "b", { type: "SS" })];
    const results = runQualityChecks({ tasksById, links, computedById: {}, isSummary: noSummaries, statusDateIso: null, dayMinutes: DAY_MIN });
    expect(find(results, "outOfSequenceProgress")).toMatchObject({ count: 0 });
  });
});
