import { useState } from "react";
import { X } from "lucide-react";
import * as scheduleDb from "../scheduleDb.js";
import { compareVersions } from "./compareSchedules.js";

const ACCENT = "#92D050";

function resolutionKey(oldId, newUid) {
  return `${oldId}:${newUid}`;
}

/**
 * Contractor-schedule-only "Import update" flow: pick a file -> match against
 * the currently loaded tasks (scheduleDb.prepareScheduleUpdate, which runs
 * matching.js) -> let the user confirm/reject any ambiguous (similarity-only)
 * pairs -> preview the comparison against what's about to replace it ->
 * confirm commits via replace_schedule_from_import. Mirrors ImportDialog.jsx's
 * own prepare/confirm split and its "the dialog commits, then tells the
 * parent" convention.
 */
export function ImportUpdateDialog({ state, computedById, scheduleId, expectedVersion, onCancel, onImported, onToast }) {
  const [filename, setFilename] = useState(null);
  const [xmlText, setXmlText] = useState(null);
  const [prepared, setPrepared] = useState(null); // scheduleDb.prepareScheduleUpdate's result
  const [resolutions, setResolutions] = useState({}); // key(oldId,newUid) -> boolean
  const [manualDataDate, setManualDataDate] = useState("");
  const [step, setStep] = useState("pick-file"); // pick-file | match | preview
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");

  const isFirstImport = Object.keys(state.tasks).length === 0;

  async function handleFile(file) {
    setError("");
    try {
      const text = await file.text();
      setFilename(file.name);
      setXmlText(text);
      const result = scheduleDb.prepareScheduleUpdate(state, text, { filename: file.name });
      setPrepared(result);
      setResolutions({});
      setStep("match");
    } catch (e) {
      setError(e.message);
    }
  }

  function toggleResolution(oldId, newUid, accepted) {
    setResolutions((prev) => ({ ...prev, [resolutionKey(oldId, newUid)]: accepted }));
  }

  function rebuildWithResolutions() {
    if (!prepared.dataDate && !manualDataDate) { setError("This file has no status date — enter the data date for this update before continuing."); return; }
    setError("");
    const resolvedAmbiguous = prepared.matchResult.ambiguous.map((a) => ({
      oldId: a.oldId, newUid: a.newUid, accepted: !!resolutions[resolutionKey(a.oldId, a.newUid)],
    }));
    const result = scheduleDb.prepareScheduleUpdate(state, xmlText, { filename, resolvedAmbiguous });
    if (!result.dataDate && manualDataDate) result.payload.schedule.extra = { ...result.payload.schedule.extra, data_date: manualDataDate };
    setPrepared(result);
    setStep("preview");
  }

  const comparison = step === "preview" && prepared
    ? compareVersions(
        { kind: "full", tasks: state.tasks, links: Object.values(state.links), computedById },
        { kind: "full", tasks: Object.fromEntries(prepared.payload.tasks.map((t) => [t.id, t])), links: prepared.payload.links, computedById: prepared.computedById },
      )
    : null;

  async function handleConfirm() {
    if (committing || !prepared) return;
    if (!prepared.dataDate && !manualDataDate) { setError("This file has no status date — enter the data date for this update."); return; }
    setCommitting(true);
    setError("");
    try {
      const snapshot = scheduleDb.buildSnapshotFromState(state, { label: filename, sourceFilename: filename });
      await scheduleDb.commitScheduleUpdate(scheduleId, expectedVersion, prepared.payload, snapshot);
      onImported({ isFirstImport });
    } catch (e) {
      setError(e.message);
      setCommitting(false);
    }
  }

  const pendingAmbiguous = prepared ? prepared.matchResult.ambiguous.filter((a) => resolutions[resolutionKey(a.oldId, a.newUid)] == null) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-2xl rounded-lg bg-white p-5 shadow-xl max-h-[88vh] overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <span className="xb-head text-sm text-black">Import update</span>
          <button onClick={onCancel} className="text-gray-400 hover:text-gray-700"><X size="1rem" /></button>
        </div>

        {step === "pick-file" && (
          <div>
            <p className="mb-2 text-xs text-gray-500">Pick the contractor's latest MS Project XML export.</p>
            <input type="file" accept=".xml" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }} className="block w-full text-sm text-gray-600" />
          </div>
        )}

        {step === "match" && prepared && (
          <div className="space-y-3 text-sm">
            <p className="text-gray-700"><span className="xb-head text-black">{filename}</span> — {prepared.taskCount} tasks</p>
            <div className="flex gap-4 text-xs">
              <Stat label="Matched" value={prepared.matchResult.matched.length} />
              <Stat label="New" value={prepared.matchResult.newOnly.length} />
              <Stat label="Removed" value={prepared.matchResult.removedOnly.length} />
              <Stat label="Needs confirmation" value={prepared.matchResult.ambiguous.length} color="#B45309" />
            </div>

            {!prepared.dataDate && (
              <label className="block text-xs text-gray-600">
                This file has no status date — enter this update's data date:
                <input type="date" value={manualDataDate} onChange={(e) => setManualDataDate(e.target.value)} className="mt-1 block rounded border border-gray-200 px-2 py-1 text-sm outline-none" />
              </label>
            )}

            {prepared.matchResult.ambiguous.length > 0 && (
              <div className="rounded border border-amber-200">
                <div className="border-b border-amber-100 bg-amber-50 px-2 py-1 text-xs text-amber-700">Possible matches — confirm or reject each one</div>
                <div className="max-h-56 overflow-y-auto">
                  {prepared.matchResult.ambiguous.map((a) => {
                    const oldTask = state.tasks[a.oldId];
                    const newTask = prepared.payload.tasks.find((t) => t.uid === a.newUid);
                    const key = resolutionKey(a.oldId, a.newUid);
                    const decision = resolutions[key];
                    return (
                      <div key={key} className="flex items-center justify-between gap-2 border-b border-gray-100 px-2 py-1.5 text-xs last:border-b-0">
                        <span className="min-w-0 flex-1 truncate">
                          <span className="text-gray-700">{oldTask?.name}</span>
                          <span className="mx-1 text-gray-300">→</span>
                          <span className="text-gray-700">{newTask?.name}</span>
                          <span className="ml-1.5 text-gray-400">({Math.round(a.similarity * 100)}% similar)</span>
                        </span>
                        <span className="flex shrink-0 gap-1">
                          <button onClick={() => toggleResolution(a.oldId, a.newUid, true)} className={`rounded border px-2 py-0.5 ${decision === true ? "border-green-600 bg-green-50 text-green-700" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}>Confirm</button>
                          <button onClick={() => toggleResolution(a.oldId, a.newUid, false)} className={`rounded border px-2 py-0.5 ${decision === false ? "border-red-400 bg-red-50 text-red-600" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}>Reject</button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {prepared.warnings.length > 0 && (
              <div className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700">
                {prepared.warnings.length} parser warning{prepared.warnings.length === 1 ? "" : "s"} — the import will still proceed.
              </div>
            )}

            {pendingAmbiguous.length > 0 && <p className="text-[0.6875rem] text-gray-400">{pendingAmbiguous.length} possible match{pendingAmbiguous.length === 1 ? "" : "es"} still need a decision — anything left unconfirmed is treated as removed/added, not matched.</p>}
            {error && <p className="text-xs text-red-500">{error}</p>}
          </div>
        )}

        {step === "preview" && comparison && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-3 gap-2 text-xs">
              <MetricCard label="PC movement" value={comparison.metrics.pcMovement.unavailable ? "—" : `${comparison.metrics.pcMovement.workingDays >= 0 ? "+" : ""}${comparison.metrics.pcMovement.workingDays}d`} bad={!comparison.metrics.pcMovement.unavailable && comparison.metrics.pcMovement.workingDays > 0} />
              <MetricCard label="Slipped" value={comparison.metrics.tasksSlipped} bad={comparison.metrics.tasksSlipped > 0} />
              <MetricCard label="Pulled in" value={comparison.metrics.tasksPulledIn} />
              <MetricCard label="Added" value={comparison.addedUids.length} />
              <MetricCard label="Removed" value={comparison.removedUids.length} />
              <MetricCard label="New constraints" value={comparison.metrics.newConstraintsAdded.count} bad={comparison.metrics.newConstraintsAdded.count > 0} />
            </div>
            <p className="text-[0.6875rem] text-gray-400">{comparison.details.length} task{comparison.details.length === 1 ? "" : "s"} changed. Full detail table available from the Compare toolbar button after this update is committed.</p>
            {error && <p className="text-xs text-red-500">{error}</p>}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onCancel} disabled={committing} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
          {step === "match" && (
            <button onClick={rebuildWithResolutions} className="xb-head rounded px-3 py-1.5 text-sm text-black" style={{ background: ACCENT }}>Review comparison</button>
          )}
          {step === "preview" && (
            <>
              <button onClick={() => setStep("match")} disabled={committing} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50">Back</button>
              <button onClick={handleConfirm} disabled={committing} className="xb-head rounded px-3 py-1.5 text-sm text-black disabled:opacity-50" style={{ background: ACCENT }}>
                {committing ? "Importing…" : "Confirm import"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, color }) {
  return (
    <span>
      <span className="xb-head" style={{ color: color ?? "#000" }}>{value}</span>
      <span className="ml-1 text-gray-400">{label}</span>
    </span>
  );
}

function MetricCard({ label, value, bad }) {
  return (
    <div className="rounded border border-gray-200 p-2">
      <div className="text-gray-400">{label}</div>
      <div className="xb-head text-sm" style={{ color: bad ? "#C81E1E" : "#000" }}>{value}</div>
    </div>
  );
}
