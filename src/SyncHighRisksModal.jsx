import { useState, useMemo, useEffect } from "react";
import { AlertTriangle, X, Check } from "lucide-react";
import {
  detectRiskSheet,
  detectHeaderAndColumns,
  getDistinctLevels,
  extractMatchingRisks,
} from "./riskExtraction.js";
import { colIndexToLetter } from "./RiskRegisterSheet.jsx";

const ACCENT = "#92D050";

export default function SyncHighRisksModal({ register, existingKeyRisks, onSync, onClose }) {
  const sheets = register?.sheets ?? [];
  const initialDetection = useMemo(() => detectRiskSheet(register), [register]);

  const [sheetIdx, setSheetIdx] = useState(initialDetection.sheetIndex);
  const [headerRow, setHeaderRow] = useState(initialDetection.headerRow);
  const [columns, setColumns] = useState(initialDetection.columns);
  const [selectedLevels, setSelectedLevels] = useState(() => {
    const rows = sheets[initialDetection.sheetIndex]?.rows ?? [];
    const levels = getDistinctLevels(rows, initialDetection.headerRow, initialDetection.columns.level);
    return new Set(levels.filter((l) => l.isHighDefault).map((l) => l.key));
  });
  const [excludedRows, setExcludedRows] = useState(() => new Set());

  const activeRows = sheets[sheetIdx]?.rows ?? [];
  const headerCells = activeRows[headerRow] ?? [];

  // Re-detect header & columns when user picks a different sheet
  const handleSheetChange = (nextIdx) => {
    setSheetIdx(nextIdx);
    const rows = sheets[nextIdx]?.rows ?? [];
    const det = detectHeaderAndColumns(rows);
    setHeaderRow(det.headerRow);
    setColumns(det.columns);
    const levels = getDistinctLevels(rows, det.headerRow, det.columns.level);
    setSelectedLevels(new Set(levels.filter((l) => l.isHighDefault).map((l) => l.key)));
    setExcludedRows(new Set());
  };

  // Re-detect levels when header row or level column changes
  const distinctLevels = useMemo(
    () => getDistinctLevels(activeRows, headerRow, columns.level),
    [activeRows, headerRow, columns.level]
  );

  // If the current selectedLevels has zero overlap with distinctLevels (e.g. after changing level col), reset to High defaults
  useEffect(() => {
    if (!distinctLevels.length) return;
    const validKeys = new Set(distinctLevels.map((l) => l.key));
    const hasAny = Array.from(selectedLevels).some((k) => validKeys.has(k));
    if (!hasAny) {
      setSelectedLevels(new Set(distinctLevels.filter((l) => l.isHighDefault).map((l) => l.key)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [distinctLevels]);

  const matched = useMemo(
    () => extractMatchingRisks(activeRows, { headerRow, columns, selectedLevels, existingKeyRisks }),
    [activeRows, headerRow, columns, selectedLevels, existingKeyRisks]
  );

  const isRowChecked = (m) => {
    if (m.alreadyExists) return excludedRows.has(`include:${m.rowIndex}`);
    return !excludedRows.has(m.rowIndex);
  };

  const toggleRow = (m) => {
    setExcludedRows((prev) => {
      const next = new Set(prev);
      const key = m.alreadyExists ? `include:${m.rowIndex}` : m.rowIndex;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleLevel = (key) => {
    setSelectedLevels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const checkedItems = matched.filter(isRowChecked);

  const colOptions = useMemo(() => {
    const numCols = activeRows[0]?.length ?? 0;
    return Array.from({ length: numCols }, (_, c) => {
      const label = (headerCells[c] ?? "").trim();
      return {
        index: c,
        label: label ? `${colIndexToLetter(c)}: ${label}` : `Column ${colIndexToLetter(c)}`,
      };
    });
  }, [activeRows, headerCells]);

  const handleApply = (mode) => {
    const entries = checkedItems.map((m) => ({
      id: crypto.randomUUID(),
      item: m.item,
      owner: m.owner,
      treatment: m.treatment,
      decision_needed: m.decision_needed,
    }));
    onSync(entries, mode);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-lg border border-gray-200 bg-white shadow-xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Modal header */}
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <AlertTriangle size="1rem" className="text-red-500" />
            <h2 className="xb-head text-sm text-black">Sync high risks to Key risks / issues</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:bg-gray-100" style={{ color: "#6b7280" }}>
            <X size="1rem" />
          </button>
        </div>

        {/* Mapping controls */}
        <div className="border-b border-gray-200 bg-gray-50/70 px-5 py-3 space-y-2.5 text-xs">
          <div className="grid grid-cols-12 gap-2.5">
            <label className="col-span-8">
              <div className="mb-1 text-[0.6875rem] text-gray-500">Sheet</div>
              <select
                value={sheetIdx}
                onChange={(e) => handleSheetChange(Number(e.target.value))}
                className="w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-gray-400"
              >
                {sheets.map((s, i) => (
                  <option key={`${s.name}-${i}`} value={i}>{s.name}</option>
                ))}
              </select>
            </label>
            <label className="col-span-4">
              <div className="mb-1 text-[0.6875rem] text-gray-500">Header row #</div>
              <input
                type="number"
                min={1}
                max={Math.max(1, activeRows.length)}
                value={headerRow + 1}
                onChange={(e) => {
                  const nextR = Math.max(0, Math.min(activeRows.length - 1, (parseInt(e.target.value, 10) || 1) - 1));
                  setHeaderRow(nextR);
                }}
                className="w-full rounded border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-gray-400"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { key: "level", label: "Risk level column" },
              { key: "item", label: "Risk description column" },
              { key: "owner", label: "Owner column" },
              { key: "treatment", label: "Treatment column" },
            ].map(({ key, label }) => (
              <label key={key}>
                <div className="mb-1 text-[0.6875rem] text-gray-500">{label}</div>
                <select
                  value={columns[key]}
                  onChange={(e) => setColumns((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                  className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none focus:border-gray-400"
                >
                  <option value={-1}>— None —</option>
                  {colOptions.map((o) => (
                    <option key={o.index} value={o.index}>{o.label}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          {/* Risk level filter pills */}
          {distinctLevels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[0.6875rem] text-gray-500 mr-1">Include levels:</span>
              {distinctLevels.map((lv) => {
                const active = selectedLevels.has(lv.key);
                return (
                  <button
                    key={lv.key}
                    type="button"
                    onClick={() => toggleLevel(lv.key)}
                    className="flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[0.6875rem]"
                    style={active
                      ? { borderColor: "#ef4444", background: "#FEF2F2", color: "#b91c1c", fontWeight: 600 }
                      : { borderColor: "#e5e7eb", background: "#fff", color: "#6b7280" }}
                  >
                    {active && <Check size="0.625rem" />}
                    {lv.label} ({lv.count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Matched risks preview list */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {columns.level < 0 || columns.item < 0 ? (
            <p className="py-8 text-center text-xs text-gray-400">
              Select the <strong>Risk level</strong> and <strong>Risk description</strong> columns above to preview matching risks.
            </p>
          ) : matched.length === 0 ? (
            <p className="py-8 text-center text-xs text-gray-400">
              No rows match the selected risk level(s) in this sheet.
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[0.6875rem] text-gray-500 pb-1">
                <span>
                  Found <strong>{matched.length}</strong> matching risk{matched.length === 1 ? "" : "s"} ·{" "}
                  <strong>{checkedItems.length}</strong> selected to add
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setExcludedRows(new Set())}
                    className="underline hover:text-black"
                    style={{ color: "#4b5563" }}
                  >
                    Select all new
                  </button>
                  <button
                    type="button"
                    onClick={() => setExcludedRows(new Set(matched.filter((m) => !m.alreadyExists).map((m) => m.rowIndex)))}
                    className="underline hover:text-black"
                    style={{ color: "#4b5563" }}
                  >
                    Deselect all
                  </button>
                </div>
              </div>

              {matched.map((m) => {
                const checked = isRowChecked(m);
                return (
                  <label
                    key={m.rowIndex}
                    className={`flex items-start gap-2.5 rounded border px-3 py-2 text-xs cursor-pointer ${
                      checked ? "border-red-200 bg-red-50/40" : "border-gray-200 bg-white opacity-70"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleRow(m)}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[0.625rem] xb-head text-red-700">
                          {m.level}
                        </span>
                        <span className="text-[0.625rem] text-gray-400">Row {m.rowIndex + 1}</span>
                        {m.owner && <span className="text-[0.6875rem] text-gray-500">· {m.owner}</span>}
                        {m.alreadyExists && (
                          <span className="ml-auto rounded bg-gray-100 px-1.5 py-0.5 text-[0.625rem] text-gray-500">
                            Already in Key risks
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-gray-900">{m.item}</p>
                      {m.treatment && (
                        <p className="mt-0.5 text-[0.6875rem] text-gray-500 line-clamp-2">
                          <span className="font-medium text-gray-600">Treatment:</span> {m.treatment}
                        </p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button
            type="button"
            disabled={checkedItems.length === 0}
            onClick={() => handleApply("replace")}
            className="rounded border border-gray-300 bg-white px-3 py-1.5 text-xs hover:bg-gray-100 disabled:opacity-40"
            style={{ color: "#4b5563" }}
            title="Replace existing Key risks with the selected rows"
          >
            Replace Key risks ({checkedItems.length})
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-gray-200 bg-white px-3 py-1.5 text-xs hover:bg-gray-100"
              style={{ color: "#4b5563" }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={checkedItems.length === 0}
              onClick={() => handleApply("append")}
              className="rounded px-3.5 py-1.5 text-xs xb-head disabled:opacity-40"
              style={{ background: ACCENT, color: "#000" }}
            >
              Add {checkedItems.length} to Key risks
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
