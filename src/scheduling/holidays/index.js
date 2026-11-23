import qld from "./qld.json";

/** Flat list of {date, name, partialDay?} for the given years (numbers or strings), skipping years not in the bundle. */
export function publicHolidaysForYears(years) {
  const out = [];
  for (const y of years) {
    const rows = qld.publicHolidays[String(y)];
    if (rows) out.push(...rows);
  }
  return out;
}

/** locality: "ekka" | "dalby_chinchilla". Same shape as publicHolidaysForYears; empty until dates are added to qld.json. */
export function showDaysForLocality(locality, years) {
  const all = qld.showDays[locality] ?? [];
  const yearSet = new Set(years.map(String));
  return all.filter((h) => yearSet.has(h.date.slice(0, 4)));
}

export function showDayLocalities() {
  return Object.keys(qld.showDays);
}

export function holidaysSource() {
  return { source: qld.source, retrievedAt: qld.retrievedAt, note: qld.note };
}

/**
 * Maps {date, name, partialDay?} rows to the schedule_calendar_exceptions row shape
 * (a single day, non-working). Partial-day entries (e.g. Christmas Eve's 6pm-midnight
 * retail restriction) are not full non-working days and are skipped unless explicitly
 * requested — a real public holiday import shouldn't silently block a normal working day.
 */
export function holidaysToExceptionRows(holidays, { includePartialDay = false } = {}) {
  return holidays
    .filter((h) => includePartialDay || !h.partialDay)
    .map((h) => ({ start_date: h.date, end_date: h.date, name: h.name, working: false, intervals: null }));
}
