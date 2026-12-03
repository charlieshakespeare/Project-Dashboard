/**
 * Pure domain model, metadata, filtering, sorting, and validation helpers for
 * the product-wide Feedback board. Zero React or Supabase dependencies.
 */

export const FEEDBACK_CATEGORIES = {
  feature:     { key: "feature",     label: "Feature idea", short: "Feature",     fg: "#3F6B16", bg: "#EAF6DA" },
  improvement: { key: "improvement", label: "Improvement",  short: "Improvement", fg: "#1D4ED8", bg: "#EFF6FF" },
  bug:         { key: "bug",         label: "Bug report",   short: "Bug",         fg: "#C81E1E", bg: "#FDECEC" },
  question:    { key: "question",    label: "Question",     short: "Question",    fg: "#4B5563", bg: "#F3F4F6" },
};

export const FEEDBACK_CATEGORY_ORDER = ["feature", "improvement", "bug", "question"];

export const FEEDBACK_AREAS = {
  general:       { key: "general",       label: "General / Whole app" },
  overview:      { key: "overview",      label: "Overview" },
  actions:       { key: "actions",       label: "Actions" },
  schedule:      { key: "schedule",      label: "Schedule" },
  risks:         { key: "risks",         label: "Risks" },
  registers:     { key: "registers",     label: "Registers" },
  reports:       { key: "reports",       label: "Reports" },
  calendar:      { key: "calendar",      label: "Calendar" },
  team_contacts: { key: "team_contacts", label: "Team & Contacts" },
};

export const FEEDBACK_AREA_ORDER = [
  "general",
  "overview",
  "actions",
  "schedule",
  "risks",
  "registers",
  "reports",
  "calendar",
  "team_contacts",
];

export const FEEDBACK_STATUSES = {
  new:          { key: "new",          label: "New",          fg: "#4B5563", bg: "#F3F4F6", dot: "#9CA3AF" },
  under_review: { key: "under_review", label: "Under review", fg: "#B45309", bg: "#FEF3E2", dot: "#F59E0B" },
  planned:      { key: "planned",      label: "Planned",      fg: "#1D4ED8", bg: "#EFF6FF", dot: "#3B82F6" },
  in_progress:  { key: "in_progress",  label: "In progress",  fg: "#6D28D9", bg: "#F5F3FF", dot: "#8B5CF6" },
  shipped:      { key: "shipped",      label: "Shipped",      fg: "#3F6B16", bg: "#EAF6DA", dot: "#92D050" },
  declined:     { key: "declined",     label: "Not planned",  fg: "#6B7280", bg: "#F9FAFB", dot: "#D1D5DB" },
};

export const FEEDBACK_STATUS_ORDER = [
  "new",
  "under_review",
  "planned",
  "in_progress",
  "shipped",
  "declined",
];

export const ROADMAP_STATUSES = ["under_review", "planned", "in_progress", "shipped"];

export const FEEDBACK_SORTS = [
  { key: "top", label: "Top voted" },
  { key: "newest", label: "Newest" },
  { key: "discussed", label: "Most discussed" },
];

const MAX_TITLE_LEN = 160;
const MAX_DESCRIPTION_LEN = 4000;

/** Normalize a snake_case DB row (or partial row) plus vote/comment counts into camelCase. */
export function normalizeFeedbackItem(row, votes = [], commentCount = 0, currentUserId = null) {
  const voteList = Array.isArray(votes) ? votes : [];
  const voteCount = typeof row.voteCount === "number" ? row.voteCount : voteList.length;
  const hasVoted = typeof row.hasVoted === "boolean"
    ? row.hasVoted
    : Boolean(currentUserId && voteList.some((v) => (v.user_id ?? v.userId) === currentUserId));

  return {
    id: row.id,
    title: row.title ?? "",
    description: row.description ?? "",
    category: FEEDBACK_CATEGORIES[row.category] ? row.category : "feature",
    area: FEEDBACK_AREAS[row.area] ? row.area : "general",
    status: FEEDBACK_STATUSES[row.status] ? row.status : "new",
    statusNote: row.status_note ?? row.statusNote ?? "",
    statusUpdatedBy: row.status_updated_by ?? row.statusUpdatedBy ?? null,
    statusUpdatedByName: row.status_updated_by_name ?? row.statusUpdatedByName ?? "",
    statusUpdatedAt: row.status_updated_at ?? row.statusUpdatedAt ?? null,
    screenshotPath: row.screenshot_path ?? row.screenshotPath ?? null,
    sourceProgramId: row.source_program_id ?? row.sourceProgramId ?? null,
    sourceProgramName: row.source_program_name ?? row.sourceProgramName ?? "",
    authorId: row.author_id ?? row.authorId ?? null,
    authorName: row.author_name ?? row.authorName ?? "",
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    voteCount,
    hasVoted,
    commentCount: typeof row.commentCount === "number" ? row.commentCount : Number(commentCount) || 0,
  };
}

/** Optimistically flip vote state and adjust voteCount for one item (clamped >= 0). */
export function applyVoteToggle(items, itemId, nextVoted) {
  return items.map((item) => {
    if (item.id !== itemId) return item;
    if (Boolean(item.hasVoted) === Boolean(nextVoted)) return item;
    const delta = nextVoted ? 1 : -1;
    return {
      ...item,
      hasVoted: Boolean(nextVoted),
      voteCount: Math.max(0, (item.voteCount ?? 0) + delta),
    };
  });
}

function compareDescIso(a, b) {
  const ta = a ? Date.parse(a) || 0 : 0;
  const tb = b ? Date.parse(b) || 0 : 0;
  return tb - ta;
}

function sortFeedbackItems(list, sort = "top") {
  const copy = [...list];
  copy.sort((a, b) => {
    if (sort === "newest") {
      return compareDescIso(a.createdAt, b.createdAt);
    }
    if (sort === "discussed") {
      const cd = (b.commentCount ?? 0) - (a.commentCount ?? 0);
      if (cd !== 0) return cd;
      const vd = (b.voteCount ?? 0) - (a.voteCount ?? 0);
      if (vd !== 0) return vd;
      return compareDescIso(a.createdAt, b.createdAt);
    }
    // "top" (default)
    const vd = (b.voteCount ?? 0) - (a.voteCount ?? 0);
    if (vd !== 0) return vd;
    return compareDescIso(a.createdAt, b.createdAt);
  });
  return copy;
}

/** Filter and sort feedback items for Board or Roadmap consumption. */
export function filterAndSortFeedback(
  items,
  { query = "", category = "all", area = "all", status = "all", onlyMine = false, sort = "top", currentUserId = null } = {},
) {
  const q = String(query ?? "").trim().toLowerCase();
  const filtered = (items ?? []).filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (area !== "all" && item.area !== area) return false;
    if (status !== "all" && item.status !== status) return false;
    if (onlyMine && (!currentUserId || item.authorId !== currentUserId)) return false;
    if (q) {
      const haystack = [
        item.title,
        item.description,
        item.statusNote,
        item.authorName,
        item.sourceProgramName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
  return sortFeedbackItems(filtered, sort);
}

/** Group items into the 4 roadmap columns, each sorted by votes then recency. */
export function groupForRoadmap(items) {
  const groups = {
    under_review: [],
    planned: [],
    in_progress: [],
    shipped: [],
  };
  for (const item of items ?? []) {
    if (groups[item.status]) groups[item.status].push(item);
  }
  for (const key of ROADMAP_STATUSES) {
    groups[key] = sortFeedbackItems(groups[key], "top");
  }
  return groups;
}

/** Summarize board counts for header KPI pills. */
export function summarizeFeedback(items, currentUserId = null) {
  const summary = {
    total: 0,
    open: 0,
    underReview: 0,
    planned: 0,
    inProgress: 0,
    shipped: 0,
    mySubmissions: 0,
  };
  for (const item of items ?? []) {
    summary.total += 1;
    if (item.status !== "shipped" && item.status !== "declined") summary.open += 1;
    if (item.status === "under_review") summary.underReview += 1;
    else if (item.status === "planned") summary.planned += 1;
    else if (item.status === "in_progress") summary.inProgress += 1;
    else if (item.status === "shipped") summary.shipped += 1;
    if (currentUserId && item.authorId === currentUserId) summary.mySubmissions += 1;
  }
  return summary;
}

/** Validate and normalize a new/edited feedback draft. */
export function validateFeedbackDraft({ title = "", description = "", category = "feature", area = "general" } = {}) {
  const cleanTitle = String(title ?? "").trim();
  const cleanDescription = String(description ?? "").trim();
  if (!cleanTitle) {
    return { valid: false, error: "Please enter a short summary title.", value: null };
  }
  if (cleanTitle.length > MAX_TITLE_LEN) {
    return { valid: false, error: `Title must be ${MAX_TITLE_LEN} characters or fewer.`, value: null };
  }
  if (cleanDescription.length > MAX_DESCRIPTION_LEN) {
    return { valid: false, error: `Details must be ${MAX_DESCRIPTION_LEN} characters or fewer.`, value: null };
  }
  const safeCategory = FEEDBACK_CATEGORIES[category] ? category : "feature";
  const safeArea = FEEDBACK_AREAS[area] ? area : "general";
  return {
    valid: true,
    error: "",
    value: {
      title: cleanTitle,
      description: cleanDescription,
      category: safeCategory,
      area: safeArea,
    },
  };
}

/** Format an ISO timestamp as a concise relative string ("Just now", "5m ago", "2h ago", "3d ago", or "12 Nov"). */
export function formatRelativeDate(iso, nowMs = Date.now()) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(nowMs).getFullYear();
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
