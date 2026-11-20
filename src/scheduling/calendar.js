/**
 * Working-time calendar.
 *
 * Calendar = {
 *   week: { 1: [{from,to}, ...], ..., 7: [...] },  // DayType 1=Sunday..7=Saturday (MSPDI's own numbering, kept as-is
 *                                                    rather than translated to JS's 0=Sunday Date.getDay() convention,
 *                                                    to avoid an off-by-one anywhere a raw MSPDI DayType is compared)
 *   exceptions: [{ startMin, endMin, working, intervals? }],  // startMin/endMin from time.toMinutes(), inclusive range
 * }
 * `from`/`to` are minute-of-day (0-1439). All absolute times are the integer
 * minutes produced by time.js's toMinutes() — never a JS Date used for maths.
 */

const MINUTES_PER_CALENDAR_DAY = 24 * 60;
const SEARCH_HORIZON_DAYS = 366 * 10; // bounded loop safety net, not a real limit on project length

function dayType(absMin) {
  // epoch (Date.UTC(1970,0,1)) is itself a Thursday; JS getUTCDay() is already
  // 0=Sunday..6=Saturday, so DayType is just +1.
  return new Date(absMin * 60000).getUTCDay() + 1;
}
function minuteOfDay(absMin) {
  return ((absMin % MINUTES_PER_CALENDAR_DAY) + MINUTES_PER_CALENDAR_DAY) % MINUTES_PER_CALENDAR_DAY;
}
function dayStart(absMin) {
  return absMin - minuteOfDay(absMin);
}

function intervalsForDay(cal, ds) {
  for (const ex of cal.exceptions) {
    if (ds >= dayStart(ex.startMin) && ds <= ex.endMin) {
      if (!ex.working) return [];
      return ex.intervals && ex.intervals.length ? ex.intervals : (cal.week[dayType(ds)] ?? []);
    }
  }
  return cal.week[dayType(ds)] ?? [];
}

/** MS Project's own "Standard" base calendar: Mon-Fri 08:00-12:00, 13:00-17:00. */
export function defaultCalendar() {
  const workDay = [{ from: 8 * 60, to: 12 * 60 }, { from: 13 * 60, to: 17 * 60 }];
  return {
    week: { 1: [], 2: workDay, 3: workDay, 4: workDay, 5: workDay, 6: workDay, 7: [] },
    exceptions: [],
  };
}

export function isWorking(cal, absMin) {
  const mod = minuteOfDay(absMin);
  return intervalsForDay(cal, dayStart(absMin)).some((iv) => mod >= iv.from && mod < iv.to);
}

/** Snaps forward to the next working minute (inclusive — if absMin is already working, returns it unchanged). */
export function nextWorkingStart(cal, absMin) {
  let t = absMin;
  for (let guard = 0; guard < SEARCH_HORIZON_DAYS; guard++) {
    const ds = dayStart(t);
    const mod = minuteOfDay(t);
    for (const iv of intervalsForDay(cal, ds)) {
      if (mod <= iv.from) return ds + iv.from;
      if (mod < iv.to) return t;
    }
    t = ds + MINUTES_PER_CALENDAR_DAY;
  }
  throw new Error("nextWorkingStart: no working time found within the search horizon — check the calendar.");
}

/** Snaps backward to the end of the working period at-or-before absMin (a finish lands at 17:00 Friday, not 08:00 Monday). */
export function prevWorkingEnd(cal, absMin) {
  let t = absMin;
  for (let guard = 0; guard < SEARCH_HORIZON_DAYS; guard++) {
    const ds = dayStart(t);
    const mod = minuteOfDay(t);
    const intervals = intervalsForDay(cal, ds);
    for (let i = intervals.length - 1; i >= 0; i--) {
      const iv = intervals[i];
      if (mod >= iv.to) return ds + iv.to;
      if (mod > iv.from) return t;
    }
    t = ds - 1;
  }
  throw new Error("prevWorkingEnd: no working time found within the search horizon — check the calendar.");
}

/** Working minutes in [a, b) — the building block total/free float reduce to. */
export function workingBetween(cal, a, b) {
  if (b <= a) return 0;
  let total = 0;
  let ds = dayStart(a);
  const lastDs = dayStart(b - 1);
  while (ds <= lastDs) {
    for (const iv of intervalsForDay(cal, ds)) {
      const overlapStart = Math.max(a, ds + iv.from);
      const overlapEnd = Math.min(b, ds + iv.to);
      if (overlapEnd > overlapStart) total += overlapEnd - overlapStart;
    }
    ds += MINUTES_PER_CALENDAR_DAY;
  }
  return total;
}

/**
 * Adds `duration` working minutes to absMin (negative duration walks
 * backward, used by the backward pass / negative lag) and returns the
 * resulting absolute minute.
 */
export function addWorking(cal, absMin, duration) {
  if (duration === 0) return absMin;
  if (duration > 0) {
    let t = nextWorkingStart(cal, absMin);
    let remaining = duration;
    for (let guard = 0; guard < SEARCH_HORIZON_DAYS; guard++) {
      const ds = dayStart(t);
      const mod = minuteOfDay(t);
      for (const iv of intervalsForDay(cal, ds)) {
        if (iv.to <= mod) continue;
        const start = Math.max(mod, iv.from);
        const avail = iv.to - start;
        if (remaining <= avail) return ds + start + remaining;
        remaining -= avail;
      }
      t = nextWorkingStart(cal, ds + MINUTES_PER_CALENDAR_DAY);
    }
    throw new Error("addWorking: exceeded the search horizon — check the calendar.");
  }
  let t = prevWorkingEnd(cal, absMin);
  let remaining = -duration;
  for (let guard = 0; guard < SEARCH_HORIZON_DAYS; guard++) {
    // mod===0 means t sits exactly at a day boundary: the working time to
    // consume backward from belongs to the PREVIOUS day, treated as if we
    // were standing at minute 1440 of that day.
    const atBoundary = minuteOfDay(t) === 0;
    const ds = atBoundary ? dayStart(t) - MINUTES_PER_CALENDAR_DAY : dayStart(t);
    const mod = atBoundary ? MINUTES_PER_CALENDAR_DAY : minuteOfDay(t);
    const intervals = intervalsForDay(cal, ds);
    for (let i = intervals.length - 1; i >= 0; i--) {
      const iv = intervals[i];
      if (iv.from >= mod) continue;
      const end = Math.min(mod, iv.to);
      const avail = end - iv.from;
      if (remaining <= avail) return ds + end - remaining;
      remaining -= avail;
    }
    t = prevWorkingEnd(cal, ds - 1);
  }
  throw new Error("addWorking: exceeded the search horizon — check the calendar.");
}
