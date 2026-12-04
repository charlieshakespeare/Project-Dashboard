import { useMemo, useState, useEffect, useCallback } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Calendar,
  Check,
  X,
  ArrowUpRight,
  Flame,
  Plus,
  Search,
  LayoutGrid,
  Columns3,
  List,
  PanelRightClose,
  PanelRightOpen,
  ListChecks,
  FileQuestion,
  GitCompare,
  Ruler,
  ShieldCheck,
  AlertTriangle,
  RotateCcw,
} from "lucide-react";
import ContactPicker from "./ContactPicker.jsx";
import {
  CALENDAR_ITEM_KINDS,
  CALENDAR_KIND_ORDER,
  collectCalendarItems,
  getMyContactMatcher,
} from "./calendarItems.js";
import {
  WEEKDAYS,
  dayKey,
  parseKey,
  startOfToday,
  daysUntil,
  relativeDue,
  monthGrid,
  weekGrid,
  formatWeekRange,
  getQuickDatePresets,
  computeCalendarStats,
  matchesQuickStatFilter,
  matchesSearchQuery,
  groupAgendaItems,
} from "./calendarHelpers.js";

const ACCENT = "#92D050";

// Urgency is a 4-step scale stored on actions.urgency (0021_action_urgency.sql).
// Colours follow the RAG rule: red/amber are reserved for "this needs you",
// medium reuses the brand green, low stays neutral grey.
export const URGENCY = {
  critical: { label: "Critical", short: "Crit", rank: 3, fg: "#C81E1E", bg: "#FDECEC", dot: "#EF4444" },
  high:     { label: "High",     short: "High", rank: 2, fg: "#B45309", bg: "#FEF3E2", dot: "#F59E0B" },
  medium:   { label: "Medium",   short: "Med",  rank: 1, fg: "#4F7A1F", bg: "#EAF6DA", dot: ACCENT },
  low:      { label: "Low",      short: "Low",  rank: 0, fg: "#6B7280", bg: "#F3F4F6", dot: "#9CA3AF" },
};
export const URGENCY_ORDER = ["critical", "high", "medium", "low"];

const KIND_META = {
  action:    { icon: ListChecks,    pillCls: "bg-[#F1F8E6] text-[#3F6B16] border-[#92D050]/40",   tagCls: "bg-[#EAF6DA] text-[#3F6B16]" },
  rfi:       { icon: FileQuestion,  pillCls: "bg-sky-50 text-sky-700 border-sky-200/80",          tagCls: "bg-sky-100/80 text-sky-800" },
  variation: { icon: GitCompare,    pillCls: "bg-violet-50 text-violet-700 border-violet-200/80", tagCls: "bg-violet-100/80 text-violet-800" },
  approval:  { icon: ShieldCheck,   pillCls: "bg-teal-50 text-teal-700 border-teal-200/80",       tagCls: "bg-teal-100/80 text-teal-800" },
  "shop-drawing": { icon: Ruler, pillCls: "bg-indigo-50 text-indigo-700 border-indigo-200/80", tagCls: "bg-indigo-100/80 text-indigo-800" },
  risk:      { icon: AlertTriangle, pillCls: "bg-orange-50 text-orange-700 border-orange-200/80", tagCls: "bg-orange-100/80 text-orange-800" },
};

const AGENDA_BUCKET_STYLE = {
  overdue:     { dot: "#EF4444", fg: "#C81E1E", bg: "bg-red-50/70 border-red-100" },
  today:       { dot: ACCENT,    fg: "#3F6B16", bg: "bg-[#F1F8E6]/80 border-[#92D050]/30" },
  tomorrow:    { dot: "#F59E0B", fg: "#B45309", bg: "bg-amber-50/60 border-amber-100" },
  this_week:   { dot: "#6B7280", fg: "#374151", bg: "bg-gray-50 border-gray-100" },
  next_week:   { dot: "#9CA3AF", fg: "#4B5563", bg: "bg-gray-50 border-gray-100" },
  later:       { dot: "#9CA3AF", fg: "#4B5563", bg: "bg-gray-50 border-gray-100" },
  unscheduled: { dot: "#CBD5E1", fg: "#64748B", bg: "bg-slate-50 border-slate-100" },
};

/** Small select-style urgency picker, reused by the project Actions table. */
export function UrgencySelect({ value, onChange, compact = false }) {
  const u = URGENCY[value] ?? URGENCY.medium;
  return (
    <select
      value={value ?? "medium"}
      onChange={(e) => onChange(e.target.value)}
      title="Urgency"
      className={`rounded border-0 outline-none cursor-pointer ${compact ? "px-1.5 py-0.5 text-[0.6875rem]" : "px-2 py-1 text-xs"}`}
      style={{ background: u.bg, color: u.fg }}
    >
      {URGENCY_ORDER.map((k) => <option key={k} value={k}>{URGENCY[k].label}</option>)}
    </select>
  );
}

/** Work-on-this-first ordering: urgency, then overdue/soonest due, undated last. */
export function compareByPriority(a, b) {
  const ur = (URGENCY[b.urgency]?.rank ?? 1) - (URGENCY[a.urgency]?.rank ?? 1);
  if (ur !== 0) return ur;
  const da = daysUntil(a.dueDate);
  const dbb = daysUntil(b.dueDate);
  if (da == null && dbb == null) return 0;
  if (da == null) return 1;
  if (dbb == null) return -1;
  return da - dbb;
}

/* ---------- main view ---------- */

export default function ActionsCalendar({
  state,
  currentUser,
  setAction,
  addAction,
  contacts,
  addContact,
  onOpenProject,
  onOpenItem,
}) {
  const today = startOfToday();
  const todayKey = dayKey(today);

  const [viewMode, setViewMode] = useState("month"); // "month" | "week" | "agenda"
  const [anchorDate, setAnchorDate] = useState(() => startOfToday());
  const [selectedDay, setSelectedDay] = useState(null);
  const [openUid, setOpenUid] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState("priority"); // "priority" | "nodate"

  // Filters
  const [scope, setScope] = useState(null); // null = auto ("mine" if any, else "all")
  const [showClosed, setShowClosed] = useState(false);
  const [projectFilter, setProjectFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [urgencyFilter, setUrgencyFilter] = useState("all");
  const [statFilter, setStatFilter] = useState(null); // null | "overdue" | "today" | "week" | "unscheduled"
  const [searchQuery, setSearchQuery] = useState("");

  // Quick-add modal & drag state
  const [quickAddDate, setQuickAddDate] = useState(null); // string YYYY-MM-DD when open
  const [draggingUid, setDraggingUid] = useState(null);
  const [dragOverDay, setDragOverDay] = useState(null);

  const projects = state?.projects ?? [];
  const resolvedContacts = contacts ?? state?.contacts ?? [];
  const matcher = useMemo(
    () => getMyContactMatcher(resolvedContacts, currentUser),
    [resolvedContacts, currentUser],
  );

  // First matched contact for current user — used to pre-assign quick-added actions in "My items" mode.
  const myDefaultContact = useMemo(
    () => resolvedContacts.find((c) => matcher.contactIds.has(c.id)) ?? null,
    [resolvedContacts, matcher],
  );

  // Collect every assignable item across the program (actions, RFIs, variations, approvals, risks).
  const allItems = useMemo(
    () => collectCalendarItems(projects),
    [projects],
  );

  const hasMine = useMemo(
    () => allItems.some((item) => matcher.isMine(item)),
    [allItems, matcher],
  );
  const effectiveScope = scope ?? (hasMine ? "mine" : "all");

  // Scope counts for the segmented My / All toggle
  const scopeCounts = useMemo(() => {
    let mine = 0;
    let all = 0;
    for (const item of allItems) {
      if (!showClosed && item.closed) continue;
      all += 1;
      if (matcher.isMine(item)) mine += 1;
    }
    return { mine, all };
  }, [allItems, showClosed, matcher]);

  // Base filtered set before kind/stat filters (used for KPI strip & kind pill counts)
  const baseScopedItems = useMemo(
    () =>
      allItems.filter(
        (item) =>
          (showClosed || !item.closed)
          && (effectiveScope === "all" || matcher.isMine(item))
          && (projectFilter === "all" || item.projectId === projectFilter)
          && (urgencyFilter === "all" || (item.urgency ?? "medium") === urgencyFilter)
          && matchesSearchQuery(item, searchQuery),
      ),
    [allItems, showClosed, effectiveScope, matcher, projectFilter, urgencyFilter, searchQuery],
  );

  const kindScopedItems = useMemo(
    () => baseScopedItems.filter((item) => kindFilter === "all" || item.kind === kindFilter),
    [baseScopedItems, kindFilter],
  );

  // KPI stats are calculated on kindScopedItems so clicking a stat card keeps all 4 counts visible.
  const stats = useMemo(
    () => computeCalendarStats(kindScopedItems, today),
    [kindScopedItems, today],
  );

  // Live counts per item kind for the type filter pills
  const kindCounts = useMemo(() => {
    const counts = { all: baseScopedItems.length };
    for (const k of CALENDAR_KIND_ORDER) counts[k] = 0;
    for (const item of baseScopedItems) {
      counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    }
    return counts;
  }, [baseScopedItems]);

  // Final visible items matching all active filters
  const visible = useMemo(
    () => kindScopedItems.filter((item) => matchesQuickStatFilter(item, statFilter, today)),
    [kindScopedItems, statFilter, today],
  );

  // Map YYYY-MM-DD -> sorted items for Month & Week grids
  const byDay = useMemo(() => {
    const map = new Map();
    for (const item of visible) {
      if (!item.dueDate) continue;
      const k = item.dueDate.slice(0, 10);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(item);
    }
    for (const list of map.values()) list.sort(compareByPriority);
    return map;
  }, [visible]);

  const monthDays = useMemo(
    () => monthGrid(anchorDate.getFullYear(), anchorDate.getMonth()),
    [anchorDate],
  );
  const weekDays = useMemo(() => weekGrid(anchorDate), [anchorDate]);

  const periodLabel = useMemo(() => {
    if (viewMode === "week") return formatWeekRange(weekDays);
    if (viewMode === "agenda") return "Upcoming Agenda";
    return anchorDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }, [viewMode, weekDays, anchorDate]);

  const shiftPeriod = useCallback(
    (delta) => {
      setAnchorDate((prev) => {
        if (viewMode === "week") {
          return new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + delta * 7);
        }
        return new Date(prev.getFullYear(), prev.getMonth() + delta, 1);
      });
    },
    [viewMode],
  );

  const goToday = useCallback(() => {
    setAnchorDate(startOfToday());
    setSelectedDay(null);
  }, []);

  const openItem = useMemo(
    () => allItems.find((item) => item.uid === openUid) ?? null,
    [allItems, openUid],
  );

  // Sidebar lists: open items only, optionally narrowed to a clicked day.
  const openVisible = useMemo(
    () => visible.filter((item) => !item.closed),
    [visible],
  );

  const undatedItems = useMemo(
    () => openVisible.filter((item) => !item.dueDate).sort(compareByPriority),
    [openVisible],
  );

  const sidebarItems = useMemo(() => {
    if (selectedDay) {
      return openVisible
        .filter((item) => (item.dueDate ?? "").slice(0, 10) === selectedDay)
        .sort(compareByPriority);
    }
    if (sidebarTab === "nodate") return undatedItems;
    return [...openVisible].sort(compareByPriority);
  }, [openVisible, undatedItems, selectedDay, sidebarTab]);

  const agendaBuckets = useMemo(
    () => groupAgendaItems(visible, compareByPriority, today),
    [visible, today],
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim()
    || projectFilter !== "all"
    || kindFilter !== "all"
    || urgencyFilter !== "all"
    || statFilter !== null
    || showClosed,
  );

  const resetAllFilters = () => {
    setSearchQuery("");
    setProjectFilter("all");
    setKindFilter("all");
    setUrgencyFilter("all");
    setStatFilter(null);
    setShowClosed(false);
    setSelectedDay(null);
  };

  const navigateToItem = (item) => {
    if (onOpenItem) onOpenItem(item);
    else onOpenProject?.(item.projectId);
  };

  const toggleActionClosed = (e, item) => {
    e.stopPropagation();
    if (item.kind !== "action" || !setAction) return;
    setAction(item.projectId, item.id, { closed: !item.closed });
  };

  // Drag-and-drop handlers for action pills/cards
  const handleActionDragStart = (e, item) => {
    if (item.kind !== "action") return;
    e.dataTransfer.setData("application/x-xburo-action", JSON.stringify({ projectId: item.projectId, id: item.id }));
    e.dataTransfer.effectAllowed = "move";
    setDraggingUid(item.uid);
  };

  const handleActionDragEnd = () => {
    setDraggingUid(null);
    setDragOverDay(null);
  };

  const handleDayDragOver = (e, k) => {
    if (!draggingUid && !e.dataTransfer.types.includes("application/x-xburo-action")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverDay !== k) setDragOverDay(k);
  };

  const handleDayDrop = (e, k) => {
    e.preventDefault();
    setDragOverDay(null);
    setDraggingUid(null);
    const raw = e.dataTransfer.getData("application/x-xburo-action");
    if (!raw || !setAction) return;
    try {
      const payload = JSON.parse(raw);
      if (payload?.projectId && payload?.id) {
        setAction(payload.projectId, payload.id, { dueDate: k });
      }
    } catch {
      // Ignore malformed drop payloads
    }
  };

  // Global keyboard shortcuts when not typing in an input
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (quickAddDate !== null) {
          setQuickAddDate(null);
          return;
        }
        if (openUid !== null) {
          setOpenUid(null);
          return;
        }
        if (selectedDay !== null) {
          setSelectedDay(null);
        }
        return;
      }

      if (quickAddDate !== null || openUid !== null) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) {
        return;
      }

      if (e.key === "ArrowLeft" && viewMode !== "agenda") {
        e.preventDefault();
        shiftPeriod(-1);
      } else if (e.key === "ArrowRight" && viewMode !== "agenda") {
        e.preventDefault();
        shiftPeriod(1);
      } else if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        goToday();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setViewMode("month");
      } else if (e.key === "w" || e.key === "W") {
        e.preventDefault();
        setViewMode("week");
      } else if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        setViewMode("agenda");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [quickAddDate, openUid, selectedDay, viewMode, shiftPeriod, goToday]);

  const canQuickAdd = Boolean(addAction && projects.length > 0);
  const openQuickAdd = (dateStr = selectedDay ?? todayKey) => {
    if (!canQuickAdd) return;
    setQuickAddDate(dateStr);
  };

  return (
    <div className="space-y-3.5">
      {/* ---------- top command bar ---------- */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#F1F8E6] text-[#3F6B16] border border-[#92D050]/40">
              <CalendarDays size="1rem" />
            </span>
            <h2 className="xb-head text-base sm:text-lg text-gray-900 leading-tight">{periodLabel}</h2>
          </div>

          {viewMode !== "agenda" && (
            <div className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => shiftPeriod(-1)}
                className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition-colors"
                title={viewMode === "week" ? "Previous week (←)" : "Previous month (←)"}
              >
                <ChevronLeft size="0.9375rem" />
              </button>
              <button
                type="button"
                onClick={goToday}
                className="xb-head rounded-md px-2.5 py-1 text-xs text-gray-700 hover:bg-[#F1F8E6] hover:text-[#3F6B16] transition-colors"
                title="Jump to today (T)"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => shiftPeriod(1)}
                className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition-colors"
                title={viewMode === "week" ? "Next week (→)" : "Next month (→)"}
              >
                <ChevronRight size="0.9375rem" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View mode segmented switcher */}
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 shadow-2xs text-xs">
            {[
              { key: "month", label: "Month", icon: LayoutGrid, title: "Month view (M)" },
              { key: "week", label: "Week", icon: Columns3, title: "Week view (W)" },
              { key: "agenda", label: "Agenda", icon: List, title: "Agenda view (A)" },
            ].map((v) => {
              const active = viewMode === v.key;
              const Icon = v.icon;
              return (
                <button
                  key={v.key}
                  type="button"
                  title={v.title}
                  onClick={() => setViewMode(v.key)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                    active
                      ? "bg-gray-900 text-white! xb-head"
                      : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
                  }`}
                >
                  <Icon size="0.8125rem" />
                  <span>{v.label}</span>
                </button>
              );
            })}
          </div>

          {/* Scope switcher */}
          <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 shadow-2xs text-xs">
            {[
              ["mine", "My items", scopeCounts.mine],
              ["all", "All items", scopeCounts.all],
            ].map(([k, label, count]) => {
              const active = effectiveScope === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setScope(k)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                    active ? "xb-head text-black!" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                  }`}
                  style={active ? { background: ACCENT } : undefined}
                >
                  <span>{label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.25 text-[0.625rem] tabular-nums ${
                      active ? "bg-black/15 text-black" : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {canQuickAdd && (
            <button
              type="button"
              onClick={() => openQuickAdd(selectedDay ?? todayKey)}
              className="xb-accent xb-head inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-black! shadow-2xs transition-colors"
            >
              <Plus size="0.875rem" />
              <span>New action</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? "Hide focus sidebar" : "Show focus sidebar"}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
              sidebarOpen
                ? "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                : "border-[#92D050] bg-[#F1F8E6] text-[#3F6B16] xb-head"
            }`}
          >
            {sidebarOpen ? <PanelRightClose size="0.875rem" /> : <PanelRightOpen size="0.875rem" />}
            <span className="hidden xl:inline">{sidebarOpen ? "Hide panel" : "Focus panel"}</span>
          </button>
        </div>
      </div>

      {/* ---------- KPI quick-filter strip ---------- */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[
          {
            key: "overdue",
            label: "Overdue",
            count: stats.overdue,
            accentColor: stats.overdue > 0 ? "#EF4444" : "#9CA3AF",
            countCls: stats.overdue > 0 ? "text-[#C81E1E]" : "text-gray-400",
            ringColor: "#EF4444",
            tintBg: "bg-red-50/50",
          },
          {
            key: "today",
            label: "Due today",
            count: stats.dueToday,
            accentColor: ACCENT,
            countCls: stats.dueToday > 0 ? "text-[#3F6B16]" : "text-gray-700",
            ringColor: ACCENT,
            tintBg: "bg-[#F1F8E6]/60",
          },
          {
            key: "week",
            label: "Next 7 days",
            count: stats.thisWeek,
            accentColor: "#F59E0B",
            countCls: "text-gray-900",
            ringColor: "#F59E0B",
            tintBg: "bg-amber-50/40",
          },
          {
            key: "unscheduled",
            label: "No due date",
            count: stats.unscheduled,
            accentColor: "#94A3B8",
            countCls: "text-gray-700",
            ringColor: "#64748B",
            tintBg: "bg-slate-50/70",
          },
        ].map((card) => {
          const active = statFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setStatFilter((prev) => (prev === card.key ? null : card.key))}
              className={`group flex items-center justify-between rounded-xl border px-3.5 py-2 text-left transition-all ${
                active
                  ? `${card.tintBg} border-transparent shadow-xs`
                  : "border-gray-200/90 bg-white hover:border-gray-300 hover:shadow-2xs"
              }`}
              style={active ? { boxShadow: `0 0 0 2px ${card.ringColor}` } : undefined}
            >
              <div className="flex items-center gap-1.5 text-[0.6875rem] uppercase tracking-wide text-gray-500 xb-head min-w-0">
                <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: card.accentColor }} />
                <span className="truncate">{card.label}</span>
              </div>
              <span className={`xb-head text-xl tabular-nums ml-2 ${card.countCls}`}>{card.count}</span>
            </button>
          );
        })}
      </div>

      {/* ---------- search & filter bar ---------- */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200/90 bg-white px-3 py-2 shadow-2xs">
        <div className="relative flex-1 min-w-[12rem] max-w-xs">
          <Search size="0.8125rem" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search actions, RFIs, projects, owners…"
            className="w-full rounded-lg border border-gray-200 bg-gray-50/60 pl-8 pr-7 py-1 text-xs text-gray-800 outline-none focus:border-[#92D050] focus:bg-white transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
              title="Clear search"
            >
              <X size="0.75rem" />
            </button>
          )}
        </div>

        {/* Clickable type pills */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setKindFilter("all")}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.6875rem] border transition-colors ${
              kindFilter === "all"
                ? "bg-gray-900 text-white! border-gray-900 xb-head"
                : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
            }`}
          >
            <span>All</span>
            <span className={`tabular-nums ${kindFilter === "all" ? "text-gray-300" : "text-gray-400"}`}>
              {kindCounts.all}
            </span>
          </button>
          {CALENDAR_KIND_ORDER.map((k) => {
            const meta = CALENDAR_ITEM_KINDS[k];
            const kStyle = KIND_META[k];
            const Icon = kStyle?.icon;
            const active = kindFilter === k;
            const count = kindCounts[k] ?? 0;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter((prev) => (prev === k ? "all" : k))}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.6875rem] border transition-colors ${
                  active
                    ? `${kStyle?.pillCls ?? "bg-gray-900 text-white border-gray-900"} xb-head shadow-2xs`
                    : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                }`}
              >
                {Icon && <Icon size="0.6875rem" />}
                <span>{meta.label}s</span>
                <span className="tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label="Filter by project"
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700 outline-none focus:border-[#92D050]"
          >
            <option value="all">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name || "Untitled project"}</option>
            ))}
          </select>

          <select
            value={urgencyFilter}
            onChange={(e) => setUrgencyFilter(e.target.value)}
            aria-label="Filter by urgency"
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700 outline-none focus:border-[#92D050]"
          >
            <option value="all">All urgencies</option>
            {URGENCY_ORDER.map((u) => (
              <option key={u} value={u}>{URGENCY[u].label}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowClosed((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
              showClosed
                ? "border-[#92D050] bg-[#F1F8E6] text-[#3F6B16] xb-head"
                : "border-gray-200 bg-white text-gray-500 hover:bg-gray-50"
            }`}
          >
            <Check size="0.75rem" className={showClosed ? "opacity-100" : "opacity-40"} />
            <span>Closed</span>
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900"
              title="Reset all filters"
            >
              <RotateCcw size="0.75rem" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {effectiveScope === "mine" && !hasMine && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs text-gray-500">
          <span>
            No items are assigned to you yet — actions, RFIs, variations, approvals, and risks appear here when assigned to a contact linked to your account or email.
          </span>
          <button
            type="button"
            onClick={() => setScope("all")}
            className="xb-head shrink-0 rounded-md px-2.5 py-1 text-xs text-black!"
            style={{ background: ACCENT }}
          >
            View all items
          </button>
        </div>
      )}

      {/* ---------- main workspace: calendar + collapsible sidebar ---------- */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <section className="flex-1 min-w-0 w-full">
          {viewMode === "month" && (
            <MonthView
              days={monthDays}
              cursorMonth={anchorDate.getMonth()}
              today={today}
              todayKey={todayKey}
              selectedDay={selectedDay}
              byDay={byDay}
              dragOverDay={dragOverDay}
              canQuickAdd={canQuickAdd}
              onSelectDay={(k) => {
                const next = selectedDay === k ? null : k;
                setSelectedDay(next);
                const parsed = parseKey(k);
                if (parsed) setAnchorDate(parsed);
              }}
              onShowMoreDay={(k) => {
                setSelectedDay(k);
                setSidebarOpen(true);
              }}
              onOpenItem={(uid) => setOpenUid(uid)}
              onQuickAdd={(k) => openQuickAdd(k)}
              onDragStart={handleActionDragStart}
              onDragEnd={handleActionDragEnd}
              onDragOver={handleDayDragOver}
              onDragLeave={() => setDragOverDay(null)}
              onDrop={handleDayDrop}
            />
          )}

          {viewMode === "week" && (
            <WeekView
              days={weekDays}
              today={today}
              todayKey={todayKey}
              byDay={byDay}
              dragOverDay={dragOverDay}
              canQuickAdd={canQuickAdd}
              onOpenItem={(uid) => setOpenUid(uid)}
              onToggleClosed={toggleActionClosed}
              onQuickAdd={(k) => openQuickAdd(k)}
              onDragStart={handleActionDragStart}
              onDragEnd={handleActionDragEnd}
              onDragOver={handleDayDragOver}
              onDragLeave={() => setDragOverDay(null)}
              onDrop={handleDayDrop}
            />
          )}

          {viewMode === "agenda" && (
            <AgendaView
              buckets={agendaBuckets}
              today={today}
              openUid={openUid}
              canQuickAdd={canQuickAdd}
              onOpenItem={(uid) => setOpenUid(uid)}
              onToggleClosed={toggleActionClosed}
              onNavigateItem={navigateToItem}
              onQuickAdd={() => openQuickAdd(todayKey)}
            />
          )}

          {/* Urgency legend */}
          <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[0.6875rem] text-gray-400 px-1">
            {URGENCY_ORDER.map((k) => (
              <span key={k} className="inline-flex items-center gap-1">
                <span className="inline-block w-2 h-2 rounded-full" style={{ background: URGENCY[k].dot }} />
                <span>{URGENCY[k].label}</span>
              </span>
            ))}
          </div>
        </section>

        {/* ---------- collapsible focus sidebar ---------- */}
        {sidebarOpen && (
          <aside className="w-full lg:w-80 xl:w-88 shrink-0 rounded-xl border border-gray-200/90 bg-white shadow-xs lg:sticky lg:top-0 max-h-[calc(100vh-9rem)] flex flex-col overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-gray-100 bg-gray-50/40">
              <div className="flex items-center justify-between gap-2">
                <h3 className="xb-head text-sm text-gray-800 flex items-center gap-1.5">
                  <Flame size="0.875rem" className="text-[#4F7A1F]" />
                  <span>{selectedDay ? "Day focus" : "Work on first"}</span>
                </h3>
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[0.6875rem] text-gray-600 tabular-nums xb-head">
                  {sidebarItems.length} open
                </span>
              </div>

              {selectedDay ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-[#F1F8E6] px-2.5 py-1.5 text-xs text-[#3F6B16]">
                  <span className="xb-head">
                    {parseKey(selectedDay)?.toLocaleDateString(undefined, {
                      weekday: "short",
                      day: "2-digit",
                      month: "short",
                    })}
                  </span>
                  <div className="flex items-center gap-1">
                    {canQuickAdd && (
                      <button
                        type="button"
                        onClick={() => openQuickAdd(selectedDay)}
                        className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[0.6875rem] text-[#3F6B16] hover:bg-[#EAF6DA] xb-head"
                      >
                        <Plus size="0.6875rem" /> Add
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedDay(null)}
                      className="rounded p-0.5 text-[#3F6B16]/70 hover:bg-white hover:text-[#3F6B16]"
                      title="Show all open items"
                    >
                      <X size="0.75rem" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[0.6875rem]">
                    <button
                      type="button"
                      onClick={() => setSidebarTab("priority")}
                      className={`rounded-md px-2 py-0.5 transition-colors ${
                        sidebarTab === "priority" ? "bg-white text-gray-900 shadow-2xs xb-head" : "text-gray-500 hover:text-gray-800"
                      }`}
                    >
                      Priority ({openVisible.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarTab("nodate")}
                      className={`rounded-md px-2 py-0.5 transition-colors ${
                        sidebarTab === "nodate" ? "bg-white text-gray-900 shadow-2xs xb-head" : "text-gray-500 hover:text-gray-800"
                      }`}
                    >
                      No date ({undatedItems.length})
                    </button>
                  </div>
                  {stats.overdue > 0 && (
                    <span className="text-[0.6875rem] xb-head text-[#C81E1E]">{stats.overdue} overdue</span>
                  )}
                </div>
              )}
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-gray-50">
              {sidebarItems.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-xs text-gray-400">
                    {selectedDay ? "Nothing due on this day." : "No open items match your filters."}
                  </p>
                  {selectedDay && canQuickAdd && (
                    <button
                      type="button"
                      onClick={() => openQuickAdd(selectedDay)}
                      className="mt-2 inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs xb-head text-black!"
                      style={{ background: ACCENT }}
                    >
                      <Plus size="0.75rem" /> Add action for this day
                    </button>
                  )}
                </div>
              ) : selectedDay || sidebarTab === "nodate" ? (
                sidebarItems.map((item) => (
                  <SidebarItemRow
                    key={item.uid}
                    item={item}
                    today={today}
                    active={openUid === item.uid}
                    onOpen={() => setOpenUid(item.uid)}
                    onToggleClosed={(e) => toggleActionClosed(e, item)}
                  />
                ))
              ) : (
                URGENCY_ORDER.map((level) => {
                  const rows = sidebarItems.filter((item) => (item.urgency ?? "medium") === level);
                  if (!rows.length) return null;
                  const u = URGENCY[level];
                  return (
                    <div key={level}>
                      <div
                        className="xb-head sticky top-0 z-[1] flex items-center justify-between px-3.5 py-1.5 text-[0.6875rem] uppercase tracking-wide bg-gray-50/95 backdrop-blur-xs border-b border-gray-100"
                        style={{ color: u.fg }}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="inline-block w-2 h-2 rounded-full" style={{ background: u.dot }} />
                          {u.label}
                        </span>
                        <span className="tabular-nums opacity-80">{rows.length}</span>
                      </div>
                      <div className="divide-y divide-gray-50">
                        {rows.map((item) => (
                          <SidebarItemRow
                            key={item.uid}
                            item={item}
                            today={today}
                            active={openUid === item.uid}
                            onOpen={() => setOpenUid(item.uid)}
                            onToggleClosed={(e) => toggleActionClosed(e, item)}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ---------- slide-over inspector drawer ---------- */}
      {openItem && openItem.kind === "action" && (
        <ActionDetailDrawer
          a={openItem.raw}
          projectName={openItem.projectName}
          contacts={resolvedContacts}
          addContact={addContact}
          today={today}
          onClose={() => setOpenUid(null)}
          setAction={(patch) => setAction?.(openItem.projectId, openItem.id, patch)}
          onOpenProject={() => navigateToItem(openItem)}
        />
      )}

      {openItem && openItem.kind !== "action" && (
        <CalendarItemDetailDrawer
          item={openItem}
          today={today}
          onClose={() => setOpenUid(null)}
          onOpenItem={() => navigateToItem(openItem)}
        />
      )}

      {/* ---------- quick-add action modal ---------- */}
      {quickAddDate !== null && canQuickAdd && (
        <QuickAddActionModal
          projects={projects}
          defaultProjectId={projectFilter !== "all" ? projectFilter : (projects[0]?.id ?? "")}
          defaultDate={quickAddDate}
          defaultContact={effectiveScope === "mine" ? myDefaultContact : null}
          contacts={resolvedContacts}
          addContact={addContact}
          today={today}
          onClose={() => setQuickAddDate(null)}
          onCreate={async (projectId, patch) => {
            const created = await addAction(projectId, patch);
            if (created) setQuickAddDate(null);
          }}
        />
      )}
    </div>
  );
}

/* ---------- Month View ---------- */

function MonthView({
  days,
  cursorMonth,
  today,
  todayKey,
  selectedDay,
  byDay,
  dragOverDay,
  canQuickAdd,
  onSelectDay,
  onShowMoreDay,
  onOpenItem,
  onQuickAdd,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}) {
  return (
    <div className="rounded-xl border border-gray-200/90 bg-white shadow-xs overflow-hidden">
      <div className="grid grid-cols-7 bg-gray-50/90 border-b border-gray-100">
        {WEEKDAYS.map((d, idx) => (
          <div
            key={d}
            className={`xb-head px-2.5 py-2 text-[0.6875rem] uppercase tracking-wider ${
              idx >= 5 ? "text-gray-400 bg-gray-50" : "text-gray-500"
            }`}
          >
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          const k = dayKey(d);
          const inMonth = d.getMonth() === cursorMonth;
          const isToday = k === todayKey;
          const isSelected = k === selectedDay;
          const isPast = d < today;
          const isWeekend = i % 7 >= 5;
          const isDragOver = dragOverDay === k;
          const list = byDay.get(k) ?? [];
          const shown = list.slice(0, 3);

          return (
            <div
              key={k}
              onClick={() => onSelectDay(k)}
              onDragOver={(e) => onDragOver(e, k)}
              onDragLeave={onDragLeave}
              onDrop={(e) => onDrop(e, k)}
              className={`group relative min-h-[7rem] p-1.5 cursor-pointer border-gray-100 transition-colors ${
                i % 7 !== 6 ? "border-r" : ""
              } ${i < 35 ? "border-b" : ""} ${
                isDragOver
                  ? "bg-[#F1F8E6]"
                  : isToday
                  ? "bg-[#F1F8E6]/45"
                  : !inMonth
                  ? "bg-gray-50/75"
                  : isWeekend
                  ? "bg-gray-50/35 hover:bg-gray-50/80"
                  : "bg-white hover:bg-gray-50/60"
              }`}
              style={
                isDragOver || isSelected
                  ? { boxShadow: `inset 0 0 0 2px ${ACCENT}` }
                  : undefined
              }
            >
              <div className="flex items-center justify-between mb-1">
                <span
                  className={`text-[0.6875rem] w-5.5 h-5.5 flex items-center justify-center rounded-full tabular-nums ${
                    isToday
                      ? "xb-head text-black"
                      : inMonth
                      ? "text-gray-700"
                      : "text-gray-300"
                  }`}
                  style={isToday ? { background: ACCENT } : undefined}
                >
                  {d.getDate()}
                </span>

                <div className="flex items-center gap-1">
                  {list.length > 0 && (
                    <span className="text-[0.625rem] text-gray-400 tabular-nums">{list.length}</span>
                  )}
                  {canQuickAdd && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onQuickAdd(k);
                      }}
                      title={`Add action on ${k}`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-0.5 text-gray-400 hover:bg-[#EAF6DA] hover:text-[#3F6B16] transition-opacity"
                    >
                      <Plus size="0.75rem" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                {shown.map((item) => {
                  const u = URGENCY[item.urgency] ?? URGENCY.medium;
                  const overdue = !item.closed && isPast;
                  const kindMeta = CALENDAR_ITEM_KINDS[item.kind];
                  const kStyle = KIND_META[item.kind];
                  const isAction = item.kind === "action";
                  return (
                    <button
                      key={item.uid}
                      type="button"
                      draggable={isAction}
                      onDragStart={(e) => onDragStart(e, item)}
                      onDragEnd={onDragEnd}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenItem(item.uid);
                      }}
                      title={`${item.title} — ${item.projectName}${isAction ? " (drag to reschedule)" : ""}`}
                      className={`flex w-full items-center gap-1 text-left rounded-md px-1.5 py-0.5 text-[0.6875rem] leading-tight transition-transform hover:-translate-y-px ${
                        item.closed ? "line-through text-gray-400 opacity-75" : ""
                      } ${isAction ? "cursor-grab active:cursor-grabbing" : ""}`}
                      style={{
                        background: item.closed ? "#F3F4F6" : u.bg,
                        color: item.closed ? undefined : overdue ? "#C81E1E" : u.fg,
                        borderLeft: `3px solid ${item.closed ? "#D1D5DB" : u.dot}`,
                      }}
                    >
                      {item.kind !== "action" && kindMeta && (
                        <span className={`shrink-0 rounded px-1 text-[0.5625rem] xb-head ${kStyle?.tagCls ?? "bg-white/80 text-gray-700"}`}>
                          {kindMeta.short}
                        </span>
                      )}
                      <span className="min-w-0 truncate">{item.title}</span>
                    </button>
                  );
                })}

                {list.length > shown.length && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onShowMoreDay(k);
                    }}
                    className="w-full text-left text-[0.625rem] xb-head text-gray-500 hover:text-[#3F6B16] px-1 pt-0.5"
                  >
                    +{list.length - shown.length} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Week View ---------- */

function WeekView({
  days,
  today,
  todayKey,
  byDay,
  dragOverDay,
  canQuickAdd,
  onOpenItem,
  onToggleClosed,
  onQuickAdd,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}) {
  return (
    <div className="rounded-xl border border-gray-200/90 bg-white shadow-xs overflow-x-auto">
      <div className="grid grid-cols-7 min-w-[54rem] divide-x divide-gray-100">
        {days.map((d, idx) => {
          const k = dayKey(d);
          const isToday = k === todayKey;
          const isPast = d < today;
          const isWeekend = idx >= 5;
          const isDragOver = dragOverDay === k;
          const list = byDay.get(k) ?? [];

          return (
            <div
              key={k}
              onDragOver={(e) => onDragOver(e, k)}
              onDragLeave={onDragLeave}
              onDrop={(e) => onDrop(e, k)}
              className={`flex flex-col min-h-[26rem] transition-colors ${
                isDragOver
                  ? "bg-[#F1F8E6]/80"
                  : isToday
                  ? "bg-[#F1F8E6]/30"
                  : isWeekend
                  ? "bg-gray-50/40"
                  : "bg-white"
              }`}
              style={isDragOver ? { boxShadow: `inset 0 0 0 2px ${ACCENT}` } : undefined}
            >
              <div className="flex items-center justify-between border-b border-gray-100 px-2.5 py-2.5 bg-gray-50/60">
                <div className="flex items-center gap-2">
                  <span
                    className={`grid h-7 w-7 place-items-center rounded-lg text-xs tabular-nums ${
                      isToday ? "xb-head text-black" : "bg-white border border-gray-200 text-gray-700 xb-head"
                    }`}
                    style={isToday ? { background: ACCENT } : undefined}
                  >
                    {d.getDate()}
                  </span>
                  <div className={`text-[0.6875rem] uppercase tracking-wide xb-head ${isToday ? "text-[#3F6B16]" : "text-gray-500"}`}>
                    {WEEKDAYS[idx]}
                  </div>
                </div>
                {canQuickAdd && (
                  <button
                    type="button"
                    onClick={() => onQuickAdd(k)}
                    title={`Add action on ${k}`}
                    className="rounded-md p-1 text-gray-400 hover:bg-[#EAF6DA] hover:text-[#3F6B16] transition-colors"
                  >
                    <Plus size="0.8125rem" />
                  </button>
                )}
              </div>

              <div className="flex-1 p-2 space-y-2">
                {list.map((item) => {
                    const u = URGENCY[item.urgency] ?? URGENCY.medium;
                    const overdue = !item.closed && isPast;
                    const kindMeta = CALENDAR_ITEM_KINDS[item.kind];
                    const kStyle = KIND_META[item.kind];
                    const isAction = item.kind === "action";

                    return (
                      <div
                        key={item.uid}
                        draggable={isAction}
                        onDragStart={(e) => onDragStart(e, item)}
                        onDragEnd={onDragEnd}
                        onClick={() => onOpenItem(item.uid)}
                        className={`group rounded-lg border bg-white p-2 shadow-2xs cursor-pointer transition-all hover:shadow-xs hover:border-gray-300 ${
                          item.closed ? "opacity-60 border-gray-100" : "border-gray-200/80"
                        } ${isAction ? "cursor-grab active:cursor-grabbing" : ""}`}
                        style={{ borderLeft: `3px solid ${item.closed ? "#D1D5DB" : u.dot}` }}
                      >
                        <div className="flex items-start gap-1.5">
                          {isAction ? (
                            <button
                              type="button"
                              onClick={(e) => onToggleClosed(e, item)}
                              title={item.closed ? "Reopen action" : "Mark action closed"}
                              className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-colors ${
                                item.closed
                                  ? "border-[#92D050] bg-[#92D050] text-black"
                                  : "border-gray-300 hover:border-[#92D050]"
                              }`}
                            >
                              {item.closed && <Check size="0.625rem" strokeWidth={3} />}
                            </button>
                          ) : (
                            <span
                              className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
                              style={{ background: u.dot }}
                            />
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1 mb-0.5">
                              {kindMeta && (
                                <span className={`rounded px-1 py-0.25 text-[0.5625rem] xb-head ${kStyle?.tagCls ?? "bg-gray-100 text-gray-600"}`}>
                                  {kindMeta.short}
                                </span>
                              )}
                              {overdue && (
                                <span className="rounded bg-red-50 px-1 text-[0.5625rem] xb-head text-[#C81E1E]">
                                  Overdue
                                </span>
                              )}
                            </div>
                            <div className={`text-xs leading-snug text-gray-800 line-clamp-3 ${item.closed ? "line-through text-gray-400" : ""}`}>
                              {item.title}
                            </div>
                            <div className="mt-1 text-[0.625rem] text-gray-400 truncate">
                              {item.projectName}
                              {item.assigneeName ? ` · ${item.assigneeName}` : ""}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                }
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Agenda View ---------- */

function AgendaView({
  buckets,
  today,
  openUid,
  canQuickAdd,
  onOpenItem,
  onToggleClosed,
  onNavigateItem,
  onQuickAdd,
}) {
  if (buckets.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200/90 bg-white px-6 py-14 text-center shadow-xs">
        <Calendar size="1.5rem" className="mx-auto text-gray-300 mb-2" />
        <p className="xb-head text-sm text-gray-600">Nothing scheduled here</p>
        {canQuickAdd && (
          <button
            type="button"
            onClick={onQuickAdd}
            className="mt-3 xb-accent xb-head inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-black!"
          >
            <Plus size="0.8125rem" /> New action
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {buckets.map((bucket) => {
        const bStyle = AGENDA_BUCKET_STYLE[bucket.key] ?? AGENDA_BUCKET_STYLE.later;
        return (
          <div key={bucket.key} className="rounded-xl border border-gray-200/90 bg-white shadow-xs overflow-hidden">
            <div className={`flex items-center justify-between px-4 py-2 border-b ${bStyle.bg}`}>
              <div className="flex items-center gap-2 xb-head text-xs uppercase tracking-wider" style={{ color: bStyle.fg }}>
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: bStyle.dot }} />
                <span>{bucket.label}</span>
              </div>
              <span className="rounded-full bg-white/80 px-2 py-0.5 text-[0.6875rem] text-gray-600 tabular-nums xb-head">
                {bucket.items.length}
              </span>
            </div>

            <div className="divide-y divide-gray-100">
              {bucket.items.map((item) => {
                const u = URGENCY[item.urgency] ?? URGENCY.medium;
                const n = daysUntil(item.dueDate, today);
                const rel = relativeDue(item.dueDate, today);
                const kindMeta = CALENDAR_ITEM_KINDS[item.kind];
                const kStyle = KIND_META[item.kind];
                const KindIcon = kStyle?.icon;
                const isAction = item.kind === "action";

                return (
                  <div
                    key={item.uid}
                    onClick={() => onOpenItem(item.uid)}
                    className={`group flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors hover:bg-gray-50/90 ${
                      openUid === item.uid ? "bg-[#F1F8E6]/50" : ""
                    }`}
                  >
                    {isAction ? (
                      <button
                        type="button"
                        onClick={(e) => onToggleClosed(e, item)}
                        title={item.closed ? "Reopen action" : "Mark action closed"}
                        className={`grid h-4.5 w-4.5 shrink-0 place-items-center rounded-full border transition-colors ${
                          item.closed
                            ? "border-[#92D050] bg-[#92D050] text-black"
                            : "border-gray-300 hover:border-[#92D050]"
                        }`}
                      >
                        {item.closed && <Check size="0.6875rem" strokeWidth={3} />}
                      </button>
                    ) : (
                      <span
                        className="grid h-5 w-5 shrink-0 place-items-center rounded-md border"
                        style={{ borderColor: "#E5E7EB" }}
                      >
                        {KindIcon && <KindIcon size="0.75rem" className="text-gray-500" />}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className={`text-sm text-gray-900 truncate ${item.closed ? "line-through text-gray-400" : ""}`}>
                        {item.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-gray-400">
                        {kindMeta && (
                          <span className={`rounded px-1.5 py-0.25 text-[0.5625rem] xb-head ${kStyle?.tagCls ?? "bg-gray-100 text-gray-600"}`}>
                            {kindMeta.label}
                          </span>
                        )}
                        <span className="text-gray-600 truncate">{item.projectName}</span>
                        {item.assigneeName && <span className="truncate">· {item.assigneeName}</span>}
                        {item.statusLabel && <span className="text-gray-400">· {item.statusLabel}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className="hidden sm:inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.625rem] xb-head"
                        style={{ background: u.bg, color: u.fg }}
                      >
                        <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: u.dot }} />
                        {u.short}
                      </span>

                      <div className="text-right min-w-[4.5rem]">
                        <div
                          className="text-xs xb-head tabular-nums"
                          style={{
                            color:
                              n == null
                                ? "#9CA3AF"
                                : !item.closed && n < 0
                                ? "#C81E1E"
                                : !item.closed && n <= 2
                                ? "#B45309"
                                : "#374151",
                          }}
                        >
                          {rel ?? (item.dueText || "No date")}
                        </div>
                        {item.dueDate && (
                          <div className="text-[0.625rem] text-gray-400 tabular-nums">{item.dueDate.slice(0, 10)}</div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigateItem(item);
                        }}
                        title={`Open in ${item.destination?.label ?? "project"}`}
                        className="opacity-0 group-hover:opacity-100 rounded-md p-1 text-gray-400 hover:bg-gray-200/70 hover:text-gray-900 transition-opacity"
                      >
                        <ArrowUpRight size="0.875rem" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- Focus Sidebar Row ---------- */

function SidebarItemRow({ item, today, active, onOpen, onToggleClosed }) {
  const u = URGENCY[item.urgency] ?? URGENCY.medium;
  const n = daysUntil(item.dueDate, today);
  const rel = relativeDue(item.dueDate, today);
  const kindMeta = CALENDAR_ITEM_KINDS[item.kind];
  const kStyle = KIND_META[item.kind];
  const isAction = item.kind === "action";

  return (
    <div
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`group flex items-start gap-2.5 px-3.5 py-2.5 cursor-pointer transition-colors hover:bg-gray-50 ${
        active ? "bg-[#F1F8E6]/60" : ""
      }`}
    >
      {isAction ? (
        <button
          type="button"
          onClick={onToggleClosed}
          title={item.closed ? "Reopen action" : "Mark action closed"}
          className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-colors ${
            item.closed
              ? "border-[#92D050] bg-[#92D050] text-black"
              : "border-gray-300 hover:border-[#92D050]"
          }`}
        >
          {item.closed && <Check size="0.625rem" strokeWidth={3} />}
        </button>
      ) : (
        <span className="mt-1.5 inline-block w-2 h-2 rounded-full shrink-0" style={{ background: u.dot }} />
      )}

      <div className="min-w-0 flex-1">
        <div className={`text-xs sm:text-[0.8125rem] leading-snug text-gray-800 line-clamp-2 ${item.closed ? "line-through text-gray-400" : ""}`}>
          {item.title}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[0.6875rem] text-gray-400">
          {item.kind !== "action" && kindMeta && (
            <span className={`shrink-0 rounded px-1 py-0.25 text-[0.5625rem] xb-head ${kStyle?.tagCls ?? "bg-gray-100 text-gray-600"}`}>
              {kindMeta.short}
            </span>
          )}
          <span className="truncate">{item.projectName}</span>
          {item.assigneeName && <span className="truncate">· {item.assigneeName}</span>}
        </div>
      </div>

      <span
        className="shrink-0 text-[0.6875rem] whitespace-nowrap tabular-nums"
        style={{
          color: n == null ? "#9CA3AF" : n < 0 ? "#C81E1E" : n <= 2 ? "#B45309" : "#6B7280",
        }}
      >
        {rel ?? (item.dueText || "No date")}
      </span>
    </div>
  );
}

/* ---------- Slide-Over Drawers ---------- */

function ActionDetailDrawer({
  a,
  projectName,
  contacts,
  addContact,
  today,
  onClose,
  setAction,
  onOpenProject,
}) {
  const n = daysUntil(a.dueDate, today);
  const presets = useMemo(() => getQuickDatePresets(today), [today]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white h-full shadow-2xl border-l border-gray-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5 bg-gray-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.625rem] xb-head ${KIND_META.action.pillCls}`}>
              <ListChecks size="0.6875rem" /> Action
            </span>
            <span className="text-[0.6875rem] uppercase tracking-wide text-gray-500 xb-head truncate">
              {projectName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-200/70 hover:text-gray-900"
            title="Close (Esc)"
          >
            <X size="0.9375rem" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <div>
            <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1.5">
              Description
            </label>
            <textarea
              value={a.text}
              onChange={(e) => setAction({ text: e.target.value })}
              rows={3}
              placeholder="Describe action or decision…"
              className={`w-full resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 outline-none focus:border-[#92D050] transition-colors ${
                a.closed ? "line-through text-gray-400 bg-gray-50" : "bg-white"
              }`}
            />
          </div>

          <div>
            <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1.5">
              Urgency
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {URGENCY_ORDER.map((k) => {
                const u = URGENCY[k];
                const on = (a.urgency ?? "medium") === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setAction({ urgency: k })}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs border transition-colors ${
                      on ? "xb-head shadow-2xs" : "hover:bg-gray-50"
                    }`}
                    style={
                      on
                        ? { background: u.bg, color: u.fg, borderColor: u.dot }
                        : { borderColor: "#E5E7EB", color: "#6B7280" }
                    }
                  >
                    <span className="inline-block w-2 h-2 rounded-full" style={{ background: u.dot }} />
                    <span>{u.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head">
                Due date
              </label>
              {n != null && !a.closed && (
                <span
                  className="text-[0.6875rem] xb-head"
                  style={{ color: n < 0 ? "#C81E1E" : n <= 2 ? "#B45309" : "#4F7A1F" }}
                >
                  {relativeDue(a.dueDate, today)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={a.dueDate ?? ""}
                onChange={(e) => setAction({ dueDate: e.target.value || null })}
                className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-[#92D050]"
              />
              {!a.dueDate && a.due && (
                <span className="text-xs text-gray-400">“{a.due}”</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {presets.map((p) => {
                const active = a.dueDate === p.value;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setAction({ dueDate: p.value })}
                    className={`rounded-md border px-2 py-1 text-[0.6875rem] transition-colors ${
                      active
                        ? "border-[#92D050] bg-[#F1F8E6] text-[#3F6B16] xb-head"
                        : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
              {a.dueDate && (
                <button
                  type="button"
                  onClick={() => setAction({ dueDate: null })}
                  className="rounded-md px-2 py-1 text-[0.6875rem] text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1.5">
              Owner
            </label>
            <ContactPicker
              value={a.owner ?? ""}
              contactId={a.assigneeId ?? null}
              contacts={contacts}
              placeholder="Search or add contact…"
              onTextChange={(v) => setAction({ owner: v, assigneeId: null })}
              onSelect={(c) => setAction({ assigneeId: c.id, owner: c.name })}
              onClear={() => setAction({ assigneeId: null })}
              onCreateContact={addContact}
              inputClassName="w-full rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-800 outline-none focus:border-[#92D050]"
            />
          </div>

          <div className="rounded-xl border border-gray-100 bg-gray-50/70 px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="text-gray-400">Status</span>
            <span className="xb-head text-gray-700">
              {a.closed ? "Closed" : a.status === "carried" ? "Carried over" : "New this week"}
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-gray-100 px-5 py-3.5 bg-gray-50/70 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenProject}
            className="inline-flex items-center gap-1 text-xs text-gray-500! hover:text-black!"
          >
            <span>Open in project actions</span>
            <ArrowUpRight size="0.8125rem" />
          </button>
          <button
            type="button"
            onClick={() => setAction({ closed: !a.closed })}
            className="xb-head inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs transition-colors"
            style={a.closed ? { background: "#E5E7EB", color: "#374151" } : { background: ACCENT, color: "#000" }}
          >
            <Check size="0.8125rem" />
            <span>{a.closed ? "Reopen" : "Mark closed"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function CalendarItemDetailDrawer({ item, today, onClose, onOpenItem }) {
  const kindMeta = CALENDAR_ITEM_KINDS[item.kind] ?? { label: "Item" };
  const kStyle = KIND_META[item.kind];
  const KindIcon = kStyle?.icon;
  const n = daysUntil(item.dueDate, today);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white h-full shadow-2xl border-l border-gray-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5 bg-gray-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.625rem] xb-head shrink-0 ${kStyle?.pillCls ?? "bg-gray-100 text-gray-700 border-gray-200"}`}>
              {KindIcon && <KindIcon size="0.6875rem" />}
              {kindMeta.label}
            </span>
            <span className="text-[0.6875rem] uppercase tracking-wide text-gray-500 xb-head truncate">
              {item.projectName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-200/70 hover:text-gray-900"
            title="Close (Esc)"
          >
            <X size="0.9375rem" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <h3 className="xb-head text-base text-gray-900 leading-snug">{item.title}</h3>

          <div className="rounded-xl border border-gray-100 bg-gray-50/60 divide-y divide-gray-100 text-xs">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-gray-400">Assigned to</span>
              <span className="xb-head text-gray-800">
                {item.assigneeName || <span className="text-gray-300 font-normal">Unassigned</span>}
              </span>
            </div>

            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-gray-400">Due date</span>
              <span className="xb-head text-gray-800 tabular-nums">
                {item.dueDate ? (
                  <>
                    {item.dueDate}
                    {n != null && (
                      <span
                        className="ml-2"
                        style={{ color: n < 0 && !item.closed ? "#C81E1E" : "#6B7280" }}
                      >
                        ({relativeDue(item.dueDate, today)})
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-gray-300 font-normal">No due date</span>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-gray-400">Status</span>
              <span className="xb-head text-gray-800">{item.statusLabel || "Open"}</span>
            </div>
          </div>
        </div>

        <div className="border-t border-gray-100 px-5 py-3.5 bg-gray-50/70 flex items-center justify-end">
          <button
            type="button"
            onClick={onOpenItem}
            className="xb-accent xb-head inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs text-black!"
          >
            <span>Open in {item.destination?.label ?? "project"}</span>
            <ArrowUpRight size="0.8125rem" />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Quick-Add Action Modal ---------- */

function QuickAddActionModal({
  projects,
  defaultProjectId,
  defaultDate,
  defaultContact,
  contacts,
  addContact,
  today,
  onClose,
  onCreate,
}) {
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState(defaultDate || "");
  const [urgency, setUrgency] = useState("medium");
  const [owner, setOwner] = useState(defaultContact?.name ?? "");
  const [assigneeId, setAssigneeId] = useState(defaultContact?.id ?? null);
  const [saving, setSaving] = useState(false);

  const presets = useMemo(() => getQuickDatePresets(today), [today]);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!projectId || !text.trim() || saving) return;
    setSaving(true);
    try {
      await onCreate(projectId, {
        text: text.trim(),
        dueDate: dueDate || null,
        urgency,
        owner: owner.trim(),
        assigneeId: assigneeId ?? null,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[1px] p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-gray-200 overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5 bg-gray-50/70">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded-md bg-[#EAF6DA] text-[#3F6B16]">
              <Plus size="0.875rem" />
            </span>
            <h3 className="xb-head text-sm text-gray-900">New action</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-gray-400 hover:bg-gray-200/70 hover:text-gray-900"
          >
            <X size="0.875rem" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div>
            <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1">
              Project
            </label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-800 outline-none focus:border-[#92D050]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name || "Untitled project"}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1">
              Action / decision
            </label>
            <textarea
              autoFocus
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="What needs to happen? (Ctrl/Cmd+Enter to save)"
              className="w-full resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 outline-none focus:border-[#92D050]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1">
                Due date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-[#92D050]"
              />
            </div>

            <div>
              <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1">
                Owner
              </label>
              <ContactPicker
                value={owner}
                contactId={assigneeId}
                contacts={contacts}
                placeholder="Assign owner…"
                onTextChange={(v) => {
                  setOwner(v);
                  setAssigneeId(null);
                }}
                onSelect={(c) => {
                  setAssigneeId(c.id);
                  setOwner(c.name);
                }}
                onClear={() => setAssigneeId(null)}
                onCreateContact={addContact}
                inputClassName="w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-[#92D050]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setDueDate(p.value)}
                className={`rounded-md border px-2 py-0.5 text-[0.6875rem] ${
                  dueDate === p.value
                    ? "border-[#92D050] bg-[#F1F8E6] text-[#3F6B16] xb-head"
                    : "border-gray-200 text-gray-600 hover:bg-gray-50"
                }`}
              >
                {p.label}
              </button>
            ))}
            {dueDate && (
              <button
                type="button"
                onClick={() => setDueDate("")}
                className="rounded-md px-2 py-0.5 text-[0.6875rem] text-gray-400 hover:bg-gray-100"
              >
                No date
              </button>
            )}
          </div>

          <div>
            <label className="block text-[0.6875rem] uppercase tracking-wide text-gray-400 xb-head mb-1">
              Urgency
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {URGENCY_ORDER.map((k) => {
                const u = URGENCY[k];
                const on = urgency === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setUrgency(k)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs border transition-colors ${
                      on ? "xb-head" : "hover:bg-gray-50"
                    }`}
                    style={
                      on
                        ? { background: u.bg, color: u.fg, borderColor: u.dot }
                        : { borderColor: "#E5E7EB", color: "#6B7280" }
                    }
                  >
                    <span className="inline-block w-2 h-2 rounded-full" style={{ background: u.dot }} />
                    <span>{u.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-3 bg-gray-50/70">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-200/70"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !text.trim() || !projectId}
            className="xb-accent xb-head rounded-lg px-4 py-1.5 text-xs text-black! disabled:opacity-50"
          >
            {saving ? "Adding…" : "Add action"}
          </button>
        </div>
      </form>
    </div>
  );
}
