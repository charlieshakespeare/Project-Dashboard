/**
 * Floating local datetime <-> minute conversion.
 *
 * MSPDI datetimes carry no timezone ("floating" local time — the same string
 * means the same wall-clock moment everywhere). `new Date(string)` is never
 * used here for arithmetic: depending on the string format it can be parsed
 * as UTC or as the host's local zone, and either way subtracting two such
 * Dates across a DST boundary silently loses or gains an hour. Instead every
 * wall-clock component is packed into `Date.UTC(...)` directly — treating the
 * floating time as if it were already UTC — which makes `/ 60000` a pure,
 * DST-immune integer minute count no matter what zone the host is in.
 */

const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;

/** "2026-03-02T08:00:00" (or just "2026-03-02") -> integer minutes since a fixed epoch. */
export function toMinutes(datetime) {
  if (!datetime) return null;
  const m = DATETIME_RE.exec(datetime);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0));
  return Math.round(ms / 60000);
}

/** Inverse of toMinutes — always returns the full "YYYY-MM-DDTHH:mm:ss" shape. */
export function fromMinutes(minutes) {
  if (minutes == null) return null;
  const d = new Date(minutes * 60000);
  const pad = (n, len = 2) => String(n).padStart(len, "0");
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 8 * MINUTES_PER_HOUR; // MS Project's default 8h/day
export const MINUTES_PER_WEEK = 5 * MINUTES_PER_DAY; // default 40h/week
export const MINUTES_PER_MONTH = 20 * MINUTES_PER_DAY; // MS Project's default 20 days/month

/**
 * Parses an MSPDI xsd:duration value, always expressed as "PT{h}H{m}M{s}S"
 * regardless of the task's display DurationFormat (confirmed against
 * Microsoft's Duration/DurationFormat reference examples — the format only
 * controls how Project redisplays the same underlying hours/minutes/seconds
 * span, e.g. PT40H0M0S reads as "5d" at 8h/day). Returns integer minutes.
 */
const ISO_DURATION_RE = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

export function parseIsoDuration(value) {
  if (!value) return null;
  const m = ISO_DURATION_RE.exec(value.trim());
  if (!m) return null;
  const [, years, months, days, hours, mins, secs] = m;
  const totalMinutes =
    (Number(years ?? 0) * 365 * 24 * 60) +
    (Number(months ?? 0) * 30 * 24 * 60) +
    (Number(days ?? 0) * 24 * 60) +
    (Number(hours ?? 0) * 60) +
    Number(mins ?? 0) +
    Number(secs ?? 0) / 60;
  return Math.round(totalMinutes);
}

/** Inverse of parseIsoDuration, for the future exporter (PB-7) — minutes -> "PTnHnMnS". */
export function formatIsoDuration(minutes) {
  if (minutes == null) return null;
  const totalSeconds = Math.round(minutes * 60);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `PT${h}H${m}M${s}S`;
}
