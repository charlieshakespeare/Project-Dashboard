import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Lightbulb, Plus, ChevronUp, MessageSquare, Search, X, Image as ImageIcon,
  Upload, Trash2, Pencil, Check, ShieldCheck, RotateCw, Maximize2, ExternalLink,
} from "lucide-react";
import * as db from "../db.js";
import { compressImageFile } from "../reports/psrImages.js";
import {
  FEEDBACK_AREAS,
  FEEDBACK_AREA_ORDER,
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_SORTS,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_ORDER,
  ROADMAP_STATUSES,
  applyVoteToggle,
  filterAndSortFeedback,
  formatRelativeDate,
  groupForRoadmap,
  summarizeFeedback,
  validateFeedbackDraft,
} from "./feedbackModel.js";

const ACCENT = "#92D050";

function StatusBadge({ status }) {
  const s = FEEDBACK_STATUSES[status] ?? FEEDBACK_STATUSES.new;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.6875rem] xb-head shrink-0"
      style={{ background: s.bg, color: s.fg }}
    >
      <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: s.dot }} />
      {s.label}
    </span>
  );
}

function CategoryBadge({ category }) {
  const c = FEEDBACK_CATEGORIES[category] ?? FEEDBACK_CATEGORIES.feature;
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[0.6875rem] xb-head shrink-0"
      style={{ background: c.bg, color: c.fg }}
    >
      {c.short}
    </span>
  );
}

function AreaBadge({ area }) {
  const a = FEEDBACK_AREAS[area] ?? FEEDBACK_AREAS.general;
  return (
    <span className="inline-flex items-center rounded bg-gray-100 px-1.5 py-0.5 text-[0.6875rem] text-gray-600 shrink-0">
      {a.label}
    </span>
  );
}

function VoteButton({ count, voted, busy, compact = false, onClick }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      title={voted ? "Remove vote" : "Upvote this feedback"}
      aria-pressed={voted}
      className={`flex flex-col items-center justify-center rounded-lg border transition-colors shrink-0 disabled:opacity-60 ${
        compact ? "w-11 py-1.5" : "w-13 py-2"
      } ${voted ? "border-[#92D050]" : "border-gray-200 hover:border-gray-300 bg-white hover:bg-gray-50"}`}
      style={voted ? { background: "#EAF6DA", color: "#3F6B16" } : { color: "#4B5563" }}
    >
      <ChevronUp size={compact ? 14 : 16} strokeWidth={2.4} />
      <span className={`xb-head leading-none mt-0.5 ${compact ? "text-xs" : "text-sm"}`}>
        {count ?? 0}
      </span>
    </button>
  );
}

export default function FeedbackBoard({ program, currentUser, canTriage, notify }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);

  const [viewMode, setViewMode] = useState("board"); // "board" | "roadmap"
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [areaFilter, setAreaFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [onlyMine, setOnlyMine] = useState(false);
  const [sort, setSort] = useState("top");

  const [votingIds, setVotingIds] = useState(() => new Set());
  const [signedUrls, setSignedUrls] = useState({});
  const signedUrlsRef = useRef({});
  signedUrlsRef.current = signedUrls;

  const [formModal, setFormModal] = useState(null); // null | { mode: "create" } | { mode: "edit", item }
  const [openItemId, setOpenItemId] = useState(null);

  const userId = currentUser?.id ?? null;
  const userEmail = currentUser?.email ?? "";

  const loadBoard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await db.loadFeedbackBoard(userId);
      setMigrationMissing(res.migrationMissing);
      setItems(res.items);
    } catch (e) {
      notify?.(e.message || "Couldn't load feedback.");
    } finally {
      setLoading(false);
    }
  }, [userId, notify]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  const ensureSignedUrls = useCallback(async (paths) => {
    const missing = (paths ?? []).filter((p) => p && !signedUrlsRef.current[p]);
    if (!missing.length) return {};
    try {
      const resolved = await db.signFeedbackImages(missing);
      if (Object.keys(resolved).length) {
        setSignedUrls((prev) => ({ ...prev, ...resolved }));
      }
      return resolved;
    } catch {
      return {};
    }
  }, []);

  const handleToggleVote = async (item) => {
    if (!userId || votingIds.has(item.id)) return;
    const prevVoted = Boolean(item.hasVoted);
    const nextVoted = !prevVoted;

    setVotingIds((s) => new Set(s).add(item.id));
    setItems((curr) => applyVoteToggle(curr, item.id, nextVoted));

    try {
      await db.toggleFeedbackVote(item.id, userId, prevVoted);
    } catch (e) {
      setItems((curr) => applyVoteToggle(curr, item.id, prevVoted));
      notify?.(e.message || "Couldn't update your vote.");
    } finally {
      setVotingIds((s) => {
        const next = new Set(s);
        next.delete(item.id);
        return next;
      });
    }
  };

  const summary = useMemo(() => summarizeFeedback(items, userId), [items, userId]);

  const boardItems = useMemo(
    () =>
      filterAndSortFeedback(items, {
        query,
        category: categoryFilter,
        area: areaFilter,
        status: statusFilter,
        onlyMine,
        sort,
        currentUserId: userId,
      }),
    [items, query, categoryFilter, areaFilter, statusFilter, onlyMine, sort, userId],
  );

  const roadmapGroups = useMemo(() => {
    const filtered = filterAndSortFeedback(items, {
      query,
      category: categoryFilter,
      area: areaFilter,
      status: "all",
      onlyMine,
      sort: "top",
      currentUserId: userId,
    });
    return groupForRoadmap(filtered);
  }, [items, query, categoryFilter, areaFilter, onlyMine, userId]);

  const newItemsCount = useMemo(
    () => items.filter((item) => item.status === "new").length,
    [items],
  );

  const hasActiveFilters = Boolean(
    query.trim()
    || categoryFilter !== "all"
    || areaFilter !== "all"
    || (viewMode === "board" && statusFilter !== "all")
    || onlyMine,
  );

  const clearFilters = () => {
    setQuery("");
    setCategoryFilter("all");
    setAreaFilter("all");
    setStatusFilter("all");
    setOnlyMine(false);
  };

  const openItem = useMemo(
    () => items.find((i) => i.id === openItemId) ?? null,
    [items, openItemId],
  );

  const kpiPills = [
    { key: "all", label: "All", count: summary.total },
    { key: "planned", label: "Planned", count: summary.planned },
    { key: "in_progress", label: "In progress", count: summary.inProgress },
    { key: "shipped", label: "Shipped", count: summary.shipped },
  ];

  const handleKpiClick = (key) => {
    setViewMode("board");
    setStatusFilter((curr) => (curr === key ? "all" : key));
  };

  return (
    <div className="w-full">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h1 className="xb-head text-lg text-black flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg" style={{ background: "#EAF6DA", color: "#3F6B16" }}>
              <Lightbulb size="1rem" />
            </span>
            Product feedback
          </h1>
          <p className="mt-1 text-xs text-gray-500">
            Shared across all programs â€” suggest features, report bugs, vote on priorities, and shape what ships next.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-gray-200 bg-white overflow-hidden text-xs">
            {[
              { key: "board", label: "Board" },
              { key: "roadmap", label: "Roadmap" },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setViewMode(tab.key)}
                className={`px-3 py-1.5 xb-head transition-colors ${
                  viewMode === tab.key ? "text-black!" : "text-gray-500! hover:bg-gray-50"
                }`}
                style={viewMode === tab.key ? { background: ACCENT } : undefined}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={migrationMissing}
            onClick={() => setFormModal({ mode: "create" })}
            className="xb-head flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-black! disabled:opacity-50"
            style={{ background: ACCENT }}
          >
            <Plus size="0.875rem" />
            Submit feedback
          </button>
        </div>
      </div>

      {/* Summary KPI pills */}
      {!migrationMissing && (
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {kpiPills.map((pill) => {
            const active = viewMode === "board" && statusFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => handleKpiClick(pill.key)}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors ${
                  active
                    ? "border-[#92D050] bg-[#EAF6DA] text-[#3F6B16]!"
                    : "border-gray-200 bg-white text-gray-600! hover:bg-gray-50"
                }`}
              >
                <span>{pill.label}</span>
                <span className="xb-head text-[0.6875rem] opacity-80">{pill.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Migration missing banner */}
      {migrationMissing ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <div className="xb-head text-sm text-amber-950">Feedback database setup required</div>
          <p className="mt-1 text-xs text-amber-800">
            The product feedback tables haven&apos;t been created in Supabase yet. Run{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-[0.6875rem]">
              supabase/migrations/0023_product_feedback.sql
            </code>{" "}
            in the Supabase SQL editor, then click Retry.
          </p>
          <button
            type="button"
            onClick={loadBoard}
            className="mt-3 inline-flex items-center gap-1.5 rounded border border-amber-300 bg-white px-3 py-1.5 text-xs text-amber-900! hover:bg-amber-100"
          >
            <RotateCw size="0.75rem" />
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white p-2.5 mb-4">
            <div className="relative flex-1 min-w-[12.5rem]">
              <Search size="0.8125rem" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search feedback, descriptions, authorsâ€¦"
                className="w-full rounded border border-gray-200 bg-gray-50/50 pl-8 pr-7 py-1 text-xs text-gray-800 outline-none focus:bg-white focus:border-gray-300"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  title="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400! hover:text-black!"
                >
                  <X size="0.75rem" />
                </button>
              )}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by type"
              className="rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600 outline-none"
            >
              <option value="all">All types</option>
              {FEEDBACK_CATEGORY_ORDER.map((k) => (
                <option key={k} value={k}>{FEEDBACK_CATEGORIES[k].label}</option>
              ))}
            </select>

            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              aria-label="Filter by area"
              className="rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600 outline-none"
            >
              <option value="all">All areas</option>
              {FEEDBACK_AREA_ORDER.map((k) => (
                <option key={k} value={k}>{FEEDBACK_AREAS[k].label}</option>
              ))}
            </select>

            {viewMode === "board" && (
              <>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by status"
                  className="rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600 outline-none"
                >
                  <option value="all">All statuses</option>
                  {FEEDBACK_STATUS_ORDER.map((k) => (
                    <option key={k} value={k}>{FEEDBACK_STATUSES[k].label}</option>
                  ))}
                </select>

                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  aria-label="Sort feedback"
                  className="rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600 outline-none"
                >
                  {FEEDBACK_SORTS.map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </select>
              </>
            )}

            <button
              type="button"
              onClick={() => setOnlyMine((v) => !v)}
              className={`rounded border px-2.5 py-1 text-xs transition-colors ${
                onlyMine
                  ? "border-[#92D050] bg-[#EAF6DA] text-[#3F6B16]! xb-head"
                  : "border-gray-200 bg-white text-gray-600! hover:bg-gray-50"
              }`}
            >
              My submissions ({summary.mySubmissions})
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs text-gray-500! hover:text-black! underline px-1"
              >
                Clear filters
              </button>
            )}
          </div>

          {/* Main content */}
          {loading ? (
            <div className="rounded-lg border border-gray-200 bg-white p-10 text-center text-xs text-gray-400">
              Loading product feedbackâ€¦
            </div>
          ) : viewMode === "board" ? (
            boardItems.length === 0 ? (
              <div className="rounded-lg border border-gray-200 bg-white p-10 text-center">
                <p className="text-sm text-gray-600">
                  {items.length === 0
                    ? "No feedback submitted yet."
                    : "No feedback matches your current filters."}
                </p>
                <p className="mt-1 text-xs text-gray-400">
                  {items.length === 0
                    ? "Be the first to share an idea, improvement, or bug report."
                    : "Try clearing a filter or adjusting your search."}
                </p>
                {items.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setFormModal({ mode: "create" })}
                    className="xb-head mt-4 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-black!"
                    style={{ background: ACCENT }}
                  >
                    <Plus size="0.875rem" />
                    Submit feedback
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-3 rounded border border-gray-200 px-3 py-1.5 text-xs text-gray-600! hover:bg-gray-50"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {boardItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setOpenItemId(item.id)}
                    className="flex items-start gap-3.5 rounded-lg border border-gray-200 bg-white p-3.5 cursor-pointer hover:border-gray-300 transition-colors"
                  >
                    <VoteButton
                      count={item.voteCount}
                      voted={item.hasVoted}
                      busy={votingIds.has(item.id)}
                      onClick={() => handleToggleVote(item)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="xb-head text-sm text-black">{item.title}</h3>
                        <StatusBadge status={item.status} />
                        <CategoryBadge category={item.category} />
                        <AreaBadge area={item.area} />
                        {item.screenshotPath && (
                          <span title="Includes screenshot" className="inline-flex items-center text-gray-400">
                            <ImageIcon size="0.8125rem" />
                          </span>
                        )}
                      </div>

                      {item.description && (
                        <p className="mt-1 text-xs text-gray-600 line-clamp-2 whitespace-pre-line">
                          {item.description}
                        </p>
                      )}

                      {item.statusNote && (
                        <div className="mt-2 rounded border border-[#D7EDC0] bg-[#F6FBEF] px-2.5 py-1.5 text-xs text-[#3F6B16]">
                          <span className="xb-head">Team update:</span>{" "}
                          <span className="line-clamp-2">{item.statusNote}</span>
                        </div>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-gray-400">
                        <span>{item.authorName || "Team member"}</span>
                        <span>Â·</span>
                        <span>{formatRelativeDate(item.createdAt)}</span>
                        {item.sourceProgramName && (
                          <>
                            <span>Â·</span>
                            <span>from {item.sourceProgramName}</span>
                          </>
                        )}
                        <span className="ml-auto inline-flex items-center gap-1 text-gray-500">
                          <MessageSquare size="0.75rem" />
                          {item.commentCount}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 items-start">
                {ROADMAP_STATUSES.map((statusKey) => {
                  const meta = FEEDBACK_STATUSES[statusKey];
                  const colItems = roadmapGroups[statusKey] ?? [];
                  return (
                    <div key={statusKey} className="rounded-lg border border-gray-200 bg-white overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-2.5 border-b border-gray-100 bg-gray-50/70">
                        <div className="flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full" style={{ background: meta.dot }} />
                          <span className="xb-head text-xs text-gray-800">{meta.label}</span>
                        </div>
                        <span className="rounded-full bg-white border border-gray-200 px-1.5 py-0.5 text-[0.625rem] xb-head text-gray-500">
                          {colItems.length}
                        </span>
                      </div>
                      <div className="p-2.5 space-y-2 max-h-[65vh] overflow-y-auto">
                        {colItems.length === 0 ? (
                          <p className="py-6 text-center text-xs text-gray-300">Nothing here yet</p>
                        ) : (
                          colItems.map((item) => (
                            <div
                              key={item.id}
                              onClick={() => setOpenItemId(item.id)}
                              className="flex items-start gap-2.5 rounded-lg border border-gray-200 bg-white p-2.5 cursor-pointer hover:border-gray-300 transition-colors"
                            >
                              <VoteButton
                                compact
                                count={item.voteCount}
                                voted={item.hasVoted}
                                busy={votingIds.has(item.id)}
                                onClick={() => handleToggleVote(item)}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="xb-head text-xs text-black leading-snug">{item.title}</div>
                                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                  <CategoryBadge category={item.category} />
                                  <AreaBadge area={item.area} />
                                </div>
                                {item.statusNote && (
                                  <p className="mt-1.5 text-[0.6875rem] text-[#3F6B16] line-clamp-2">
                                    {item.statusNote}
                                  </p>
                                )}
                                <div className="mt-1.5 flex items-center justify-between text-[0.6875rem] text-gray-400">
                                  <span className="truncate">{item.authorName || "Team member"}</span>
                                  <span className="inline-flex items-center gap-1 shrink-0 ml-2">
                                    <MessageSquare size="0.6875rem" />
                                    {item.commentCount}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {newItemsCount > 0 && (
                <div className="mt-3 flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3.5 py-2.5 text-xs text-gray-500">
                  <span>
                    {newItemsCount} {newItemsCount === 1 ? "submission is" : "submissions are"} awaiting review under{" "}
                    <span className="xb-head text-gray-700">New</span>.
                  </span>
                  <button
                    type="button"
                    onClick={() => { setViewMode("board"); setStatusFilter("new"); }}
                    className="xb-head text-[#3F6B16]! hover:underline"
                  >
                    View New items â†’
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Submit / Edit Modal */}
      {formModal && (
        <FeedbackFormModal
          mode={formModal.mode}
          initialItem={formModal.item ?? null}
          program={program}
          currentUser={currentUser}
          signedUrls={signedUrls}
          ensureSignedUrls={ensureSignedUrls}
          onClose={() => setFormModal(null)}
          onSaved={(savedItem) => {
            if (formModal.mode === "create") {
              setItems((curr) => [savedItem, ...curr]);
            } else {
              setItems((curr) => curr.map((it) => (it.id === savedItem.id ? { ...it, ...savedItem } : it)));
            }
            setFormModal(null);
          }}
          notify={notify}
        />
      )}

      {/* Detail / Discussion / Triage Modal */}
      {openItem && (
        <FeedbackDetailModal
          item={openItem}
          currentUser={currentUser}
          userEmail={userEmail}
          canTriage={canTriage}
          voting={votingIds.has(openItem.id)}
          signedUrls={signedUrls}
          ensureSignedUrls={ensureSignedUrls}
          onToggleVote={() => handleToggleVote(openItem)}
          onClose={() => setOpenItemId(null)}
          onEdit={() => {
            const target = openItem;
            setOpenItemId(null);
            setFormModal({ mode: "edit", item: target });
          }}
          onUpdated={(patch) => {
            setItems((curr) => curr.map((it) => (it.id === openItem.id ? { ...it, ...patch } : it)));
          }}
          onDeleted={(deletedId) => {
            setItems((curr) => curr.filter((it) => it.id !== deletedId));
            setOpenItemId(null);
          }}
          onCommentCountDelta={(delta) => {
            setItems((curr) =>
              curr.map((it) =>
                it.id === openItem.id
                  ? { ...it, commentCount: Math.max(0, (it.commentCount ?? 0) + delta) }
                  : it,
              ),
            );
          }}
          notify={notify}
        />
      )}
    </div>
  );
}

/* ---------- Submit / Edit Modal ---------- */

function FeedbackFormModal({
  mode,
  initialItem,
  program,
  currentUser,
  signedUrls,
  ensureSignedUrls,
  onClose,
  onSaved,
  notify,
}) {
  const isEdit = mode === "edit" && Boolean(initialItem);
  const [title, setTitle] = useState(initialItem?.title ?? "");
  const [category, setCategory] = useState(initialItem?.category ?? "feature");
  const [area, setArea] = useState(initialItem?.area ?? "general");
  const [description, setDescription] = useState(initialItem?.description ?? "");

  const [existingPath, setExistingPath] = useState(initialItem?.screenshotPath ?? null);
  const [pendingBlob, setPendingBlob] = useState(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState("");
  const [imageBusy, setImageBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (existingPath && !signedUrls[existingPath]) {
      ensureSignedUrls([existingPath]);
    }
  }, [existingPath, signedUrls, ensureSignedUrls]);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [pendingPreviewUrl]);

  const attachFile = async (file) => {
    if (!file || !file.type?.startsWith("image/")) {
      setError("Please choose an image file (PNG, JPG, WebP, or paste a screenshot).");
      return;
    }
    setError("");
    setImageBusy(true);
    try {
      const { blob } = await compressImageFile(file, 1600, 0.82);
      if (!blob) throw new Error("Couldn't process that image.");
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      const previewUrl = URL.createObjectURL(blob);
      setPendingBlob(blob);
      setPendingPreviewUrl(previewUrl);
      setExistingPath(null);
    } catch (e) {
      setError(e.message || "Couldn't read that image.");
    } finally {
      setImageBusy(false);
    }
  };

  const handlePaste = (e) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((it) => it.type?.startsWith("image/"));
    if (!imgItem) return; // Allow normal text pasting everywhere
    const file = imgItem.getAsFile();
    if (file) {
      e.preventDefault();
      attachFile(file);
    }
  };

  const clearImage = () => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingBlob(null);
    setPendingPreviewUrl("");
    setExistingPath(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const previewSrc = pendingPreviewUrl || (existingPath ? signedUrls[existingPath] ?? "" : "");

  const handleSubmit = async (e) => {
    e.preventDefault();
    const check = validateFeedbackDraft({ title, description, category, area });
    if (!check.valid) {
      setError(check.error);
      return;
    }
    setError("");
    setSaving(true);
    try {
      let screenshotPath = existingPath;
      if (pendingBlob) {
        screenshotPath = await db.uploadFeedbackImage(currentUser.id, pendingBlob);
      }

      if (isEdit) {
        const updated = await db.updateFeedbackItem(initialItem.id, {
          ...check.value,
          screenshotPath,
        });
        onSaved({ id: initialItem.id, ...updated });
      } else {
        const created = await db.createFeedbackItem({
          ...check.value,
          screenshotPath,
          sourceProgramId: program?.id ?? null,
          sourceProgramName: program?.name ?? "",
          authorId: currentUser.id,
          authorName: currentUser.email ?? "",
        });
        onSaved(created);
      }
    } catch (err) {
      const msg = err.message || "Couldn't save feedback.";
      setError(msg);
      notify?.(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4 py-6 overflow-y-auto"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onPaste={handlePaste}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl border border-gray-200"
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="xb-head text-sm text-black">
            {isEdit ? "Edit feedback" : "Submit product feedback"}
          </h2>
          <button type="button" onClick={onClose} className="text-gray-400! hover:text-black!">
            <X size="1rem" />
          </button>
        </div>

        <div className="space-y-3.5">
          <div>
            <label className="block text-[0.6875rem] text-gray-500 mb-1">Type</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {FEEDBACK_CATEGORY_ORDER.map((k) => {
                const c = FEEDBACK_CATEGORIES[k];
                const selected = category === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setCategory(k)}
                    className={`rounded border px-2 py-1.5 text-xs transition-colors ${
                      selected ? "xb-head border-[#92D050]" : "border-gray-200 bg-white text-gray-600! hover:bg-gray-50"
                    }`}
                    style={selected ? { background: c.bg, color: c.fg } : undefined}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <div className="text-[0.6875rem] text-gray-500 mb-1">Title</div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={160}
              autoFocus
              placeholder="Short summary of your idea or issueâ€¦"
              className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-gray-400"
            />
          </label>

          <label className="block">
            <div className="text-[0.6875rem] text-gray-500 mb-1">Dashboard area</div>
            <select
              value={area}
              onChange={(e) => setArea(e.target.value)}
              className="w-full rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 outline-none focus:border-gray-400"
            >
              {FEEDBACK_AREA_ORDER.map((k) => (
                <option key={k} value={k}>{FEEDBACK_AREAS[k].label}</option>
              ))}
            </select>
          </label>

          <label className="block">
            <div className="text-[0.6875rem] text-gray-500 mb-1">Details</div>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={4000}
              placeholder="What problem does this solve, what did you expect, or how would you like it to work?"
              className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-gray-400"
            />
          </label>

          <div>
            <div className="text-[0.6875rem] text-gray-500 mb-1">Screenshot (optional)</div>
            {previewSrc || existingPath ? (
              <div className="relative rounded-lg border border-gray-200 bg-gray-50 p-2">
                {previewSrc ? (
                  <img
                    src={previewSrc}
                    alt="Screenshot preview"
                    className="max-h-44 w-full object-contain rounded"
                  />
                ) : (
                  <div className="py-6 text-center text-xs text-gray-400">Loading previewâ€¦</div>
                )}
                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded border border-gray-200 bg-white px-2 py-1 text-[0.6875rem] text-gray-600! hover:bg-gray-50"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={clearImage}
                    className="rounded border border-red-200 bg-white px-2 py-1 text-[0.6875rem] text-red-600! hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const file = e.dataTransfer?.files?.[0];
                  if (file) attachFile(file);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`rounded-lg border border-dashed px-4 py-4 text-center cursor-pointer transition-colors ${
                  dragOver ? "border-[#92D050] bg-[#EAF6DA]/40" : "border-gray-300 bg-gray-50/60 hover:bg-gray-50"
                }`}
              >
                <Upload size="1rem" className="mx-auto text-gray-400 mb-1" />
                <div className="text-xs text-gray-600">
                  {imageBusy ? "Compressing imageâ€¦" : "Click to upload, drag & drop, or paste a screenshot (âŒ˜V / Ctrl+V)"}
                </div>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) attachFile(f);
              }}
            />
          </div>
        </div>

        {error && <p className="mt-3 text-xs text-red-600">{error}</p>}

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-gray-200 px-3 py-1.5 text-xs text-gray-600! hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || imageBusy}
            className="xb-head rounded px-3.5 py-1.5 text-xs text-black! disabled:opacity-50"
            style={{ background: ACCENT }}
          >
            {saving ? "Savingâ€¦" : isEdit ? "Save changes" : "Submit feedback"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- Detail / Triage / Discussion Modal ---------- */

function FeedbackDetailModal({
  item,
  currentUser,
  userEmail,
  canTriage,
  voting,
  signedUrls,
  ensureSignedUrls,
  onToggleVote,
  onClose,
  onEdit,
  onUpdated,
  onDeleted,
  onCommentCountDelta,
  notify,
}) {
  const canModifyItem = Boolean(canTriage || (currentUser?.id && item.authorId === currentUser.id));

  const [comments, setComments] = useState([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [commentBody, setCommentBody] = useState("");
  const [isOfficialComment, setIsOfficialComment] = useState(false);
  const [postingComment, setPostingComment] = useState(false);

  const [triageStatus, setTriageStatus] = useState(item.status);
  const [triageNote, setTriageNote] = useState(item.statusNote ?? "");
  const [savingTriage, setSavingTriage] = useState(false);

  const [confirmDeleteItem, setConfirmDeleteItem] = useState(false);
  const [deletingItem, setDeletingItem] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setTriageStatus(item.status);
    setTriageNote(item.statusNote ?? "");
  }, [item.id, item.status, item.statusNote]);

  useEffect(() => {
    if (item.screenshotPath && !signedUrls[item.screenshotPath]) {
      ensureSignedUrls([item.screenshotPath]);
    }
  }, [item.screenshotPath, signedUrls, ensureSignedUrls]);

  useEffect(() => {
    let cancelled = false;
    setCommentsLoading(true);
    db.listFeedbackComments(item.id)
      .then((rows) => {
        if (!cancelled) setComments(rows);
      })
      .catch((e) => {
        if (!cancelled) notify?.(e.message || "Couldn't load comments.");
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => { cancelled = true; };
  }, [item.id, notify]);

  const screenshotSrc = item.screenshotPath ? signedUrls[item.screenshotPath] ?? "" : "";

  const handleSaveTriage = async (e) => {
    e.preventDefault();
    setSavingTriage(true);
    try {
      const updated = await db.updateFeedbackItem(item.id, {
        status: triageStatus,
        statusNote: triageNote.trim(),
        statusUpdatedBy: currentUser?.id ?? null,
        statusUpdatedByName: userEmail || "",
        statusUpdatedAt: new Date().toISOString(),
      });
      onUpdated(updated);
    } catch (err) {
      notify?.(err.message || "Couldn't save status update.");
    } finally {
      setSavingTriage(false);
    }
  };

  const handleDeleteItem = async () => {
    setDeletingItem(true);
    try {
      await db.deleteFeedbackItem(item.id, item.screenshotPath);
      onDeleted(item.id);
    } catch (err) {
      notify?.(err.message || "Couldn't delete feedback item.");
      setDeletingItem(false);
    }
  };

  const handlePostComment = async (e) => {
    e.preventDefault();
    const clean = commentBody.trim();
    if (!clean) return;
    setPostingComment(true);
    try {
      const created = await db.addFeedbackComment({
        itemId: item.id,
        body: clean,
        isOfficial: canTriage && isOfficialComment,
        authorId: currentUser.id,
        authorName: userEmail,
      });
      setComments((curr) => [...curr, created]);
      setCommentBody("");
      setIsOfficialComment(false);
      onCommentCountDelta(1);
    } catch (err) {
      notify?.(err.message || "Couldn't post comment.");
    } finally {
      setPostingComment(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    try {
      await db.deleteFeedbackComment(commentId);
      setComments((curr) => curr.filter((c) => c.id !== commentId));
      onCommentCountDelta(-1);
    } catch (err) {
      notify?.(err.message || "Couldn't delete comment.");
    }
  };

  const triageDirty = triageStatus !== item.status || triageNote.trim() !== (item.statusNote ?? "").trim();

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-6 overflow-y-auto"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-2xl rounded-xl bg-white shadow-xl border border-gray-200 max-h-[90vh] flex flex-col overflow-hidden"
        >
          {/* Top bar */}
          <div className="flex items-start gap-3 px-5 py-4 border-b border-gray-100">
            <VoteButton
              count={item.voteCount}
              voted={item.hasVoted}
              busy={voting}
              onClick={onToggleVote}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={item.status} />
                <CategoryBadge category={item.category} />
                <AreaBadge area={item.area} />
              </div>
              <h2 className="xb-head text-base text-black mt-1.5 leading-snug">{item.title}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.6875rem] text-gray-400">
                <span>{item.authorName || "Team member"}</span>
                <span>Â·</span>
                <span>{formatRelativeDate(item.createdAt)}</span>
                {item.sourceProgramName && (
                  <>
                    <span>Â·</span>
                    <span>from {item.sourceProgramName}</span>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {canModifyItem && (
                <>
                  <button
                    type="button"
                    onClick={onEdit}
                    title="Edit feedback"
                    className="rounded p-1.5 text-gray-400! hover:bg-gray-100 hover:text-black!"
                  >
                    <Pencil size="0.875rem" />
                  </button>
                  {!confirmDeleteItem ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteItem(true)}
                      title="Delete feedback"
                      className="rounded p-1.5 text-gray-400! hover:bg-red-50 hover:text-red-600!"
                    >
                      <Trash2 size="0.875rem" />
                    </button>
                  ) : (
                    <div className="flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[0.6875rem]">
                      <span className="text-red-700">Delete?</span>
                      <button
                        type="button"
                        disabled={deletingItem}
                        onClick={handleDeleteItem}
                        className="xb-head text-red-700! hover:underline px-1"
                      >
                        {deletingItem ? "â€¦" : "Yes"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteItem(false)}
                        className="text-gray-500! hover:text-black! px-1"
                      >
                        No
                      </button>
                    </div>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded p-1.5 text-gray-400! hover:bg-gray-100 hover:text-black!"
              >
                <X size="1rem" />
              </button>
            </div>
          </div>

          {/* Scrollable body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {item.description ? (
              <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{item.description}</p>
            ) : (
              <p className="text-xs italic text-gray-400">No extra details provided.</p>
            )}

            {item.screenshotPath && (
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-2">
                {screenshotSrc ? (
                  <div className="relative group">
                    <img
                      src={screenshotSrc}
                      alt="Feedback screenshot"
                      onClick={() => setLightboxOpen(true)}
                      className="max-h-72 w-full object-contain rounded cursor-zoom-in"
                    />
                    <div className="mt-1.5 flex items-center justify-end gap-2 text-[0.6875rem]">
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        className="inline-flex items-center gap-1 text-gray-500! hover:text-black!"
                      >
                        <Maximize2 size="0.6875rem" />
                        Enlarge
                      </button>
                      <a
                        href={screenshotSrc}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-gray-500 hover:text-black"
                      >
                        <ExternalLink size="0.6875rem" />
                        Open in tab
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="py-6 text-center text-xs text-gray-400">Loading screenshotâ€¦</div>
                )}
              </div>
            )}

            {/* Official Team Update callout */}
            {item.statusNote && (
              <div className="rounded-lg border border-[#D7EDC0] bg-[#F6FBEF] p-3">
                <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-[#3F6B16]">
                  <span className="xb-head inline-flex items-center gap-1">
                    <ShieldCheck size="0.8125rem" />
                    Team update
                  </span>
                  {(item.statusUpdatedByName || item.statusUpdatedAt) && (
                    <span className="opacity-80">
                      {[item.statusUpdatedByName, formatRelativeDate(item.statusUpdatedAt)]
                        .filter(Boolean)
                        .join(" Â· ")}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-gray-800 whitespace-pre-wrap">{item.statusNote}</p>
              </div>
            )}

            {/* Triage panel (admins & program leads) */}
            {canTriage && (
              <form onSubmit={handleSaveTriage} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="xb-head text-xs text-gray-700 flex items-center gap-1.5">
                    <ShieldCheck size="0.8125rem" className="text-[#4F7A1F]" />
                    Triage &amp; roadmap status
                  </span>
                  <select
                    value={triageStatus}
                    onChange={(e) => setTriageStatus(e.target.value)}
                    aria-label="Feedback status"
                    className="rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none"
                  >
                    {FEEDBACK_STATUS_ORDER.map((k) => (
                      <option key={k} value={k}>{FEEDBACK_STATUSES[k].label}</option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={2}
                  value={triageNote}
                  onChange={(e) => setTriageNote(e.target.value)}
                  placeholder="Optional official response / roadmap update visible to everyoneâ€¦"
                  className="w-full rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-gray-400"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingTriage || !triageDirty}
                    className="xb-head inline-flex items-center gap-1 rounded px-3 py-1 text-xs text-black! disabled:opacity-40"
                    style={{ background: ACCENT }}
                  >
                    <Check size="0.75rem" />
                    {savingTriage ? "Savingâ€¦" : "Save update"}
                  </button>
                </div>
              </form>
            )}

            {/* Discussion thread */}
            <div className="pt-2 border-t border-gray-100">
              <h3 className="xb-head text-xs text-gray-700 mb-2.5 flex items-center gap-1.5">
                <MessageSquare size="0.8125rem" />
                Discussion ({comments.length})
              </h3>

              {commentsLoading ? (
                <p className="text-xs text-gray-400 py-2">Loading commentsâ€¦</p>
              ) : comments.length === 0 ? (
                <p className="text-xs text-gray-400 py-2">No comments yet â€” share your perspective below.</p>
              ) : (
                <div className="space-y-2.5 mb-3">
                  {comments.map((c) => {
                    const canDeleteComment = Boolean(canTriage || (currentUser?.id && c.authorId === currentUser.id));
                    return (
                      <div
                        key={c.id}
                        className={`rounded-lg border p-2.5 text-xs ${
                          c.isOfficial ? "border-[#D7EDC0] bg-[#F6FBEF]" : "border-gray-100 bg-gray-50/70"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-gray-400">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="xb-head text-gray-700 truncate">{c.authorName || "Team member"}</span>
                            {c.isOfficial && (
                              <span
                                className="rounded px-1.5 py-0.5 text-[0.625rem] xb-head"
                                style={{ background: "#EAF6DA", color: "#3F6B16" }}
                              >
                                Team
                              </span>
                            )}
                            <span>Â·</span>
                            <span>{formatRelativeDate(c.createdAt)}</span>
                          </div>
                          {canDeleteComment && (
                            <button
                              type="button"
                              onClick={() => handleDeleteComment(c.id)}
                              title="Delete comment"
                              className="text-gray-400! hover:text-red-600!"
                            >
                              <Trash2 size="0.75rem" />
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-gray-800 whitespace-pre-wrap">{c.body}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              <form onSubmit={handlePostComment} className="space-y-2">
                <textarea
                  rows={2}
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Add a comment, use case, or workaroundâ€¦"
                  className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-gray-400"
                />
                <div className="flex items-center justify-between gap-2">
                  {canTriage ? (
                    <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isOfficialComment}
                        onChange={(e) => setIsOfficialComment(e.target.checked)}
                      />
                      Mark as official team response
                    </label>
                  ) : (
                    <span />
                  )}
                  <button
                    type="submit"
                    disabled={postingComment || !commentBody.trim()}
                    className="xb-head rounded px-3 py-1.5 text-xs text-black! disabled:opacity-40"
                    style={{ background: ACCENT }}
                  >
                    {postingComment ? "Postingâ€¦" : "Post comment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>

      {/* Lightbox */}
      {lightboxOpen && screenshotSrc && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-6"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            className="absolute top-4 right-4 rounded-full bg-white/15 p-2 text-white! hover:bg-white/25"
          >
            <X size="1.125rem" />
          </button>
          <img
            src={screenshotSrc}
            alt="Full-size screenshot"
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full object-contain rounded shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
