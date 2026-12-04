import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { runQualityChecks, DEFAULT_THRESHOLDS } from "./qualityChecks.js";
import { dayMinutesOf } from "./variance.js";

const LABELS = {
  openEnds: "Open ends", leads: "Leads (negative lag)", largeLags: "Large lags",
  relationshipMix: "Non-FS relationships", hardConstraints: "Hard constraints", highFloat: "High float",
  longDurations: "Long durations", missingStatusDate: "Missing status date",
  actualsAfterStatusDate: "Actuals after status date", outOfSequenceProgress: "Out-of-sequence progress",
};

/** Contractor-schedule-only tab, a light DCMA-style check (PB-6). */
export function QualityChecksPanel({ state, computedById, orderInfo, calendar, onSelectTask }) {
  const [open, setOpen] = useState(null);
  const [thresholds, setThresholds] = useState(DEFAULT_THRESHOLDS);

  const results = useMemo(
    () => runQualityChecks({
      tasksById: state.tasks, links: Object.values(state.links), computedById,
      isSummary: orderInfo.isSummary, statusDateIso: state.scheduleMeta.status_date,
      dayMinutes: dayMinutesOf(calendar), thresholds,
    }),
    [state.tasks, state.links, computedById, orderInfo, state.scheduleMeta.status_date, calendar, thresholds]
  );

  return (
    <div className="h-full overflow-y-auto p-3">
      <div className="mb-3 flex flex-wrap items-center gap-3 rounded border border-gray-200 bg-gray-50 p-2 text-[0.6875rem] text-gray-600">
        <span className="xb-head text-gray-500">Thresholds</span>
        <ThresholdInput label="Large lag (days)" value={thresholds.largeLagDays} onChange={(v) => setThresholds((t) => ({ ...t, largeLagDays: v }))} />
        <ThresholdInput label="High float (days)" value={thresholds.highFloatDays} onChange={(v) => setThresholds((t) => ({ ...t, highFloatDays: v }))} />
        <ThresholdInput label="Long duration (days)" value={thresholds.longDurationDays} onChange={(v) => setThresholds((t) => ({ ...t, longDurationDays: v }))} />
      </div>

      <div className="space-y-1.5">
        {results.map((r) => (
          <div key={r.key} className="rounded border border-gray-200">
            <button onClick={() => setOpen(open === r.key ? null : r.key)} className="flex w-full items-center justify-between px-2 py-1.5 text-xs">
              <span className="flex items-center gap-1.5 text-gray-700">
                {open === r.key ? <ChevronDown size="0.75rem" /> : <ChevronRight size="0.75rem" />}
                {LABELS[r.key]}
              </span>
              <span className="xb-head" style={{ color: r.count > 0 ? "#B45309" : "#4F7A1F" }}>
                {r.key === "relationshipMix" ? `${r.percent}%` : r.count}
              </span>
            </button>
            {open === r.key && (
              <div className="border-t border-gray-100 px-2 py-1.5">
                {r.taskIds.length === 0 ? (
                  <p className="text-[0.6875rem] text-gray-300">None.</p>
                ) : r.taskIds.map((id, i) => (
                  <button key={`${id}-${i}`} onClick={() => onSelectTask(id)} className="block w-full truncate text-left text-[0.6875rem] text-gray-600 hover:text-black hover:underline py-0.5">
                    {state.tasks[id]?.name ?? id}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ThresholdInput({ label, value, onChange }) {
  return (
    <label className="flex items-center gap-1">
      {label}
      <input type="number" min={0} value={value} onChange={(e) => onChange(Number(e.target.value) || 0)} className="w-14 rounded border border-gray-200 px-1 py-0.5 outline-none" />
    </label>
  );
}
