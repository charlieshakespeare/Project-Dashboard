import { describe, it, expect, vi, beforeEach } from "vitest";

const state = {
  missingTables: false,
  items: [],
  votes: [],
  comments: [],
  storageUploadFails: false,
  signedUrls: {},
};

function makeQuery(table) {
  const q = {
    table,
    op: "select",
    filters: {},
    payload: null,
    orderCol: null,
    orderAsc: true,
    wantSingle: false,
  };

  const getRows = () => {
    if (table === "feedback_items") return state.items;
    if (table === "feedback_votes") return state.votes;
    if (table === "feedback_comments") return state.comments;
    return [];
  };

  const setRows = (next) => {
    if (table === "feedback_items") state.items = next;
    else if (table === "feedback_votes") state.votes = next;
    else if (table === "feedback_comments") state.comments = next;
  };

  const matchFilters = (row) =>
    Object.entries(q.filters).every(([k, v]) => row[k] === v);

  const exec = () => {
    if (state.missingTables) {
      return {
        data: null,
        error: {
          code: "PGRST205",
          message: `Could not find the table 'public.${table}' in the schema cache`,
        },
      };
    }

    if (q.op === "select") {
      let rows = getRows().filter(matchFilters).map((r) => ({ ...r }));
      if (q.orderCol) {
        rows.sort((a, b) => {
          const av = String(a[q.orderCol] ?? "");
          const bv = String(b[q.orderCol] ?? "");
          return q.orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (q.wantSingle) {
        return rows[0]
          ? { data: rows[0], error: null }
          : { data: null, error: { message: "not found" } };
      }
      return { data: rows, error: null };
    }

    if (q.op === "insert") {
      if (table === "feedback_votes") {
        const dup = state.votes.some(
          (v) => v.item_id === q.payload.item_id && v.user_id === q.payload.user_id,
        );
        if (dup) return { data: null, error: { code: "23505", message: "duplicate key" } };
      }
      const row = {
        id: q.payload.id ?? `id-${Math.random().toString(36).slice(2, 8)}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        status: "new",
        status_note: "",
        ...q.payload,
      };
      setRows([...getRows(), row]);
      return q.wantSingle
        ? { data: { ...row }, error: null }
        : { data: [{ ...row }], error: null };
    }

    if (q.op === "update") {
      const updated = [];
      setRows(
        getRows().map((r) => {
          if (!matchFilters(r)) return r;
          const next = { ...r, ...q.payload, updated_at: new Date().toISOString() };
          updated.push({ ...next });
          return next;
        }),
      );
      return { data: updated, error: null };
    }

    if (q.op === "delete") {
      const deleted = [];
      setRows(
        getRows().filter((r) => {
          if (matchFilters(r)) {
            deleted.push({ ...r });
            return false;
          }
          return true;
        }),
      );
      return { data: deleted, error: null };
    }

    return { data: [], error: null };
  };

  const b = {
    select: () => b,
    eq: (col, val) => { q.filters[col] = val; return b; },
    order: (col, opts) => { q.orderCol = col; q.orderAsc = opts?.ascending !== false; return b; },
    insert: (payload) => { q.op = "insert"; q.payload = payload; return b; },
    update: (payload) => { q.op = "update"; q.payload = payload; return b; },
    delete: () => { q.op = "delete"; return b; },
    single: () => { q.wantSingle = true; return Promise.resolve(exec()); },
    then: (res, rej) => Promise.resolve(exec()).then(res, rej),
  };
  return b;
}

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (table) => makeQuery(table),
    storage: {
      from: () => ({
        upload: async (path) => {
          if (state.storageUploadFails) return { error: { message: "Bucket not found" } };
          state.signedUrls[path] = `https://signed.example/${path}`;
          return { error: null };
        },
        createSignedUrls: async (paths) => ({
          data: paths.map((p) => ({ path: p, signedUrl: state.signedUrls[p] ?? `https://signed.example/${p}` })),
          error: null,
        }),
        remove: async () => ({ error: null }),
      }),
    },
  },
}));

describe("feedback db operations", () => {
  beforeEach(() => {
    state.missingTables = false;
    state.items = [];
    state.votes = [];
    state.comments = [];
    state.storageUploadFails = false;
    state.signedUrls = {};
  });

  it("detects missing migration tables gracefully", async () => {
    const db = await import("../db.js");
    state.missingTables = true;
    const res = await db.loadFeedbackBoard("u1");
    expect(res).toEqual({ migrationMissing: true, items: [] });
  });

  it("supports creating, voting, updating, commenting, and deleting feedback", async () => {
    const db = await import("../db.js");

    const created = await db.createFeedbackItem({
      title: "Add bulk export",
      description: "Export all projects at once",
      category: "feature",
      area: "reports",
      sourceProgramId: "prog-1",
      sourceProgramName: "WDRC",
      authorId: "u1",
      authorName: "alice@example.com",
    });

    expect(created).toMatchObject({
      title: "Add bulk export",
      voteCount: 1,
      hasVoted: true,
      commentCount: 0,
      sourceProgramName: "WDRC",
    });

    // Second user votes
    await db.toggleFeedbackVote(created.id, "u2", false);
    const afterVote = await db.loadFeedbackBoard("u2");
    expect(afterVote.migrationMissing).toBe(false);
    expect(afterVote.items[0]).toMatchObject({ voteCount: 2, hasVoted: true });

    // Remove vote
    await db.toggleFeedbackVote(created.id, "u2", true);
    const afterUnvote = await db.loadFeedbackBoard("u2");
    expect(afterUnvote.items[0]).toMatchObject({ voteCount: 1, hasVoted: false });

    // Triage update
    const updated = await db.updateFeedbackItem(created.id, {
      status: "planned",
      statusNote: "Scheduled for Q1",
      statusUpdatedBy: "admin-1",
      statusUpdatedByName: "lead@example.com",
      statusUpdatedAt: "2026-12-03T12:00:00Z",
    });
    expect(updated).toMatchObject({
      status: "planned",
      statusNote: "Scheduled for Q1",
      statusUpdatedByName: "lead@example.com",
    });

    // Comments CRUD
    const c1 = await db.addFeedbackComment({
      itemId: created.id,
      body: "Great idea!",
      isOfficial: true,
      authorId: "admin-1",
      authorName: "lead@example.com",
    });
    expect(c1.isOfficial).toBe(true);

    const listedComments = await db.listFeedbackComments(created.id);
    expect(listedComments).toHaveLength(1);
    expect(listedComments[0].body).toBe("Great idea!");

    const boardWithComment = await db.loadFeedbackBoard("u1");
    expect(boardWithComment.items[0].commentCount).toBe(1);

    await db.deleteFeedbackComment(c1.id);
    expect(await db.listFeedbackComments(created.id)).toEqual([]);

    await db.deleteFeedbackItem(created.id);
    expect((await db.loadFeedbackBoard("u1")).items).toEqual([]);
  });

  it("uploads screenshots to storage and falls back to inline data URL when bucket is unavailable", async () => {
    const db = await import("../db.js");
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });

    const storedPath = await db.uploadFeedbackImage("u1", blob);
    expect(storedPath.startsWith("u1/")).toBe(true);
    const signed = await db.signFeedbackImages([storedPath]);
    expect(signed[storedPath]).toBe(`https://signed.example/${storedPath}`);

    state.storageUploadFails = true;
    const inlinePath = await db.uploadFeedbackImage("u1", blob);
    expect(inlinePath.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(await db.signFeedbackImages([inlinePath])).toEqual({ [inlinePath]: inlinePath });
  });
});
