import { describe, it, expect } from "vitest";
import {
  normalizeFeedbackItem,
  applyVoteToggle,
  filterAndSortFeedback,
  groupForRoadmap,
  summarizeFeedback,
  validateFeedbackDraft,
  formatRelativeDate,
} from "../feedback/feedbackModel.js";

describe("feedbackModel", () => {
  const sampleRows = [
    {
      id: "f1",
      title: "Export schedule to Excel",
      description: "Need an xlsx button on the schedule toolbar",
      category: "feature",
      area: "schedule",
      status: "planned",
      status_note: "Targeted for next sprint",
      source_program_name: "WDRC Capital Works",
      author_id: "u1",
      author_name: "alice@example.com",
      created_at: "2026-12-01T10:00:00Z",
      votes: [{ user_id: "u1" }, { user_id: "u2" }, { user_id: "u3" }],
      commentCount: 2,
    },
    {
      id: "f2",
      title: "PDF chart overlaps footer",
      description: "Monthly PSR chart clips slightly on page 2",
      category: "bug",
      area: "reports",
      status: "in_progress",
      status_note: "",
      source_program_name: "MNH Program",
      author_id: "u2",
      author_name: "bob@example.com",
      created_at: "2026-12-03T08:00:00Z",
      votes: [{ user_id: "u2" }],
      commentCount: 5,
    },
    {
      id: "f3",
      title: "Dark mode for overview",
      description: "Optional dark theme",
      category: "improvement",
      area: "overview",
      status: "new",
      status_note: "",
      author_id: "u1",
      author_name: "alice@example.com",
      created_at: "2026-12-02T12:00:00Z",
      votes: [],
      commentCount: 0,
    },
    {
      id: "f4",
      title: "Keyboard shortcut for actions",
      description: "Press N to add action",
      category: "feature",
      area: "actions",
      status: "shipped",
      status_note: "Released in v1.4",
      author_id: "u3",
      author_name: "carol@example.com",
      created_at: "2026-11-28T09:00:00Z",
      votes: [{ user_id: "u1" }, { user_id: "u3" }],
      commentCount: 1,
    },
    {
      id: "f5",
      title: "Why are archived projects hidden?",
      description: "Question on share link behavior",
      category: "question",
      area: "general",
      status: "under_review",
      status_note: "",
      author_id: "u4",
      author_name: "dave@example.com",
      created_at: "2026-12-03T11:00:00Z",
      votes: [{ user_id: "u4" }, { user_id: "u2" }],
      commentCount: 1,
    },
  ];

  const items = sampleRows.map((r) =>
    normalizeFeedbackItem(r, r.votes, r.commentCount, "u1"),
  );

  it("normalizes snake_case rows and detects user vote", () => {
    const f1 = items[0];
    expect(f1).toMatchObject({
      id: "f1",
      title: "Export schedule to Excel",
      category: "feature",
      area: "schedule",
      status: "planned",
      statusNote: "Targeted for next sprint",
      sourceProgramName: "WDRC Capital Works",
      authorId: "u1",
      authorName: "alice@example.com",
      voteCount: 3,
      hasVoted: true,
      commentCount: 2,
    });
    expect(items[1].hasVoted).toBe(false);
    expect(items[1].voteCount).toBe(1);

    const fallback = normalizeFeedbackItem({ id: "x", title: "Test", category: "unknown", area: "unknown", status: "unknown" });
    expect(fallback.category).toBe("feature");
    expect(fallback.area).toBe("general");
    expect(fallback.status).toBe("new");
  });

  it("toggles votes optimistically and clamps at zero", () => {
    const upvoted = applyVoteToggle(items, "f3", true);
    expect(upvoted.find((i) => i.id === "f3")).toMatchObject({ hasVoted: true, voteCount: 1 });

    // Toggling off an already-unvoted item is a no-op; toggling off voted decrements
    const unchanged = applyVoteToggle(items, "f3", false);
    expect(unchanged.find((i) => i.id === "f3")).toMatchObject({ hasVoted: false, voteCount: 0 });

    const zeroClamped = applyVoteToggle([{ id: "z", hasVoted: true, voteCount: 0 }], "z", false);
    expect(zeroClamped[0]).toMatchObject({ hasVoted: false, voteCount: 0 });
  });

  it("filters by query, category, area, status, and onlyMine, and sorts by top/newest/discussed", () => {
    expect(filterAndSortFeedback(items, { sort: "top" }).map((i) => i.id)).toEqual([
      "f1", // 3 votes
      "f5", // 2 votes, newer
      "f4", // 2 votes, older
      "f2", // 1 vote
      "f3", // 0 votes
    ]);

    expect(filterAndSortFeedback(items, { sort: "newest" }).map((i) => i.id)).toEqual([
      "f5",
      "f2",
      "f3",
      "f1",
      "f4",
    ]);

    expect(filterAndSortFeedback(items, { sort: "discussed" }).map((i) => i.id)).toEqual([
      "f2", // 5 comments
      "f1", // 2 comments
      "f5", // 1 comment, 2 votes, newer
      "f4", // 1 comment, 2 votes, older
      "f3", // 0 comments
    ]);

    expect(filterAndSortFeedback(items, { query: "wdrc" }).map((i) => i.id)).toEqual(["f1"]);
    expect(filterAndSortFeedback(items, { query: "v1.4" }).map((i) => i.id)).toEqual(["f4"]);
    expect(filterAndSortFeedback(items, { category: "bug" }).map((i) => i.id)).toEqual(["f2"]);
    expect(filterAndSortFeedback(items, { area: "actions" }).map((i) => i.id)).toEqual(["f4"]);
    expect(filterAndSortFeedback(items, { status: "new" }).map((i) => i.id)).toEqual(["f3"]);
    expect(filterAndSortFeedback(items, { onlyMine: true, currentUserId: "u1" }).map((i) => i.id)).toEqual(["f1", "f3"]);
  });

  it("groups items for the 4-column roadmap view", () => {
    const groups = groupForRoadmap(items);
    expect(groups.under_review.map((i) => i.id)).toEqual(["f5"]);
    expect(groups.planned.map((i) => i.id)).toEqual(["f1"]);
    expect(groups.in_progress.map((i) => i.id)).toEqual(["f2"]);
    expect(groups.shipped.map((i) => i.id)).toEqual(["f4"]);
  });

  it("summarizes counts accurately", () => {
    expect(summarizeFeedback(items, "u1")).toEqual({
      total: 5,
      open: 4, // excludes shipped f4
      underReview: 1,
      planned: 1,
      inProgress: 1,
      shipped: 1,
      mySubmissions: 2,
    });
  });

  it("validates feedback drafts", () => {
    expect(validateFeedbackDraft({ title: "   " }).valid).toBe(false);
    expect(validateFeedbackDraft({ title: "x".repeat(161) }).valid).toBe(false);
    expect(validateFeedbackDraft({ title: "Ok", description: "y".repeat(4001) }).valid).toBe(false);

    const res = validateFeedbackDraft({
      title: "  Add CSV export  ",
      description: "  For registers  ",
      category: "invalid",
      area: "registers",
    });
    expect(res).toEqual({
      valid: true,
      error: "",
      value: {
        title: "Add CSV export",
        description: "For registers",
        category: "feature",
        area: "registers",
      },
    });
  });

  it("formats relative dates concisely", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(formatRelativeDate("2026-12-03T11:59:30Z", now)).toBe("Just now");
    expect(formatRelativeDate("2026-12-03T11:55:00Z", now)).toBe("5m ago");
    expect(formatRelativeDate("2026-12-03T10:00:00Z", now)).toBe("2h ago");
    expect(formatRelativeDate("2026-11-30T12:00:00Z", now)).toBe("3d ago");
    expect(formatRelativeDate("bad-date", now)).toBe("");
  });
});
