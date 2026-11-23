/**
 * Pure parsers/formatters for the grid's two typed-text columns: Duration
 * and Predecessors. No React, no DOM, no task objects — the grid (which owns
 * display-ID <-> task-id resolution) injects that via callbacks so this file
 * stays a plain string <-> {minutes|links} converter, independently testable.
 */

const DURATION_RE = /^\s*([+-]?\d+(?:\.\d+)?)\s*(mo|ed|d|w|h)?\s*$/i;

/** "5d" | "5" | "2w" | "3h" | "1mo" | "3ed" | "0d" -> { minutes, isElapsed, isMilestone } | { error }.
    Bare number = days. "ed" = elapsed days (flat x1440, no calendar). Everything else is
    working minutes via the schedule's own hours/day, days/week, days/month (falls back to
    MS Project's own defaults: 8h/day, 5d/week, 20d/month — same as time.js's constants). */
export function parseDuration(text, { hoursPerDay = 8, daysPerWeek = 5, daysPerMonth = 20 } = {}) {
  if (text == null || String(text).trim() === "") return { error: "Duration is required." };
  const m = DURATION_RE.exec(String(text));
  if (!m) return { error: `Can't parse duration "${text}". Try 5d, 2w, 3h, 1mo, or 3ed.` };
  const value = Number(m[1]);
  const unit = (m[2] ?? "d").toLowerCase();
  const minutesPerDay = hoursPerDay * 60;
  let minutes;
  let isElapsed = false;
  switch (unit) {
    case "h": minutes = value * 60; break;
    case "d": minutes = value * minutesPerDay; break;
    case "w": minutes = value * daysPerWeek * minutesPerDay; break;
    case "mo": minutes = value * daysPerMonth * minutesPerDay; break;
    case "ed": minutes = value * 24 * 60; isElapsed = true; break;
    default: return { error: `Unknown duration unit "${unit}".` };
  }
  if (minutes < 0) return { error: "Duration can't be negative." };
  minutes = Math.round(minutes);
  return { minutes, isElapsed, isMilestone: minutes === 0 };
}

function trimNum(n) {
  return Number(n.toFixed(2)).toString();
}

/** Inverse of parseDuration — minutes -> the shortest unit that divides evenly. */
export function formatDuration(minutes, { hoursPerDay = 8, daysPerWeek = 5, daysPerMonth = 20, isElapsed = false } = {}) {
  if (minutes == null) return "";
  if (minutes === 0) return "0d";
  if (isElapsed) return `${trimNum(minutes / (24 * 60))}ed`;
  const minutesPerDay = hoursPerDay * 60;
  const minutesPerWeek = daysPerWeek * minutesPerDay;
  const minutesPerMonth = daysPerMonth * minutesPerDay;
  if (minutes % minutesPerMonth === 0) return `${trimNum(minutes / minutesPerMonth)}mo`;
  if (minutes % minutesPerWeek === 0) return `${trimNum(minutes / minutesPerWeek)}w`;
  if (minutes % minutesPerDay === 0) return `${trimNum(minutes / minutesPerDay)}d`;
  if (minutes % 60 === 0) return `${trimNum(minutes / 60)}h`;
  return `${trimNum(minutes / minutesPerDay)}d`;
}

// "4", "4FS", "4SS+3d", "4FF-1d", "4FS+50%", "4SS+2ed" — bare id defaults to FS,
// mirroring mspdi.js's own LINK_TYPES[code ?? 1] = "FS" default.
const TOKEN_RE = /^\s*(\d+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(mo|ed|d|w|h|%)?)?\s*$/i;

/** Comma-separated predecessor syntax -> { links: [{predDisplayId,type,lagMin,lagFormat}], errors: [string] }.
    `resolveDisplayId(id)` and `ownDisplayId` are injected by the caller (the grid owns display-ID order)
    so this stays pure. A bad id, a self-reference, or an unparseable token each produce one error string;
    everything else still parses (callers decide whether any error blocks the whole edit). */
export function parsePredecessors(text, { resolveDisplayId, ownDisplayId, hoursPerDay, daysPerWeek, daysPerMonth } = {}) {
  if (text == null || String(text).trim() === "") return { links: [], errors: [] };
  const tokens = String(text).split(",").map((t) => t.trim()).filter(Boolean);
  const links = [];
  const errors = [];
  for (const token of tokens) {
    const m = TOKEN_RE.exec(token);
    if (!m) { errors.push(`Can't parse "${token}". Try 4, 4FS, 4SS+3d, or 4FF-1d.`); continue; }
    const [, idStr, typeRaw, sign, lagStr, unitRaw] = m;
    const predDisplayId = Number(idStr);
    if (ownDisplayId != null && predDisplayId === ownDisplayId) {
      errors.push(`Task ${predDisplayId} can't be its own predecessor.`);
      continue;
    }
    if (resolveDisplayId && resolveDisplayId(predDisplayId) == null) {
      errors.push(`There's no row ${predDisplayId}.`);
      continue;
    }
    const type = (typeRaw ?? "FS").toUpperCase();
    let lagMin = 0;
    let lagFormat = "working";
    if (lagStr != null) {
      const magnitude = Number(lagStr);
      const unit = (unitRaw ?? "d").toLowerCase();
      if (unit === "%") {
        lagMin = magnitude * (sign === "-" ? -1 : 1);
        lagFormat = "percent";
      } else {
        const dur = parseDuration(`${magnitude}${unit}`, { hoursPerDay, daysPerWeek, daysPerMonth });
        if (dur.error) { errors.push(dur.error); continue; }
        lagMin = dur.minutes * (sign === "-" ? -1 : 1);
        lagFormat = unit === "ed" ? "elapsed" : "working";
      }
    }
    links.push({ predDisplayId, type, lagMin, lagFormat });
  }
  return { links, errors };
}

/** Inverse of parsePredecessors — links (DB-row shaped: predId/type/lagMin/lagFormat) -> cell text.
    `displayIdFor(predId)` resolves a task id back to its current row number. */
export function formatPredecessors(links, { displayIdFor, hoursPerDay = 8 } = {}) {
  return (links ?? [])
    .map((l) => {
      const id = displayIdFor ? displayIdFor(l.predId ?? l.pred_id) : l.predDisplayId;
      if (id == null) return null;
      let s = `${id}${l.type}`;
      const lagMin = l.lagMin ?? l.lag_min ?? 0;
      const lagFormat = l.lagFormat ?? l.lag_format ?? "working";
      if (lagMin) {
        const sign = lagMin < 0 ? "-" : "+";
        if (lagFormat === "percent") {
          s += `${sign}${Math.abs(lagMin)}%`;
        } else {
          const unit = lagFormat === "elapsed" ? "ed" : "d";
          const minutesPerDay = hoursPerDay * 60;
          const value = lagFormat === "elapsed" ? Math.abs(lagMin) / (24 * 60) : Math.abs(lagMin) / minutesPerDay;
          s += `${sign}${trimNum(value)}${unit}`;
        }
      }
      return s;
    })
    .filter(Boolean)
    .join(", ");
}
