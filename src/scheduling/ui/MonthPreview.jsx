import { toMinutes } from "../time.js";
import { isWorking } from "../calendar.js";

const ACCENT = "#92D050";
const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"];

/** Pure month-grid preview: calendar = {week, exceptions} (calendar.js's shape), year/month (month is 1-12). */
export function MonthPreview({ calendar, year, month }) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const leadingBlanks = first.getUTCDay();

  const cells = [];
  for (let i = 0; i < leadingBlanks; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const working = isWorking(calendar, toMinutes(iso) + 9 * 60); // sample mid-morning, same convention ScheduleGantt uses
    cells.push({ day: d, working });
  }

  return (
    <div className="rounded border border-gray-200 p-2">
      <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] text-gray-400">
        {WEEKDAY_LABELS.map((w, i) => <div key={i}>{w}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((c, i) => (
          <div key={i} className="flex h-6 items-center justify-center rounded text-[11px]"
            style={c == null ? undefined : { background: c.working ? "rgba(146,208,80,0.25)" : "#F3F4F6", color: c.working ? "#000" : "#9CA3AF" }}>
            {c?.day ?? ""}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-3 text-[10px] text-gray-400">
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded" style={{ background: "rgba(146,208,80,0.6)" }} /> Working</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded bg-gray-200" /> Non-working</span>
      </div>
    </div>
  );
}
