import { useEffect, useMemo, useState } from "react";
import { X, Download } from "lucide-react";
import * as scheduleDb from "../scheduleDb.js";
import { compareVersions, detailsToCsv } from "./compareSchedules.js";
import { fromMinutes } from "../time.js";

const ACCENT = "#92D050";
const CHANGE_FILTERS = ["all", "start", "finish", "duration", "critical", "percent", "constraint"];

function downloadCsv(csv, filename) {
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function fmtDate(min) { return min == null ? "—" : fromMinutes(min).slice(0, 10); }

/** versionB (kind "full") -> the uid-keyed {start,finish} shape ScheduleGantt's
    ghost-overlay rendering expects (same shape as a baseline's own data, reused
    for this — see ScheduleGantt.jsx's ghostRectFor). */
function toGhostData(version) {
  const map = {};
  for (const task of Object.values(version.tasks)) map[task.uid] = { start: task.early_start, finish: task.early_finish };
  return map;
}

/** side = "current" | `snapshot:<id>` | `baseline:<number>`. Resolves to a
    compareSchedules.js version object; "current" is synchronous (the live
    state), the other two fetch lazily and cache. */
function useVersion(side, state, computedById, snapshotsCache, setSnapshotsCache) {
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!side || !side.startsWith("snapshot:")) return;
    const id = side.slice("snapshot:".length);
    if (snapshotsCache[id]) return;
    setLoading(true);
    scheduleDb.loadSnapshotData(id).then((data) => {
      setSnapshotsCache((prev) => ({ ...prev, [id]: data }));
      setLoading(false);
    });
  }, [side]);

  if (!side) return { version: null, loading: false };
  if (side === "current") {
    return { version: { kind: "full", tasks: state.tasks, links: Object.values(state.links), computedById }, loading: false };
  }
  if (side.startsWith("baseline:")) {
    const number = Number(side.slice("baseline:".length));
    const row = Object.values(state.baselines).find((b) => b.number === number);
    return { version: row ? { kind: "baseline", data: row.data } : null, loading: false };
  }
  const id = side.slice("snapshot:".length);
  const data = snapshotsCache[id];
  if (!data) return { version: null, loading };
  return { version: { kind: "full", tasks: Object.fromEntries(data.tasks.map((t) => [t.id, t])), links: data.links }, loading: false };
}

export function CompareDialog({ state, computedById, calendar, onClose, onShowGhostOverlay, onToast }) {
  const [snapshots, setSnapshots] = useState(null);
  const [snapshotsCache, setSnapshotsCache] = useState({});
  const [sideA, setSideA] = useState("current");
  const [sideB, setSideB] = useState(null);
  const [changeFilter, setChangeFilter] = useState("all");
  const [sortKey, setSortKey] = useState("name");

  useEffect(() => { scheduleDb.listSnapshots(state.scheduleMeta.id).then(setSnapshots).catch((e) => onToast(e.message)); }, [state.scheduleMeta.id]);

  const { version: versionA, loading: loadingA } = useVersion(sideA, state, computedById, snapshotsCache, setSnapshotsCache);
  const { version: versionB, loading: loadingB } = useVersion(sideB, state, computedById, snapshotsCache, setSnapshotsCache);

  const result = useMemo(() => (versionA && versionB ? compareVersions(versionA, versionB, { calendar }) : null), [versionA, versionB, calendar]);

  const filteredDetails = useMemo(() => {
    if (!result) return [];
    const rows = changeFilter === "all" ? result.details : result.details.filter((d) => d.changeTypes.includes(changeFilter));
    return [...rows].sort((a, b) => sortKey === "name" ? a.name.localeCompare(b.name) : (a.new[sortKey] ?? 0) - (b.new[sortKey] ?? 0));
  }, [result, changeFilter, sortKey]);

  const baselineNumbers = useMemo(() => [...new Set(Object.values(state.baselines).map((b) => b.number))].sort((a, b) => a - b), [state.baselines]);

  function VersionSelect({ value, onChange }) {
    return (
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className="rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none">
        <option value="">Select…</option>
        <option value="current">Current</option>
        {snapshots?.map((s) => <option key={s.id} value={`snapshot:${s.id}`}>{s.label || s.id.slice(0, 8)} ({s.data_date?.slice(0, 10) ?? "no date"})</option>)}
        {baselineNumbers.map((n) => <option key={n} value={`baseline:${n}`}>Baseline {n}</option>)}
      </select>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-4xl rounded-lg bg-white p-5 shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <span className="xb-head text-sm text-black">Compare</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size="1rem" /></button>
        </div>

        <div className="mb-3 flex items-center gap-2 text-xs text-gray-600">
          <span>Compare</span><VersionSelect value={sideA} onChange={setSideA} />
          <span>against</span><VersionSelect value={sideB} onChange={setSideB} />
          {(loadingA || loadingB) && <span className="text-gray-400">Loading…</span>}
        </div>

        {!result ? (
          <p className="text-sm text-gray-400">Pick two versions to compare.</p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-2 text-xs">
              <Metric label="PC movement" m={result.metrics.pcMovement} fmt={(v) => `${v.workingDays >= 0 ? "+" : ""}${v.workingDays}d working / ${v.calendarDays >= 0 ? "+" : ""}${v.calendarDays}d cal.`} bad={(v) => v.workingDays > 0} />
              <Metric label="Tasks slipped" value={result.metrics.tasksSlipped} bad={result.metrics.tasksSlipped > 0} />
              <Metric label="Tasks pulled in" value={result.metrics.tasksPulledIn} />
              <Metric label="Duration changes" value={result.metrics.durationChanges} />
              <Metric label="Critical path entered" m={result.metrics.criticalPathEntered} fmt={(v) => v} bad={(v) => v > 0} />
              <Metric label="Critical path left" m={result.metrics.criticalPathLeft} fmt={(v) => v} />
              <Metric label="Tasks added / removed" value={`${result.addedUids.length} / ${result.removedUids.length}`} />
              <Metric label="New constraints" m={result.metrics.newConstraintsAdded} fmt={(v) => v.count} bad={(v) => v.count > 0} />
              <Metric label="Logic changes" m={result.metrics.logicChanges} fmt={(v) => `${v.added}+ / ${v.removed}- / ${v.changed}~`} />
              <Metric label="Progress claimed" m={result.metrics.progressClaimed} fmt={(v) => `${v.percentSum}% total, ${v.newlyStarted} started, ${v.newlyFinished} finished`} />
              <Metric label="Key milestone moves" value={result.metrics.keyMilestoneMovements.length} />
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-gray-600">
                <span>Filter:</span>
                <select value={changeFilter} onChange={(e) => setChangeFilter(e.target.value)} className="rounded border border-gray-200 bg-white px-1.5 py-1 outline-none">
                  {CHANGE_FILTERS.map((f) => <option key={f} value={f}>{f === "all" ? "All changes" : f}</option>)}
                </select>
                <span>Sort:</span>
                <select value={sortKey} onChange={(e) => setSortKey(e.target.value)} className="rounded border border-gray-200 bg-white px-1.5 py-1 outline-none">
                  <option value="name">Name</option><option value="finish">Finish</option><option value="start">Start</option>
                </select>
              </div>
              <div className="flex gap-2">
                <button onClick={() => downloadCsv(detailsToCsv(filteredDetails), "comparison.csv")} className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">
                  <Download size="0.75rem" /> CSV
                </button>
                {versionA?.kind === "full" && versionB?.kind === "full" && (
                  <button onClick={() => onShowGhostOverlay(toGhostData(versionB))} className="rounded border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">Show in Gantt</button>
                )}
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto rounded border border-gray-200">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-gray-50 text-gray-400">
                  <tr><th className="px-2 py-1 text-left">Task</th><th className="px-2 py-1 text-left">Changes</th><th className="px-2 py-1 text-left">Start</th><th className="px-2 py-1 text-left">Finish</th><th className="px-2 py-1 text-left">Duration</th><th className="px-2 py-1 text-left">%</th></tr>
                </thead>
                <tbody>
                  {filteredDetails.map((d) => (
                    <tr key={d.uid} className="border-t border-gray-100">
                      <td className="px-2 py-1 truncate max-w-[12rem]">{d.name}</td>
                      <td className="px-2 py-1 text-gray-500">{d.changeTypes.join(", ")}</td>
                      <td className="px-2 py-1 text-gray-500">{fmtDate(d.old.start)} → {fmtDate(d.new.start)}</td>
                      <td className="px-2 py-1 text-gray-500">{fmtDate(d.old.finish)} → {fmtDate(d.new.finish)}</td>
                      <td className="px-2 py-1 text-gray-500">{d.old.duration ?? "—"} → {d.new.duration ?? "—"}</td>
                      <td className="px-2 py-1 text-gray-500">{d.old.percent ?? "—"} → {d.new.percent ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredDetails.length === 0 && <div className="px-2 py-3 text-center text-gray-300">No changes for this filter.</div>}
            </div>
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button onClick={onClose} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">Close</button>
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, m, fmt, bad }) {
  const unavailable = m?.unavailable;
  const display = unavailable ? "—" : m != null ? fmt(m) : value;
  const isBad = !unavailable && bad && m != null ? bad(m) : false;
  return (
    <div className="rounded border border-gray-200 p-2" title={unavailable ? m.reason : undefined}>
      <div className="text-gray-400">{label}</div>
      <div className="xb-head text-sm" style={{ color: isBad ? "#C81E1E" : unavailable ? "#9CA3AF" : "#000" }}>{display}</div>
    </div>
  );
}
