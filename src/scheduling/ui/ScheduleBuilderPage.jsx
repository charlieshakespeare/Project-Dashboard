import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import * as scheduleDb from "../scheduleDb.js";
import { toMinutes } from "../time.js";
import { writeMspdi } from "../mspdiWrite.js";
import { scheduleReducer, undoLabel as selectUndoLabel, redoLabel as selectRedoLabel } from "./scheduleReducer.js";
import { buildOrder } from "./hierarchy.js";
import { useScheduleEngine } from "./useScheduleEngine.js";
import { useAutosave } from "./useAutosave.js";
import { useScheduleSearchProvider } from "./useScheduleSearchProvider.js";
import { makeUpdateTaskFieldCommand, makeInsertTaskCommand, makeScheduleMetaCommand, makeSetPredecessorsCommand } from "./commands.js";
import { makeRecordWetDayCommand, resolveScheduleCalendar } from "./calendarCommands.js";
import { makeSetBaselineCommand } from "./baselineCommands.js";
import { computeVariance, rollupBaselineForSummary } from "./variance.js";
import { filterTasks, tasksToUpdateAsScheduled } from "./progress.js";
import { buildSyncPayload } from "../sync.js";
import { loadVisibleColumns, saveVisibleColumns } from "./ColumnChooser.jsx";
import { ScheduleGrid } from "./ScheduleGrid.jsx";
import { ScheduleGantt } from "./ScheduleGantt.jsx";
import { ScheduleToolbar } from "./ScheduleToolbar.jsx";
import { WarningsPanel } from "./WarningsPanel.jsx";
import { NewScheduleDialog } from "./NewScheduleDialog.jsx";
import { ImportDialog } from "./ImportDialog.jsx";
import { TaskInfoDialog } from "./TaskInfoDialog.jsx";
import { CalendarEditorDialog } from "./CalendarEditorDialog.jsx";
import { BaselineDialog } from "./BaselineDialog.jsx";
import { ImportUpdateDialog } from "./ImportUpdateDialog.jsx";
import { CompareDialog } from "./CompareDialog.jsx";
import { QualityChecksPanel } from "./QualityChecksPanel.jsx";

const EMPTY_STATE = {
  scheduleMeta: { id: null, start_date: `${new Date().toISOString().slice(0, 10)}T08:00:00`, status_date: null, calendar_id: null, options: {}, extra: {}, version: 1 },
  calendars: {}, exceptions: {}, tasks: {}, links: {}, baselines: {},
  dirty: { tasks: new Set(), tasksDeleted: new Set(), links: new Set(), linksDeleted: new Set(), calendars: new Set(), exceptions: new Set(), exceptionsDeleted: new Set(), baselines: new Set(), baselinesDeleted: new Set(), scheduleMeta: false },
  undoStack: [], redoStack: [],
};

const HEARTBEAT_MS = 60_000;

export default function ScheduleBuilderPage({ project, programId, isAppAdmin, isProgramLead, reload, onCancelPendingProjectWrites }) {
  const [schedules, setSchedules] = useState(null); // null = still loading the list
  const [activeScheduleId, setActiveScheduleId] = useState(null);
  const [state, dispatch] = useReducer(scheduleReducer, null);
  const ready = !!state;
  const effectiveState = state ?? EMPTY_STATE;

  const [isEditing, setIsEditing] = useState(false);
  const [lockedByOther, setLockedByOther] = useState(null); // display string, or null
  const [showNew, setShowNew] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showCalendars, setShowCalendars] = useState(false);
  const [showBaselines, setShowBaselines] = useState(false);
  const [showImportUpdate, setShowImportUpdate] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [ghostData, setGhostData] = useState(null); // PB-6 Compare "Show in Gantt" overlay
  const [page, setPage] = useState("schedule"); // "schedule" | "quality" — contractor schedules only
  const [displayBaselineNumber, setDisplayBaselineNumber] = useState(0); // "default 0", per the brief
  const [trackingView, setTrackingView] = useState(false);
  const [progressLine, setProgressLine] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState(() => loadVisibleColumns());
  const [filterKey, setFilterKey] = useState("all");
  const [taskInfoId, setTaskInfoId] = useState(null);
  const [toast, setToast] = useState(null);
  const [collapsedIds, setCollapsedIds] = useState(() => new Set());
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [focusedId, setFocusedId] = useState(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [zoom, setZoom] = useState("days");
  const [searchHighlightId, setSearchHighlightId] = useState(null);
  const [splitPct, setSplitPct] = useState(42);
  const [loadError, setLoadError] = useState("");
  const [syncError, setSyncError] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const containerRef = useRef(null);
  const syncTimerRef = useRef(null);
  const pendingImportSyncRef = useRef(false);
  const [containerHeight, setContainerHeight] = useState(420);

  const notify = useCallback((message) => {
    setToast(message);
    setTimeout(() => setToast((t) => (t === message ? null : t)), 4000);
  }, []);

  // ---- schedule list + active schedule load ----
  const refreshSchedules = useCallback(async () => {
    const rows = await scheduleDb.listSchedules(project.id);
    setSchedules(rows);
    return rows;
  }, [project.id]);

  useEffect(() => {
    refreshSchedules()
      .then((rows) => setActiveScheduleId((id) => id ?? rows.find((r) => r.is_primary)?.id ?? rows[0]?.id ?? null))
      .catch((e) => setLoadError(e.message));
  }, [refreshSchedules]);

  useEffect(() => {
    if (!activeScheduleId) return; // state stays at its initial null — "ready" below reflects that
    let cancelled = false;
    scheduleDb.loadSchedule(activeScheduleId)
      .then((data) => { if (!cancelled) dispatch({ type: "LOAD", payload: data }); })
      .catch((e) => { if (!cancelled) setLoadError(e.message); });
    return () => { cancelled = true; };
  }, [activeScheduleId]);

  // ---- engine recompute + fold computed columns back into dirty-tracked state ----
  const { computed: computedById, warnings, lastRecomputeMs } = useScheduleEngine(effectiveState);
  useEffect(() => {
    if (ready) dispatch({ type: "MERGE_COMPUTED", computedById });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computedById, ready]);

  const orderInfo = useMemo(() => buildOrder(effectiveState.tasks), [effectiveState.tasks]);

  // PB-8: milestone-eligible tasks for the "Dashboard sync" PC milestone picker.
  const milestoneTasks = useMemo(
    () => orderInfo.order
      .filter((id) => (effectiveState.tasks[id]?.is_milestone || effectiveState.tasks[id]?.is_key_milestone) && !orderInfo.isSummary(id))
      .map((id) => ({ uid: effectiveState.tasks[id].uid, name: effectiveState.tasks[id].name || "Untitled" })),
    [orderInfo, effectiveState.tasks]
  );

  // ---- lock lifecycle ----
  const releaseCurrentLock = useCallback(() => {
    if (isEditing && activeScheduleId) scheduleDb.releaseLock(activeScheduleId).catch(() => {});
  }, [isEditing, activeScheduleId]);

  useEffect(() => () => releaseCurrentLock(), [releaseCurrentLock]); // best-effort on unmount (leaving the tab/page)

  useEffect(() => {
    setIsEditing(false);
    setLockedByOther(null);
    setPage("schedule"); // the "quality" tab only exists for a contractor schedule — don't strand the view on it after switching away
    setGhostData(null);
  }, [activeScheduleId]);

  useEffect(() => {
    if (!isEditing || !activeScheduleId) return;
    const interval = setInterval(() => { scheduleDb.heartbeat(activeScheduleId).catch(() => {}); }, HEARTBEAT_MS);
    return () => clearInterval(interval);
  }, [isEditing, activeScheduleId]);

  async function handleToggleEdit() {
    if (isEditing) {
      await scheduleDb.releaseLock(activeScheduleId).catch(() => {});
      setIsEditing(false);
      return;
    }
    try {
      const result = await scheduleDb.acquireLock(activeScheduleId);
      if (result.ok) {
        setIsEditing(true);
        setLockedByOther(null);
      } else {
        setLockedByOther(`another session since ${new Date(result.locked_at).toLocaleTimeString()}`);
      }
    } catch (e) {
      notify(e.message);
    }
  }

  // ---- autosave ----
  const { status: saveStatus, conflict, acknowledgeConflict } = useAutosave(activeScheduleId, effectiveState, dispatch, isEditing);

  async function handleReload() {
    acknowledgeConflict();
    const data = await scheduleDb.loadSchedule(activeScheduleId);
    dispatch({ type: "LOAD", payload: data });
    setIsEditing(false);
  }

  // ---- undo/redo ----
  const canUndo = ready && effectiveState.undoStack.length > 0;
  const canRedo = ready && effectiveState.redoStack.length > 0;
  useEffect(() => {
    function onKeyDown(e) {
      if (!isEditing || !containerRef.current?.contains(document.activeElement)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); dispatch({ type: "UNDO" }); }
      else if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") { e.preventDefault(); dispatch({ type: "REDO" }); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEditing]);

  // ---- container sizing ----
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerHeight(Math.max(240, el.clientHeight - 36)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- search provider (virtualized rows aren't visible to AppShell's DOM walker) ----
  useScheduleSearchProvider({
    order: orderInfo.order, tasksById: effectiveState.tasks, active: ready,
    onGoTo: (id) => {
      setCollapsedIds((prev) => {
        const next = new Set(prev);
        let p = effectiveState.tasks[id]?.parent_id;
        while (p) { next.delete(p); p = effectiveState.tasks[p]?.parent_id; }
        return next;
      });
      setSearchHighlightId(id);
      setFocusedId(id);
      setSelectedIds(new Set([id]));
      const idx = orderInfo.order.indexOf(id);
      if (idx >= 0) setScrollTop(Math.max(0, idx * 28 - containerHeight / 2));
    },
    onClear: () => setSearchHighlightId(null),
  });

  // ---- row ops shared by grid/gantt ----
  function dispatchCommand(command) {
    if (command) dispatch({ type: "APPLY_COMMAND", command });
  }

  // Explicit button, not just the Insert-key shortcut, so adding the very first
  // row on a blank schedule doesn't depend on a row already existing to focus.
  function handleAddTask() {
    const anchor = focusedId;
    const command = makeInsertTaskCommand(effectiveState, orderInfo, {
      afterId: anchor, parentId: anchor ? effectiveState.tasks[anchor]?.parent_id ?? null : null,
    });
    dispatch({ type: "APPLY_COMMAND", command });
    const newId = command.ops[0].id;
    setSelectedIds(new Set([newId]));
    setFocusedId(newId);
  }

  const activeCalendarId = effectiveState.scheduleMeta.calendar_id;
  const wetDays = useMemo(
    () => Object.values(effectiveState.exceptions).filter((e) => e.calendar_id === activeCalendarId && e.name?.startsWith("Wet weather")),
    [effectiveState.exceptions, activeCalendarId]
  );

  // PB-7: export is read-only — available on any schedule, not lock-gated.
  function handleExportXml() {
    if (!ready) return;
    const xml = writeMspdi(effectiveState);
    const blob = new Blob([xml], { type: "application/xml" });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.name} - ${effectiveState.scheduleMeta.name} - ${today}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleRecordWetDay(dates, note) {
    if (!activeCalendarId) { notify("Set up this schedule's calendar first (toolbar → Calendars)."); return; }
    const command = makeRecordWetDayCommand(effectiveState, activeCalendarId, dates, note);
    if (command) dispatch({ type: "APPLY_COMMAND", command });
  }

  // ---- PB-6: contractor schedule ----
  const contractorLocked = effectiveState.scheduleMeta.kind === "contractor";

  async function handleUpdateImported({ isFirstImport }) {
    setShowImportUpdate(false);
    const data = await scheduleDb.loadSchedule(activeScheduleId);
    dispatch({ type: "LOAD", payload: data });
    setSelectedIds(new Set());
    setFocusedId(null);
    notify("Update imported.");
    if (isFirstImport && window.confirm("Set this import as baseline 0?")) {
      const freshState = { tasks: Object.fromEntries(data.tasks.map((t) => [t.id, t])), scheduleMeta: data.schedule, baselines: {} };
      const freshOrderInfo = buildOrder(freshState.tasks);
      const command = makeSetBaselineCommand(freshState, freshOrderInfo, { number: 0, name: "Baseline 0", scope: "all", selectedIds: [] });
      if (command) dispatch({ type: "APPLY_COMMAND", command });
    }
    // Dashboard sync, if this is the primary schedule — deferred to the next
    // computedById update (see the effect below) rather than run inline,
    // since the engine hasn't recomputed against `data` yet at this point.
    if (data.schedule.is_primary) pendingImportSyncRef.current = true;
  }

  // ---- PB-5: baselines/progress derived state ----
  const calendar = useMemo(() => resolveScheduleCalendar(effectiveState).calendar, [effectiveState.scheduleMeta.calendar_id, effectiveState.calendars, effectiveState.exceptions]);
  const baselineRows = useMemo(() => Object.values(effectiveState.baselines), [effectiveState.baselines]);
  const baselineData = useMemo(() => baselineRows.find((b) => b.number === displayBaselineNumber)?.data ?? null, [baselineRows, displayBaselineNumber]);

  const varianceByTaskId = useMemo(() => {
    if (!baselineData) return {};
    const map = {};
    for (const id of orderInfo.order) {
      const task = effectiveState.tasks[id];
      const entry = orderInfo.isSummary(id)
        ? rollupBaselineForSummary(baselineData, orderInfo, effectiveState.tasks, id)
        : baselineData[task?.uid];
      const computed = computedById[id];
      if (!entry?.finish || !computed) continue;
      map[id] = { finishVar: computeVariance(calendar, computed.earlyFinish, toMinutes(entry.finish)) };
    }
    return map;
  }, [baselineData, orderInfo, effectiveState.tasks, computedById, calendar]);

  const statusDateMin = effectiveState.scheduleMeta.status_date ? toMinutes(effectiveState.scheduleMeta.status_date) : null;
  const warningTaskIds = useMemo(() => new Set(warnings.map((w) => w.taskId).filter(Boolean)), [warnings]);
  const filteredIds = useMemo(
    () => filterTasks(filterKey, effectiveState.tasks, computedById, { statusDateMin, varianceByTaskId, warningTaskIds }),
    [filterKey, effectiveState.tasks, computedById, statusDateMin, varianceByTaskId, warningTaskIds]
  );

  function handleSetStatusDate(dateStr) {
    const command = makeScheduleMetaCommand(effectiveState, { status_date: dateStr ? `${dateStr}T00:00:00` : null });
    if (command) dispatch({ type: "APPLY_COMMAND", command });
  }
  function handleSetScheduleOptions(options) {
    const command = makeScheduleMetaCommand(effectiveState, { options });
    if (command) dispatch({ type: "APPLY_COMMAND", command });
  }

  // ---- PB-8: dashboard sync ----
  // `force` skips the is_primary/sync_enabled guard for the one call site
  // (handleSetPrimary) where effectiveState.scheduleMeta is known-stale —
  // the RPC re-validates both server-side regardless, so this is purely a
  // client-side "don't bother calling" optimization, never a security check.
  async function runSync({ force = false } = {}) {
    if (!ready) return;
    if (!force) {
      if (!effectiveState.scheduleMeta.is_primary) return;
      if (!(effectiveState.scheduleMeta.options?.sync_enabled ?? true)) return;
    }
    onCancelPendingProjectWrites?.();
    setSyncing(true);
    try {
      const payload = buildSyncPayload(effectiveState, computedById, calendar);
      await scheduleDb.applySync(project.id, activeScheduleId, payload);
      setSyncError(null);
      await reload?.();
    } catch (e) {
      setSyncError(e.message);
    } finally {
      setSyncing(false);
    }
  }

  // After every successful save of a primary, sync-enabled schedule,
  // debounced 3s so a run of small autosaves collapses into one sync call.
  useEffect(() => {
    if (saveStatus !== "saved" || !ready) return;
    if (!effectiveState.scheduleMeta.is_primary) return;
    if (!(effectiveState.scheduleMeta.options?.sync_enabled ?? true)) return;
    clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => runSync(), 3000);
    return () => clearTimeout(syncTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveStatus]);

  // After a contractor update import — deferred here (rather than called
  // inline from handleUpdateImported) because the engine only recomputes
  // against the freshly-imported tasks on the NEXT computedById update;
  // calling runSync inline there would still close over the pre-import
  // computedById. Same dependency-driven-effect pattern as the
  // MERGE_COMPUTED effect above.
  useEffect(() => {
    if (!pendingImportSyncRef.current || !ready) return;
    pendingImportSyncRef.current = false;
    runSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computedById]);

  async function handleUnlinkSync() {
    if (!window.confirm("Unlink this schedule from the dashboard? Its synced milestones become ordinary manual rows (kept at their last values), and the project's dates/next milestone become editable again.")) return;
    try {
      await scheduleDb.unlinkSync(activeScheduleId);
      setSyncError(null);
      // Reload (not a local options patch) — unlink_schedule_sync already wrote
      // options.sync_enabled=false server-side; reloading just re-syncs local
      // state with it, without marking anything dirty for autosave to pick up.
      const data = await scheduleDb.loadSchedule(activeScheduleId);
      dispatch({ type: "LOAD", payload: data });
      await reload?.();
    } catch (e) {
      notify(e.message);
    }
  }

  function handleColumnsChange(next) {
    setVisibleColumns(next);
    saveVisibleColumns(next);
  }
  function handleUpdateAsScheduled() {
    const patches = tasksToUpdateAsScheduled(effectiveState.tasks, computedById, effectiveState.scheduleMeta.status_date, [...selectedIds], {
      isSummary: orderInfo.isSummary, calendarForTask: () => calendar,
    });
    for (const { id, patch } of patches) {
      const command = makeUpdateTaskFieldCommand(effectiveState, id, patch, "Update as scheduled");
      if (command) dispatch({ type: "APPLY_COMMAND", command });
    }
    if (!patches.length) notify("Nothing to update — selected tasks are either already up to date or haven't started by the status date.");
  }

  async function handleCreateSchedule({ name, kind, startDate }) {
    const id = await scheduleDb.createBlankSchedule(project.id, { name, kind, startDate });
    setShowNew(false);
    await refreshSchedules();
    setActiveScheduleId(id);
  }

  async function handleImported(scheduleId) {
    setShowImport(false);
    await refreshSchedules();
    setActiveScheduleId(scheduleId);
  }

  async function handleSetPrimary(id) {
    await scheduleDb.setPrimarySchedule(project.id, id).catch((e) => notify(e.message));
    await refreshSchedules();
    // `id` is always the currently-open schedule (the star button only shows
    // for the active, non-primary one) — effectiveState already reflects it,
    // just not its (locally stale) is_primary flag, so force past that guard.
    if (id === activeScheduleId) runSync({ force: true });
  }

  function startSplitDrag(startX) {
    const startPct = splitPct;
    const containerWidth = containerRef.current?.clientWidth || 1000;
    function onMove(e) {
      const deltaPct = ((e.clientX - startX) / containerWidth) * 100;
      setSplitPct(Math.min(80, Math.max(20, startPct + deltaPct)));
    }
    function onUp() { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  if (loadError) return <div className="p-6 text-sm text-red-600">{loadError}</div>;
  if (schedules === null) return <div className="p-6 text-sm text-gray-400">Loading…</div>;

  if (schedules.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-8 text-center">
        <p className="text-sm text-gray-500 mb-4">This project has no schedule yet.</p>
        <div className="flex justify-center gap-2">
          <button onClick={() => setShowNew(true)} className="xb-head rounded px-3 py-1.5 text-sm text-black" style={{ background: "#92D050" }}>New schedule</button>
          <button onClick={() => setShowImport(true)} className="rounded border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">Import MS Project XML</button>
        </div>
        {showNew && <NewScheduleDialog onCancel={() => setShowNew(false)} onCreate={handleCreateSchedule} />}
        {showImport && <ImportDialog projectId={project.id} onCancel={() => setShowImport(false)} onImported={handleImported} />}
      </div>
    );
  }

  const taskInfoTask = taskInfoId ? effectiveState.tasks[taskInfoId] : null;
  const taskInfoLinks = taskInfoId ? buildTaskInfoLinks(effectiveState, orderInfo, taskInfoId) : null;

  return (
    <div ref={containerRef} className="flex h-[calc(100vh-11.25rem)] min-h-[26.25rem] flex-col rounded-lg border border-gray-200 bg-white" tabIndex={-1}>
      <ScheduleToolbar
        schedules={schedules} activeScheduleId={activeScheduleId} onSelectSchedule={setActiveScheduleId} onSetPrimary={handleSetPrimary}
        canEdit={true} isEditing={isEditing} lockedByOther={lockedByOther} onToggleEdit={handleToggleEdit}
        saveStatus={saveStatus} canUndo={canUndo} canRedo={canRedo}
        undoLabel={ready ? selectUndoLabel(effectiveState) : null} redoLabel={ready ? selectRedoLabel(effectiveState) : null}
        onUndo={() => dispatch({ type: "UNDO" })} onRedo={() => dispatch({ type: "REDO" })}
        zoom={zoom} onZoomChange={setZoom} onNewSchedule={() => setShowNew(true)} onImportSchedule={() => setShowImport(true)}
        onAddTask={handleAddTask}
        onOpenCalendars={() => ready && setShowCalendars(true)} wetDays={wetDays} onRecordWetDay={handleRecordWetDay}
        statusDate={effectiveState.scheduleMeta.status_date} onSetStatusDate={handleSetStatusDate}
        scheduleOptions={effectiveState.scheduleMeta.options ?? {}} onSetScheduleOptions={handleSetScheduleOptions}
        baselineRows={baselineRows} displayBaselineNumber={displayBaselineNumber} onDisplayBaselineChange={setDisplayBaselineNumber}
        onOpenBaselines={() => ready && setShowBaselines(true)}
        trackingView={trackingView} onToggleTracking={() => setTrackingView((v) => !v)}
        progressLine={progressLine} onToggleProgressLine={() => setProgressLine((v) => !v)}
        visibleColumns={visibleColumns} onColumnsChange={handleColumnsChange}
        filterKey={filterKey} onFilterChange={setFilterKey}
        onUpdateAsScheduled={handleUpdateAsScheduled} hasSelection={selectedIds.size > 0}
        isContractor={contractorLocked} onImportUpdate={() => ready && isEditing && setShowImportUpdate(true)}
        canCompare={contractorLocked || baselineRows.length > 0} onOpenCompare={() => ready && setShowCompare(true)}
        onExportXml={handleExportXml}
        isPrimary={!!effectiveState.scheduleMeta.is_primary} milestoneTasks={milestoneTasks}
        syncing={syncing} onSyncNow={() => runSync({ force: true })} onUnlinkSync={handleUnlinkSync}
        page={page} onPageChange={setPage}
      />

      {ghostData && (
        <div className="flex items-center justify-between gap-3 bg-purple-50 px-3 py-1.5 text-xs text-purple-700">
          <span>Showing a comparison version as dashed ghost bars in the Gantt.</span>
          <button onClick={() => setGhostData(null)} className="rounded border border-purple-300 px-2 py-0.5 text-purple-700 hover:bg-purple-100">Clear overlay</button>
        </div>
      )}

      {conflict && (
        <div className="flex items-center justify-between gap-3 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>This schedule changed elsewhere. Reload to continue — your unsaved edits stay on screen until then.</span>
          <button onClick={handleReload} className="xb-head rounded border border-red-300 px-2 py-1 text-red-700 hover:bg-red-100">Reload</button>
        </div>
      )}

      {syncError && (
        <div className="flex items-center justify-between gap-3 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>Dashboard sync failed: {syncError}</span>
          <button onClick={() => runSync({ force: true })} className="xb-head rounded border border-red-300 px-2 py-1 text-red-700 hover:bg-red-100">Retry</button>
        </div>
      )}

      {!ready && <div className="flex-1 p-6 text-sm text-gray-400">Loading schedule…</div>}

      {ready && contractorLocked && page === "quality" && (
        <div className="flex-1 overflow-hidden">
          <QualityChecksPanel
            state={effectiveState} computedById={computedById} orderInfo={orderInfo} calendar={calendar}
            onSelectTask={(id) => { setSelectedIds(new Set([id])); setFocusedId(id); setPage("schedule"); }}
          />
        </div>
      )}

      {ready && page === "schedule" && (
        <div className="flex flex-1 overflow-hidden" style={{ cursor: "default" }}>
          <div style={{ width: `${splitPct}%` }} className="overflow-hidden border-r border-gray-200">
            <ScheduleGrid
              state={effectiveState} orderInfo={orderInfo} computedById={computedById} canEdit={isEditing} dispatch={dispatch}
              collapsedIds={collapsedIds} onToggleCollapse={(id) => setCollapsedIds((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; })}
              selectedIds={selectedIds} setSelectedIds={setSelectedIds} focusedId={focusedId} setFocusedId={setFocusedId}
              scrollTop={scrollTop} onScroll={setScrollTop} containerHeight={containerHeight}
              searchHighlightId={searchHighlightId} onOpenTaskInfo={setTaskInfoId} onToast={notify} onAddTask={handleAddTask}
              visibleColumns={visibleColumns} baselineData={baselineData} calendar={calendar} filterSet={filteredIds}
              contractorLocked={contractorLocked}
            />
          </div>
          <div onMouseDown={(e) => startSplitDrag(e.clientX)} className="w-1 shrink-0 cursor-col-resize bg-gray-100 hover:bg-gray-300" />
          <div style={{ width: `${100 - splitPct}%` }} className="overflow-hidden">
            <ScheduleGantt
              state={effectiveState} orderInfo={orderInfo} computedById={computedById} canEdit={isEditing} dispatch={dispatch}
              collapsedIds={collapsedIds} selectedIds={selectedIds} setSelectedIds={setSelectedIds} focusedId={focusedId} setFocusedId={setFocusedId}
              scrollTop={scrollTop} onScroll={setScrollTop} containerHeight={containerHeight}
              searchHighlightId={searchHighlightId} zoom={zoom} onToast={notify}
              trackingView={trackingView} progressLine={progressLine} baselineData={baselineData} filterSet={filteredIds}
              contractorLocked={contractorLocked} ghostData={ghostData}
            />
          </div>
        </div>
      )}

      <WarningsPanel warnings={warnings} tasksById={effectiveState.tasks} onSelectTask={(id) => { setSelectedIds(new Set([id])); setFocusedId(id); }} />

      {toast && <div className="fixed bottom-4 right-4 z-50 rounded bg-black px-3 py-2 text-xs text-white shadow-lg">{toast}</div>}

      {showNew && <NewScheduleDialog onCancel={() => setShowNew(false)} onCreate={handleCreateSchedule} />}
      {showImport && <ImportDialog projectId={project.id} onCancel={() => setShowImport(false)} onImported={handleImported} />}
      {taskInfoTask && (
        <TaskInfoDialog task={taskInfoTask} isSummary={orderInfo.isSummary(taskInfoId)} calendars={Object.values(effectiveState.calendars)}
          predecessors={taskInfoLinks.predecessors} successors={taskInfoLinks.successors} taskOptions={taskInfoLinks.taskOptions} contractorLocked={contractorLocked}
          onClose={() => setTaskInfoId(null)}
          onManageCalendars={() => { setTaskInfoId(null); setShowCalendars(true); }}
          onSave={(patch, predecessorEdits) => {
            // One command for the whole dialog save (not a duration command + a field
            // command) — TaskInfoDialog already folds its never-auto-clear milestone
            // rule into `patch.is_milestone` itself, so a single full-row merge is correct.
            // predecessorEdits (only non-null when the user actually changed something in
            // the predecessor picker) is merged into the same command/undo step via
            // makeSetPredecessorsCommand's own ops, rather than a second dispatch.
            const fieldCmd = makeUpdateTaskFieldCommand(effectiveState, taskInfoId, patch, "Edit task");
            const predCmd = predecessorEdits ? makeSetPredecessorsCommand(effectiveState, taskInfoId, predecessorEdits) : null;
            if (fieldCmd && predCmd) dispatchCommand({ type: "editTask", label: "Edit task", ops: [...fieldCmd.ops, ...predCmd.ops] });
            else dispatchCommand(fieldCmd ?? predCmd);
            setTaskInfoId(null);
          }}
        />
      )}
      {showCalendars && (
        <CalendarEditorDialog
          state={effectiveState} dispatch={dispatch} canEdit={isEditing}
          programId={programId} isAppAdmin={isAppAdmin} isProgramLead={isProgramLead}
          onToast={notify} onClose={() => setShowCalendars(false)}
        />
      )}
      {showBaselines && (
        <BaselineDialog
          state={effectiveState} orderInfo={orderInfo} selectedIds={selectedIds} dispatch={dispatch}
          onToast={notify} onClose={() => setShowBaselines(false)}
        />
      )}
      {showImportUpdate && (
        <ImportUpdateDialog
          state={effectiveState} computedById={computedById} scheduleId={activeScheduleId} expectedVersion={effectiveState.scheduleMeta.version}
          onCancel={() => setShowImportUpdate(false)} onImported={handleUpdateImported} onToast={notify}
        />
      )}
      {showCompare && (
        <CompareDialog
          state={effectiveState} computedById={computedById} calendar={calendar}
          onClose={() => setShowCompare(false)} onShowGhostOverlay={(data) => { setGhostData(data); setShowCompare(false); }}
          onToast={notify}
        />
      )}
    </div>
  );
}

function buildTaskInfoLinks(state, orderInfo, taskId) {
  const displayIdOf = new Map(orderInfo.order.map((id, i) => [id, i + 1]));
  const predecessors = [];
  const successors = [];
  for (const l of Object.values(state.links)) {
    if (l.succ_id === taskId) predecessors.push({ linkId: l.id, type: l.type, lagMin: l.lag_min, lagFormat: l.lag_format, otherTaskId: l.pred_id, otherTaskName: state.tasks[l.pred_id]?.name, otherDisplayId: displayIdOf.get(l.pred_id) });
    if (l.pred_id === taskId) successors.push({ linkId: l.id, type: l.type, lagMin: l.lag_min, lagFormat: l.lag_format, otherTaskId: l.succ_id, otherTaskName: state.tasks[l.succ_id]?.name, otherDisplayId: displayIdOf.get(l.succ_id) });
  }
  const taskOptions = orderInfo.order
    .filter((id) => id !== taskId)
    .map((id) => ({ id, name: state.tasks[id]?.name || "Untitled", displayId: displayIdOf.get(id) }));
  return { predecessors, successors, taskOptions };
}
