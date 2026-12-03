import { useMemo, useState, useEffect } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, Check, X, ArrowUpRight, Flame } from "lucide-react";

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

/** Small select-style urgency picker, reused by the project Actions table. */
export function UrgencySelect({ value, onChange, compact = false }) {
  const u = URGENCY[value] ?? URGENCY.medium;
  return (
    <select
      value={value ?? "medium"}
      onChange={(e) => onChange(e.target.value)}
      title="Urgency"
      className={`rounded border-0 outline-none cursor-pointer ${compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs"}`}
      style={{ background: u.bg, color: u.fg }}
    >
      {URGENCY_ORDER.map((k) => <option key={k} value={k}>{URGENCY[k].label}</option>)}
    </select>
  );
}

/* ---------- date helpers (all local-time, keyed as YYYY-MM-DD) ---------- */

function dayKey(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
function parseKey(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function startOfToday() {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return t;
}
function daysUntil(dueDate) {
  const d = parseKey(dueDate);
  if (!d) return null;
  return Math.round((d - startOfToday()) / 86400000);
}
function relativeDue(dueDate) {
  const n = daysUntil(dueDate);
  if (n == null) return null;
  if (n < 0) return `${-n}d overdue`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 7) return `in ${n}d`;
  return parseKey(dueDate).toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}
// Monday-first 6x7 grid covering the given month.
function monthGrid(year, month) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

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

export default function ActionsCalendar({ state, currentUser, setAction, onOpenProject }) {
  const today = startOfToday();
  const [cursor, setCursor] = useState(() => ({ y: today.getFullYear(), m: today.getMonth() }));
  const [selectedDay, setSelectedDay] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [showClosed, setShowClosed] = useState(false);
  const [projectFilter, setProjectFilter] = useState("all");

  // Which contacts are "me": linked by user id, or by matching email.
  const myContactIds = useMemo(() => {
    const email = (currentUser?.email ?? "").toLowerCase();
    return new Set(
      (state.contacts ?? [])
        .filter((c) => (c.userId && c.userId === currentUser?.id) || (email && (c.email ?? "").toLowerCase() === email))
        .map((c) => c.id)
    );
  }, [state.contacts, currentUser]);

  // Flatten every action across the program, tagged with its project.
  const allActions = useMemo(() => state.projects.flatMap((p) =>
    p.actions.map((a) => ({ ...a, projectId: p.id, projectName: p.name || "Untitled project" }))
  ), [state.projects]);

  const hasMine = allActions.some((a) => a.assigneeId && myContactIds.has(a.assigneeId));
  const [scope, setScope] = useState(null); // null = not chosen yet → default below
  const effectiveScope = scope ?? (hasMine ? "mine" : "all");

  const visible = allActions.filter((a) =>
    (showClosed || !a.closed)
    && (effectiveScope === "all" || (a.assigneeId && myContactIds.has(a.assigneeId)))
    && (projectFilter === "all" || a.projectId === projectFilter)
  );

  const byDay = useMemo(() => {
    const map = new Map();
    for (const a of visible) {
      if (!a.dueDate) continue;
      const k = a.dueDate.slice(0, 10);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(a);
    }
    for (const list of map.values()) list.sort(compareByPriority);
    return map;
  }, [visible]);

  const days = monthGrid(cursor.y, cursor.m);
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const shiftMonth = (delta) => setCursor(({ y, m }) => {
    const d = new Date(y, m + delta, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const goToday = () => { setCursor({ y: today.getFullYear(), m: today.getMonth() }); setSelectedDay(null); };

  const openAction = allActions.find((a) => a.id === openId) ?? null;
  const todayKey = dayKey(today);

  // Sidebar list: open actions only (closed ones don't need working on),
  // optionally narrowed to a clicked day, grouped by urgency.
  const sidebarActions = visible
    .filter((a) => !a.closed)
    .filter((a) => !selectedDay || (a.dueDate ?? "").slice(0, 10) === selectedDay)
    .sort(compareByPriority);
  const overdueCount = visible.filter((a) => !a.closed && (daysUntil(a.dueDate) ?? 0) < 0).length;

  return (
    <div className="flex gap-4 items-start">
      {/* ---------- calendar ---------- */}
      <section className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <h2 className="xb-head text-sm text-gray-700 flex items-center gap-2"><CalendarDays size={15} /> Calendar</h2>
            <div className="flex items-center gap-1 ml-2">
              <button onClick={() => shiftMonth(-1)} className="rounded p-1 text-gray-500 hover:bg-gray-100" title="Previous month"><ChevronLeft size={16} /></button>
              <button onClick={goToday} className="rounded border border-gray-200 px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-50">Today</button>
              <button onClick={() => shiftMonth(1)} className="rounded p-1 text-gray-500 hover:bg-gray-100" title="Next month"><ChevronRight size={16} /></button>
            </div>
            <span className="xb-head text-sm text-gray-800 ml-1">{monthLabel}</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <div className="flex rounded border border-gray-200 overflow-hidden">
              {[["mine", "My actions"], ["all", "All actions"]].map(([k, label]) => (
                <button key={k} onClick={() => setScope(k)}
                  className="px-2 py-1"
                  style={effectiveScope === k ? { background: ACCENT, color: "#000" } : { color: "#6B7280" }}>
                  {label}
                </button>
              ))}
            </div>
            <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}
              className="rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 outline-none">
              <option value="all">All projects</option>
              {state.projects.map((p) => <option key={p.id} value={p.id}>{p.name || "Untitled project"}</option>)}
            </select>
            <label className="flex items-center gap-1 text-gray-500 cursor-pointer select-none">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed
            </label>
          </div>
        </div>

        {effectiveScope === "mine" && !hasMine && (
          <p className="mb-2 text-xs text-gray-400">
            No actions are assigned to you yet — actions count as yours when their owner is a contact linked to your account or email.
          </p>
        )}

        <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
          <div className="grid grid-cols-7 bg-gray-50 border-b border-gray-100">
            {WEEKDAYS.map((d) => <div key={d} className="xb-head px-2 py-1.5 text-[11px] uppercase tracking-wide text-gray-400">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d, i) => {
              const k = dayKey(d);
              const inMonth = d.getMonth() === cursor.m;
              const isToday = k === todayKey;
              const isSelected = k === selectedDay;
              const isPast = d < today;
              const list = byDay.get(k) ?? [];
              const shown = list.slice(0, 3);
              return (
                <div key={k}
                  onClick={() => setSelectedDay(isSelected ? null : k)}
                  className={`min-h-[104px] p-1.5 cursor-pointer border-gray-100 ${i % 7 !== 6 ? "border-r" : ""} ${i < 35 ? "border-b" : ""} ${inMonth ? "bg-white" : "bg-gray-50/60"} hover:bg-gray-50`}
                  style={isSelected ? { boxShadow: `inset 0 0 0 2px ${ACCENT}` } : undefined}>
                  <div className="flex items-center justify-between mb-1">
                    <span className={`text-[11px] w-5 h-5 flex items-center justify-center rounded-full ${isToday ? "xb-head text-black" : inMonth ? "text-gray-600" : "text-gray-300"}`}
                      style={isToday ? { background: ACCENT } : undefined}>
                      {d.getDate()}
                    </span>
                    {list.length > 0 && <span className="text-[10px] text-gray-300">{list.length}</span>}
                  </div>
                  <div className="space-y-0.5">
                    {shown.map((a) => {
                      const u = URGENCY[a.urgency] ?? URGENCY.medium;
                      const overdue = !a.closed && isPast;
                      return (
                        <button key={a.id}
                          onClick={(e) => { e.stopPropagation(); setOpenId(a.id); }}
                          title={`${a.text || "Untitled action"} — ${a.projectName}`}
                          className={`block w-full text-left truncate rounded px-1 py-0.5 text-[11px] leading-tight ${a.closed ? "line-through text-gray-400" : ""}`}
                          style={{ background: a.closed ? "#F9FAFB" : u.bg, color: a.closed ? undefined : overdue ? "#C81E1E" : u.fg, borderLeft: `3px solid ${a.closed ? "#D1D5DB" : u.dot}` }}>
                          {a.text || "Untitled action"}
                        </button>
                      );
                    })}
                    {list.length > shown.length && (
                      <div className="text-[10px] text-gray-400 px-1">+{list.length - shown.length} more</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-3 text-[11px] text-gray-400">
          {URGENCY_ORDER.map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: URGENCY[k].dot }} /> {URGENCY[k].label}
            </span>
          ))}
          <span className="ml-auto">Click a day to filter the list · click an action to edit it</span>
        </div>
      </section>

      {/* ---------- urgency sidebar ---------- */}
      <aside className="w-80 shrink-0 rounded-lg border border-gray-200 bg-white sticky top-0 max-h-[calc(100vh-120px)] flex flex-col">
        <div className="px-3 py-2 border-b border-gray-100">
          <div className="flex items-center justify-between">
            <h3 className="xb-head text-sm text-gray-700 flex items-center gap-1.5"><Flame size={14} /> Work on first</h3>
            <span className="text-[11px] text-gray-400">{sidebarActions.length} open</span>
          </div>
          {selectedDay ? (
            <div className="mt-1 flex items-center gap-1 text-[11px] text-gray-500">
              Due {parseKey(selectedDay).toLocaleDateString(undefined, { weekday: "short", day: "2-digit", month: "short" })}
              <button onClick={() => setSelectedDay(null)} className="ml-1 rounded px-1 text-gray-400 hover:text-black hover:bg-gray-100" title="Show all"><X size={11} /></button>
            </div>
          ) : overdueCount > 0 ? (
            <div className="mt-1 text-[11px]" style={{ color: "#C81E1E" }}>{overdueCount} overdue</div>
          ) : null}
        </div>
        <div className="overflow-y-auto">
          {sidebarActions.length === 0 && <p className="px-3 py-6 text-center text-xs text-gray-300">Nothing to work on here.</p>}
          {URGENCY_ORDER.map((level) => {
            const rows = sidebarActions.filter((a) => (a.urgency ?? "medium") === level);
            if (!rows.length) return null;
            const u = URGENCY[level];
            return (
              <div key={level}>
                <div className="xb-head sticky top-0 z-[1] px-3 py-1 text-[11px] uppercase tracking-wide bg-gray-50" style={{ color: u.fg }}>
                  {u.label} · {rows.length}
                </div>
                {rows.map((a) => {
                  const n = daysUntil(a.dueDate);
                  const rel = relativeDue(a.dueDate);
                  return (
                    <button key={a.id} onClick={() => setOpenId(a.id)}
                      className={`block w-full text-left px-3 py-2 border-t border-gray-50 hover:bg-gray-50 ${openId === a.id ? "bg-gray-50" : ""}`}>
                      <div className="flex items-start gap-2">
                        <span className="mt-1.5 inline-block w-2 h-2 rounded-full shrink-0" style={{ background: u.dot }} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-gray-800 line-clamp-2">{a.text || "Untitled action"}</div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-gray-400">
                            <span className="truncate">{a.projectName}</span>
                            {a.owner && <span className="truncate">· {a.owner}</span>}
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] whitespace-nowrap"
                          style={{ color: n == null ? "#D1D5DB" : n < 0 ? "#C81E1E" : n <= 2 ? "#B45309" : "#6B7280" }}>
                          {rel ?? (a.due || "No date")}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </aside>

      {openAction && (
        <ActionDetail a={openAction} onClose={() => setOpenId(null)}
          setAction={(patch) => setAction(openAction.projectId, openAction.id, patch)}
          onOpenProject={() => onOpenProject(openAction.projectId)} />
      )}
    </div>
  );
}

function ActionDetail({ a, onClose, setAction, onOpenProject }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const n = daysUntil(a.dueDate);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="w-full max-w-md rounded-lg bg-white shadow-xl p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="text-[11px] uppercase tracking-wide text-gray-400 xb-head">{a.projectName}</div>
          <button onClick={onClose} className="rounded p-1 text-gray-400 hover:text-black hover:bg-gray-100"><X size={14} /></button>
        </div>
        <textarea value={a.text} onChange={(e) => setAction({ text: e.target.value })} rows={3}
          placeholder="describe action or decision"
          className={`mt-1 w-full resize-none rounded border border-gray-200 px-2 py-1.5 text-sm outline-none focus:border-gray-400 ${a.closed ? "line-through text-gray-400" : ""}`} />

        <div className="mt-3 grid grid-cols-[90px_1fr] items-center gap-y-2.5 text-sm">
          <span className="text-xs text-gray-400">Urgency</span>
          <div className="flex gap-1">
            {URGENCY_ORDER.map((k) => {
              const u = URGENCY[k];
              const on = (a.urgency ?? "medium") === k;
              return (
                <button key={k} onClick={() => setAction({ urgency: k })}
                  className="rounded px-2 py-1 text-xs border"
                  style={on ? { background: u.bg, color: u.fg, borderColor: u.dot } : { borderColor: "#E5E7EB", color: "#9CA3AF" }}>
                  {u.label}
                </button>
              );
            })}
          </div>

          <span className="text-xs text-gray-400">Due</span>
          <div className="flex items-center gap-2">
            <input type="date" value={a.dueDate ?? ""} onChange={(e) => setAction({ dueDate: e.target.value || null })}
              className="rounded border border-gray-200 px-2 py-1 text-xs outline-none" />
            {n != null && <span className="text-[11px]" style={{ color: n < 0 ? "#C81E1E" : "#6B7280" }}>{relativeDue(a.dueDate)}</span>}
            {!a.dueDate && a.due && <span className="text-[11px] text-gray-400">“{a.due}”</span>}
          </div>

          <span className="text-xs text-gray-400">Owner</span>
          <span className="text-sm text-gray-700">{a.owner || <span className="text-gray-300">Unassigned</span>}</span>

          <span className="text-xs text-gray-400">Status</span>
          <span className="text-sm text-gray-700">{a.closed ? "Closed" : a.status === "carried" ? "Carried over" : "New this week"}</span>
        </div>

        <div className="mt-4 flex items-center justify-between">
          <button onClick={onOpenProject} className="flex items-center gap-1 text-xs text-gray-500 hover:text-black">
            Open in project actions <ArrowUpRight size={12} />
          </button>
          <button onClick={() => setAction({ closed: !a.closed })}
            className="xb-head flex items-center gap-1 rounded px-3 py-1.5 text-xs"
            style={a.closed ? { background: "#F3F4F6", color: "#374151" } : { background: ACCENT, color: "#000" }}>
            <Check size={13} /> {a.closed ? "Reopen" : "Mark closed"}
          </button>
        </div>
      </div>
    </div>
  );
}
