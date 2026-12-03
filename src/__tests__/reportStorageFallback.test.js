import { describe, it, expect, vi } from "vitest";

// In-memory stand-in for a Supabase project that has NOT run 0022: the
// project_reports table and report-images bucket don't exist, projects.extra does.
const projects = { p1: { extra: { key_risks: [{ id: "r", item: "keep me" }] } } };

function builder(table) {
  const state = { table, op: "select", filters: {}, payload: null, cols: "*" };
  const exec = () => {
    if (table === "project_reports") {
      return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.project_reports' in the schema cache" } };
    }
    const row = projects[state.filters.id];
    if (!row) return { data: null, error: { message: "not found" } };
    if (state.op === "update") {
      Object.assign(row, state.payload);
      return { data: [{ id: state.filters.id }], error: null };
    }
    // Mirrors PostgREST's `alias:extra->key` JSON-path selects.
    const paths = [...String(state.cols).matchAll(/(\w+):extra->(\w+)/g)];
    if (paths.length) return { data: Object.fromEntries(paths.map(([, alias, key]) => [alias, structuredClone(row.extra?.[key] ?? null)])), error: null };
    return { data: { extra: structuredClone(row.extra) }, error: null };
  };
  const b = {
    select: (cols) => { if (state.op === "select" && cols) state.cols = cols; return b; },
    eq: (col, val) => { state.filters[col] = val; return b; },
    order: () => b,
    update: (payload) => { state.op = "update"; state.payload = payload; return b; },
    single: () => Promise.resolve(exec()),
    then: (res, rej) => Promise.resolve(exec()).then(res, rej),
  };
  return b;
}

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (t) => builder(t),
    // 0024 not run either: the client must fall back to read-modify-write.
    rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.patch_project_extra" } }),
    storage: { from: () => ({ upload: async () => ({ error: { message: "Bucket not found" } }) }) },
  },
}));

describe("report storage without migration 0022", () => {
  it("falls back to projects.extra for reports and inline data URLs for images", async () => {
    const db = await import("../db.js");

    expect(await db.listProjectReports("p1")).toEqual([]);
    expect(db.reportStorageMode()).toBe("extra");

    const r = await db.insertProjectReport("p1", "psr", "2026-11-01", { highlights: "a" });
    await expect(db.insertProjectReport("p1", "psr", "2026-11-01", {})).rejects.toThrow(/already exists/);
    await db.insertProjectReport("p1", "psr", "2026-12-01", { highlights: "b" });

    await db.updateProjectReport(r.id, { content: { highlights: "edited" }, status: "issued" });
    const list = await db.listProjectReports("p1");
    expect(list.map((x) => x.period)).toEqual(["2026-12-01", "2026-11-01"]);
    expect(list[1]).toMatchObject({ status: "issued", content: { highlights: "edited" } });

    // Other extra keys survive report writes.
    expect(projects.p1.extra.key_risks[0].item).toBe("keep me");

    const path = await db.uploadReportImage("p1", new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
    expect(path.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(await db.signReportImages([path])).toEqual({ [path]: path });
    const back = await db.downloadReportImage(path);
    expect([...new Uint8Array(await back.arrayBuffer())]).toEqual([1, 2, 3]);

    await db.deleteProjectReport(list[0].id);
    expect((await db.listProjectReports("p1")).map((x) => x.period)).toEqual(["2026-11-01"]);
  });
});
