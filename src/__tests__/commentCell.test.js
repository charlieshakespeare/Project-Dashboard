import { describe, it, expect } from "vitest";
import { resolveCommentCommit } from "../commentCell.js";

describe("resolveCommentCommit", () => {
  it("commits when the trimmed draft differs from the committed value", () => {
    expect(resolveCommentCommit("a new note", "old note")).toEqual({ shouldCommit: true, trimmed: "a new note" });
  });

  it("does not commit when the draft is unchanged", () => {
    expect(resolveCommentCommit("same", "same")).toEqual({ shouldCommit: false, trimmed: "same" });
  });

  it("does not commit when the only difference is surrounding whitespace", () => {
    expect(resolveCommentCommit("  same  ", "same")).toEqual({ shouldCommit: false, trimmed: "same" });
  });

  it("does not commit an empty/whitespace-only draft, even against a non-empty committed value", () => {
    expect(resolveCommentCommit("   ", "old note")).toEqual({ shouldCommit: false, trimmed: "" });
    expect(resolveCommentCommit("", "")).toEqual({ shouldCommit: false, trimmed: "" });
  });

  it("commits the first real comment (committed value starts empty)", () => {
    expect(resolveCommentCommit("first comment", "")).toEqual({ shouldCommit: true, trimmed: "first comment" });
  });

  it("treats null/undefined the same as empty string", () => {
    expect(resolveCommentCommit(null, undefined)).toEqual({ shouldCommit: false, trimmed: "" });
  });
});
