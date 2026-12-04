import { useState } from "react";
import { prepareMspdiImport, commitMspdiImport } from "../scheduleDb.js";

const ACCENT = "#92D050";

export function ImportDialog({ projectId, onCancel, onImported }) {
  const [prepared, setPrepared] = useState(null); // { payload, warnings, agreement, taskCount, filename }
  const [error, setError] = useState("");
  const [committing, setCommitting] = useState(false);

  const handleFile = async (file) => {
    setError("");
    try {
      const text = await file.text();
      const result = prepareMspdiImport(text, { filename: file.name });
      setPrepared({ ...result, filename: file.name });
    } catch (e) {
      setError(e.message);
    }
  };

  const handleConfirm = async () => {
    if (committing || !prepared) return;
    setCommitting(true);
    try {
      const scheduleId = await commitMspdiImport(projectId, prepared.payload);
      onImported(scheduleId);
    } catch (e) {
      setError(e.message);
      setCommitting(false);
    }
  };

  const mismatchedTaskCount = prepared ? new Set(prepared.agreement.map((m) => m.uid)).size : 0;
  const matchedCount = prepared ? Math.max(0, prepared.taskCount - mismatchedTaskCount) : 0;
  const matchPct = prepared && prepared.taskCount ? Math.round((matchedCount / prepared.taskCount) * 100) : 100;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-lg rounded-lg bg-white p-5 shadow-xl">
        <div className="xb-head text-sm text-black mb-3">Import MS Project XML</div>

        {!prepared ? (
          <div>
            <input type="file" accept=".xml"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
              className="block w-full text-sm text-gray-600" />
            {error && <p className="mt-3 text-xs text-red-500">{error}</p>}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              <span className="xb-head text-black">{prepared.filename}</span> — {prepared.taskCount} tasks,{" "}
              <span className="xb-head" style={{ color: matchPct === 100 ? "#4F7A1F" : "#B45309" }}>{matchPct}%</span> match MS Project's own computed dates exactly.
            </p>

            {prepared.warnings.length > 0 && (
              <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700">
                {prepared.warnings.length} parser warning{prepared.warnings.length === 1 ? "" : "s"} (e.g. unsupported calendar features) — the import will still proceed.
              </div>
            )}

            {prepared.agreement.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded border border-gray-200">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-400">
                    <tr><th className="px-2 py-1 text-left">Task</th><th className="px-2 py-1 text-left">Field</th><th className="px-2 py-1 text-left">MS Project</th><th className="px-2 py-1 text-left">Ours</th></tr>
                  </thead>
                  <tbody>
                    {prepared.agreement.slice(0, 20).map((m, i) => (
                      <tr key={i} className="border-t border-gray-100">
                        <td className="px-2 py-1 truncate max-w-[10rem]">{m.name || m.uid}</td>
                        <td className="px-2 py-1 text-gray-500">{m.field}</td>
                        <td className="px-2 py-1 text-gray-500">{String(m.msp)}</td>
                        <td className="px-2 py-1 text-gray-500">{String(m.ours)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {prepared.agreement.length > 20 && (
                  <div className="px-2 py-1 text-[0.6875rem] text-gray-400">…and {prepared.agreement.length - 20} more.</div>
                )}
              </div>
            )}
            {error && <p className="text-xs text-red-500">{error}</p>}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onCancel} disabled={committing} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50">
            Cancel
          </button>
          {prepared && (
            <button onClick={handleConfirm} disabled={committing} className="xb-head rounded px-3 py-1.5 text-sm text-black disabled:opacity-50" style={{ background: ACCENT }}>
              {committing ? "Importing…" : "Confirm import"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
