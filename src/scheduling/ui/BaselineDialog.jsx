import { useState } from "react";
import { X } from "lucide-react";
import { findBaselineByNumber, baselineWouldOverwrite, makeSetBaselineCommand, makeClearBaselineCommand } from "./baselineCommands.js";

const ACCENT = "#92D050";
const NUMBERS = Array.from({ length: 11 }, (_, i) => i); // 0-10, per the brief

export function BaselineDialog({ state, orderInfo, selectedIds, dispatch, onToast, onClose }) {
  const [number, setNumber] = useState(0);
  const existing = findBaselineByNumber(state, number);
  const [name, setName] = useState(existing?.name ?? "");
  const [scope, setScope] = useState("all");

  function selectNumber(n) {
    setNumber(n);
    setName(findBaselineByNumber(state, n)?.name ?? "");
  }

  function handleSet() {
    const targetIds = scope === "all" ? orderInfo.order : [...selectedIds];
    if (!targetIds.length) { onToast("Nothing to baseline — select at least one task first."); return; }
    if (baselineWouldOverwrite(state, number, scope, targetIds)) {
      if (!window.confirm(`Baseline ${number} already has data${scope === "selection" ? " for one or more of the selected tasks" : ""}. Overwrite it?`)) return;
    }
    const command = makeSetBaselineCommand(state, orderInfo, { number, name: name.trim() || null, scope, selectedIds: targetIds });
    if (command) dispatch({ type: "APPLY_COMMAND", command });
    onClose();
  }

  function handleClear() {
    if (!existing) return;
    if (!window.confirm(`Clear baseline ${number}? This can't be undone once saved.`)) return;
    const command = makeClearBaselineCommand(state, number);
    if (command) dispatch({ type: "APPLY_COMMAND", command });
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <span className="xb-head text-sm text-black">Set baseline</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size="1rem" /></button>
        </div>

        <div className="space-y-3">
          <label className="block">
            <span className="text-[0.6875rem] text-gray-400">Baseline number</span>
            <select value={number} onChange={(e) => selectNumber(Number(e.target.value))} className="mt-1 w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-sm outline-none">
              {NUMBERS.map((n) => {
                const b = findBaselineByNumber(state, n);
                return <option key={n} value={n}>{n}{b ? ` — ${b.name || "(unnamed)"}${b.captured_at ? `, captured ${b.captured_at.slice(0, 10)}` : ""}` : " — empty"}</option>;
              })}
            </select>
          </label>

          <label className="block">
            <span className="text-[0.6875rem] text-gray-400">Name (optional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tender baseline"
              className="mt-1 w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none" />
          </label>

          <div>
            <span className="text-[0.6875rem] text-gray-400">Scope</span>
            <div className="mt-1 flex gap-4 text-sm text-gray-700">
              <label className="flex items-center gap-1.5"><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} /> Entire schedule</label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={scope === "selection"} disabled={!selectedIds.size} onChange={() => setScope("selection")} /> Selected tasks only
              </label>
            </div>
            {scope === "selection" && <p className="mt-1 text-[0.6875rem] text-gray-400">{selectedIds.size} task{selectedIds.size === 1 ? "" : "s"} selected — merges into this baseline's existing data.</p>}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between">
          {existing ? <button onClick={handleClear} className="text-xs text-red-500 hover:text-red-700">Clear this baseline</button> : <span />}
          <div className="flex gap-2">
            <button onClick={onClose} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            <button onClick={handleSet} className="xb-head rounded px-3 py-1.5 text-sm text-black" style={{ background: ACCENT }}>Set baseline</button>
          </div>
        </div>
      </div>
    </div>
  );
}
