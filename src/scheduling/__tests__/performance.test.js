import { describe, it, expect } from "vitest";
import { computeSchedule } from "../engine.js";

// 5,000 tasks in a shallow chain-of-chains (10 lanes of 500 tasks each, FS
// linked within a lane), plus 10,000 links total by adding a second,
// cross-lane FS link every other task — exercises both the topological sort
// and the forward/backward pass at the brief's stated scale.
function buildNetwork(taskCount, linkCount) {
  const lanes = 10;
  const perLane = taskCount / lanes;
  const tasks = [];
  const links = [];
  for (let lane = 0; lane < lanes; lane++) {
    for (let i = 0; i < perLane; i++) {
      const id = `t-${lane}-${i}`;
      tasks.push({ id, durationMin: 60 + (i % 5) * 60 });
      if (i > 0) links.push({ predId: `t-${lane}-${i - 1}`, succId: id, type: "FS", lagMin: 0 });
    }
  }
  // Cross-lane links to pad out to the target link count without introducing a cycle.
  let added = links.length;
  outer: for (let lane = 0; lane < lanes - 1; lane++) {
    for (let i = 1; i < perLane; i++) {
      if (added >= linkCount) break outer;
      links.push({ predId: `t-${lane}-${i}`, succId: `t-${lane + 1}-${i}`, type: "FS", lagMin: 0 });
      added++;
    }
  }
  return { tasks, links };
}

describe("performance", () => {
  it("schedules 5,000 tasks / 10,000 links in well under 300ms", () => {
    const { tasks, links } = buildNetwork(5000, 10000);
    const start = performance.now();
    const { warnings } = computeSchedule({
      projectStart: "2026-01-05T08:00:00",
      tasks,
      links,
    });
    const elapsed = performance.now() - start;
    expect(warnings.some((w) => w.type === "cycle")).toBe(false);
    // eslint-disable-next-line no-console
    console.log(`[performance.test.js] computeSchedule(5000 tasks, ${links.length} links): ${elapsed.toFixed(1)}ms`);
    expect(elapsed).toBeLessThan(300);
  });
});
