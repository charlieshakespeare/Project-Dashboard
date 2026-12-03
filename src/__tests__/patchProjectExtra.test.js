import { describe, it, expect, vi, beforeEach } from "vitest";

// Supabase project that HAS run 0024: extra keys are merged by the
// patch_project_extra RPC, so the client never reads or re-sends the whole blob.
const calls = [];
let rpcResult = { data: "p1", error: null };

vi.mock("../supabaseClient", () => ({
  supabase: {
    rpc: async (fn, args) => { calls.push({ rpc: fn, args }); return rpcResult; },
    from: (table) => {
      const b = {
        select: (cols) => { calls.push({ table, select: cols }); return b; },
        update: (row) => { calls.push({ table, update: row }); return b; },
        eq: () => b,
        then: (res) => Promise.resolve({ data: [{ id: "p1" }], error: null }).then(res),
      };
      return b;
    },
  },
}));

beforeEach(() => { calls.length = 0; rpcResult = { data: "p1", error: null }; });

describe("project extra saves (0024)", () => {
  it("sends only the changed keys through the RPC and never reads extra", async () => {
    const db = await import("../db.js");
    await db.upsertProject("p1", { keyRisks: [{ id: "r", item: "x" }], name: "Pool" });
    expect(calls.find((c) => c.rpc)).toEqual({
      rpc: "patch_project_extra",
      args: { p_project: "p1", p_patch: { key_risks: [{ id: "r", item: "x" }] } },
    });
    expect(calls.some((c) => c.select === "extra")).toBe(false);
    // Regular columns still go through a normal update, without extra.
    const upd = calls.find((c) => c.update);
    expect(upd.update).toEqual({ name: "Pool" });
  });

  it("reports a blocked save as a permission error", async () => {
    const db = await import("../db.js");
    rpcResult = { data: null, error: null };
    await expect(db.upsertProject("p1", { phases: [] })).rejects.toThrow(/blocked/);
  });
});
