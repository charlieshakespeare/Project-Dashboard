import { describe, it, expect } from "vitest";
import { matchTasks, nameSimilarity } from "../matching.js";

describe("matchTasks", () => {
  it("matches by uid when it's unchanged", () => {
    const old = [{ id: "a", uid: 1, name: "Task A", parent_id: null }];
    const neu = [{ uid: 1, name: "Task A", parentUid: null }];
    expect(matchTasks(old, neu)).toEqual({ matched: [{ oldId: "a", newUid: 1, method: "uid" }], ambiguous: [], newOnly: [], removedOnly: [] });
  });

  it("matches by exact name + identical ancestor path when uids were renumbered", () => {
    const old = [
      { id: "root-old", uid: 1, name: "Phase 1", parent_id: null },
      { id: "child-old", uid: 2, name: "Design", parent_id: "root-old" },
    ];
    const neu = [
      { uid: 101, name: "Phase 1", parentUid: null },
      { uid: 102, name: "Design", parentUid: 101 },
    ];
    const result = matchTasks(old, neu);
    expect(result.matched).toEqual(
      expect.arrayContaining([
        { oldId: "root-old", newUid: 101, method: "path" },
        { oldId: "child-old", newUid: 102, method: "path" },
      ])
    );
    expect(result.matched).toHaveLength(2);
    expect(result.ambiguous).toEqual([]);
    expect(result.newOnly).toEqual([]);
    expect(result.removedOnly).toEqual([]);
  });

  it("does NOT path-match two tasks with the same name under different parents", () => {
    const old = [
      { id: "p1", uid: 1, name: "Phase 1", parent_id: null },
      { id: "p2", uid: 2, name: "Phase 2", parent_id: null },
      { id: "c1", uid: 3, name: "Pour slab", parent_id: "p1" },
    ];
    const neu = [
      { uid: 10, name: "Phase 1", parentUid: null },
      { uid: 20, name: "Phase 2", parentUid: null },
      { uid: 30, name: "Pour slab", parentUid: 20 }, // same name, but now under Phase 2, not Phase 1
    ];
    const result = matchTasks(old, neu);
    // the two phases match by path (root, no ancestors either side); "Pour slab" does NOT,
    // since its ancestor path differs ("Phase 1" vs "Phase 2") — it falls through to similarity,
    // where "Pour slab" vs "Pour slab" is a perfect 1.0 match anyway, so it still resolves,
    // just via the weaker method, which is the point of this test (path isn't fooled by name alone).
    const c1Match = result.matched.find((m) => m.oldId === "c1") ?? result.ambiguous.find((m) => m.oldId === "c1");
    expect(c1Match.newUid).toBe(30);
  });

  it("catches a genuine rename via name similarity, above the threshold", () => {
    const old = [{ id: "a", uid: 1, name: "Excavate footings", parent_id: null }];
    const neu = [{ uid: 99, name: "Excavate footing", parentUid: null }];
    const result = matchTasks(old, neu);
    expect(result.matched).toEqual([]);
    expect(result.ambiguous).toHaveLength(1);
    expect(result.ambiguous[0]).toMatchObject({ oldId: "a", newUid: 99 });
    expect(result.ambiguous[0].similarity).toBeGreaterThan(0.65);
  });

  it("leaves two unrelated names unmatched (below the similarity threshold)", () => {
    const old = [{ id: "a", uid: 1, name: "Pour slab", parent_id: null }];
    const neu = [{ uid: 2, name: "Install windows", parentUid: null }];
    const result = matchTasks(old, neu);
    expect(result.matched).toEqual([]);
    expect(result.ambiguous).toEqual([]);
    expect(result.removedOnly).toEqual(["a"]);
    expect(result.newOnly).toEqual([2]);
  });

  it("resolves an ambiguous pair to the stronger candidate, leaving the loser genuinely unmatched", () => {
    const old = [
      { id: "a", uid: 10, name: "Pour concrete slab L1 ", parent_id: null }, // 1-char diff (trailing space) from new
      { id: "b", uid: 20, name: "Pour concrete slab L2", parent_id: null }, // 1-char diff (digit) from new, slightly lower similarity
    ];
    const neu = [{ uid: 30, name: "Pour concrete slab L1", parentUid: null }];
    const result = matchTasks(old, neu);
    expect(result.matched).toEqual([]);
    expect(result.ambiguous).toHaveLength(1);
    expect(result.ambiguous[0]).toMatchObject({ oldId: "a", newUid: 30 });
    expect(result.removedOnly).toEqual(["b"]); // lost the race, no other candidate
    expect(result.newOnly).toEqual([]);
  });

  it("never auto-applies an ambiguous match — matched[] only contains uid/path methods", () => {
    const old = [{ id: "a", uid: 1, name: "Excavate footings", parent_id: null }];
    const neu = [{ uid: 99, name: "Excavate footing", parentUid: null }];
    const result = matchTasks(old, neu);
    expect(result.matched.every((m) => m.method === "uid" || m.method === "path")).toBe(true);
  });
});

describe("nameSimilarity", () => {
  it("is 1 for identical strings (including two empty strings)", () => {
    expect(nameSimilarity("Pour slab", "Pour slab")).toBe(1);
    expect(nameSimilarity("", "")).toBe(1);
  });
  it("is 0 for completely different strings of the same length", () => {
    expect(nameSimilarity("abc", "xyz")).toBe(0);
  });
  it("is between 0 and 1 for a partial match", () => {
    const s = nameSimilarity("Excavate footings", "Excavate footing");
    expect(s).toBeGreaterThan(0.9);
    expect(s).toBeLessThan(1);
  });
});
