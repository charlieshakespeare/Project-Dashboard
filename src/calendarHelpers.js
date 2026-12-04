import { CALENDAR_ITEM_KINDS } from "./calendarItems.js";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Local-time YYYY-MM-DD key from a Date instance. */
export function dayKey(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Parse a YYYY-MM-DD prefix into a local midnight Date (never UTC). */
export function parseKey(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Midnight local time for today (or a supplied epoch ms). */
export function startOfToday(nowMs = Date.now()) {
  const t = new Date(nowMs);
  t.setHours(0, 0, 0, 0);
  return t;
}

/** Signed integer days from `today` to `dueDate` (negative = overdue). */
export function daysUntil(dueDate, today = startOfToday()) {
  const d = parseKey(dueDate);
  if (!d) return null;
  return Math.round((d - today) / 86400000);
}

/** Human-friendly relative due date label. */
export function relativeDue(dueDate, today = startOfToday()) {
  const n = daysUntil(dueDate, today);
  if (n == null) return null;
  if (n < 0) return `${-n}d overdue`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 7) return `in ${n}d`;
  return parseKey(dueDate).toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}

/** Monday-first 6x7 (42-day) grid covering the given month. */
export function monthGrid(year, month) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - offset);
  return Array.from(
    { length: 42 },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
  );
}

/** Monday-first 7-day grid covering the week containing `anchorDate`. */
export function weekGrid(anchorDate) {
  const anchor = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate());
  const offset = (anchor.getDay() + 6) % 7;
  const monday = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - offset);
  return Array.from(
    { length: 7 },
    (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i),
  );
}

/** Concise label for a 7-day week array, e.g. "7 – 13 Dec 2026" or "30 Nov – 6 Dec 2026". */
export function formatWeekRange(days) {
  if (!days || days.length === 0) return "";
  const first = days[0];
  const last = days[days.length - 1];
  const sameYear = first.getFullYear() === last.getFullYear();
  const sameMonth = sameYear && first.getMonth() === last.getMonth();
  if (sameMonth) {
    const monthYear = last.toLocaleDateString(undefined, { month: "short", year: "numeric" });
    return `${first.getDate()} – ${last.getDate()} ${monthYear}`;
  }
  if (sameYear) {
    const a = first.toLocaleDateString(undefined, { day: "numeric", month: "short" });
    const b = last.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    return `${a} – ${b}`;
  }
  const a = first.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const b = last.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return `${a} – ${b}`;
}

/** Quick-reschedule date presets anchored to `today` (Next Mon is strictly after today). */
export function getQuickDatePresets(today = startOfToday()) {
  const addDays = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  // Days until the strictly upcoming Monday (1..7)
  const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
  const daysToNextMon = dayOfWeek === 1 ? 7 : (8 - dayOfWeek) % 7;

  return [
    { key: "today", label: "Today", value: dayKey(today) },
    { key: "tomorrow", label: "Tomorrow", value: dayKey(addDays(1)) },
    { key: "plus3", label: "+3 days", value: dayKey(addDays(3)) },
    { key: "next_mon", label: "Next Mon", value: dayKey(addDays(daysToNextMon)) },
  ];
}

/** Summary counts across open items for the KPI quick-filter strip. */
export function computeCalendarStats(items, today = startOfToday()) {
  let overdue = 0;
  let dueToday = 0;
  let thisWeek = 0;
  let unscheduled = 0;
  let totalOpen = 0;

  for (const item of items ?? []) {
    if (item.closed) continue;
    totalOpen += 1;
    const n = daysUntil(item.dueDate, today);
    if (n == null) {
      unscheduled += 1;
    } else {
      if (n < 0) overdue += 1;
      if (n === 0) dueToday += 1;
      if (n >= 0 && n <= 6) thisWeek += 1;
    }
  }

  return { overdue, dueToday, thisWeek, unscheduled, totalOpen };
}

/** Matches an item against one of the KPI quick-filter keys (null matches all). */
export function matchesQuickStatFilter(item, statFilter, today = startOfToday()) {
  if (!statFilter) return true;
  if (item.closed) return false;
  const n = daysUntil(item.dueDate, today);
  switch (statFilter) {
    case "overdue":
      return n != null && n < 0;
    case "today":
      return n === 0;
    case "week":
      return n != null && n >= 0 && n <= 6;
    case "unscheduled":
      return n == null;
    default:
      return true;
  }
}

/** Case-insensitive search across title, project, assignee, status, and kind label. */
export function matchesSearchQuery(item, query) {
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return true;
  const kindLabel = CALENDAR_ITEM_KINDS[item.kind]?.label ?? "";
  const haystack = [
    item.title,
    item.projectName,
    item.assigneeName,
    item.statusLabel,
    kindLabel,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

const AGENDA_BUCKETS = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "this_week", label: "Later this week" },
  { key: "next_week", label: "Next week" },
  { key: "later", label: "Later" },
  { key: "unscheduled", label: "No due date" },
];

/** Groups items into ordered non-empty chronological agenda sections. */
export function groupAgendaItems(items, compareFn, today = startOfToday()) {
  const map = new Map(AGENDA_BUCKETS.map((b) => [b.key, []]));

  // End of current Mon-Sun week (days remaining until Sunday inclusive)
  const offsetFromMon = (today.getDay() + 6) % 7;
  const daysToSunday = 6 - offsetFromMon;
  const daysToNextSunday = daysToSunday + 7;

  for (const item of items ?? []) {
    const n = daysUntil(item.dueDate, today);
    let bucketKey;
    if (n == null) bucketKey = "unscheduled";
    else if (n < 0) bucketKey = "overdue";
    else if (n === 0) bucketKey = "today";
    else if (n === 1) bucketKey = "tomorrow";
    else if (n <= daysToSunday) bucketKey = "this_week";
    else if (n <= daysToNextSunday) bucketKey = "next_week";
    else bucketKey = "later";
    map.get(bucketKey).push(item);
  }

  return AGENDA_BUCKETS
    .map((b) => {
      const rows = map.get(b.key);
      if (compareFn && rows.length > 1) rows.sort(compareFn);
      return { ...b, items: rows };
    })
    .filter((b) => b.items.length > 0);
}
