import { useState } from "react";
import { Columns3 } from "lucide-react";

export const OPTIONAL_COLUMNS = [
  { key: "baselineStart", label: "Baseline Start" },
  { key: "baselineFinish", label: "Baseline Finish" },
  { key: "baselineDuration", label: "Baseline Duration" },
  { key: "startVar", label: "Start Var" },
  { key: "finishVar", label: "Finish Var" },
  { key: "durationVar", label: "Duration Var" },
  { key: "actualStart", label: "Actual Start" },
  { key: "actualFinish", label: "Actual Finish" },
  { key: "percentComplete", label: "% Complete" },
  { key: "remainingDuration", label: "Remaining Duration" },
];

const STORAGE_KEY = "xb-schedule-grid-columns";

/** Persisted the same way exportPdf.js persists its preset (localStorage, a plain
    array of visible optional-column keys) — the 9 original columns aren't in
    here at all, they're always on; this only controls the 10 PB-5 additions. */
export function loadVisibleColumns() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch { return new Set(); }
}

export function saveVisibleColumns(set) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...set])); } catch { /* best-effort — a private window or blocked storage just won't persist */ }
}

export function ColumnChooser({ visible, onChange }) {
  const [open, setOpen] = useState(false);

  function toggle(key) {
    const next = new Set(visible);
    next.has(key) ? next.delete(key) : next.add(key);
    onChange(next);
  }

  return (
    <span className="relative">
      <button onClick={() => setOpen((o) => !o)} title="Columns" className="flex items-center gap-1 rounded p-1.5 text-gray-500 hover:bg-gray-100"><Columns3 size="0.875rem" /></button>
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 w-48 rounded border border-gray-200 bg-white p-2 shadow-lg">
          {OPTIONAL_COLUMNS.map((c) => (
            <label key={c.key} className="flex items-center gap-1.5 py-0.5 text-xs text-gray-600">
              <input type="checkbox" checked={visible.has(c.key)} onChange={() => toggle(c.key)} /> {c.label}
            </label>
          ))}
        </div>
      )}
    </span>
  );
}
