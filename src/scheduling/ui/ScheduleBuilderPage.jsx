import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import * as scheduleDb from "../scheduleDb.js";
import { scheduleReducer, undoLabel as selectUndoLabel, redoLabel as selectRedoLabel } from "./scheduleReducer.js";
import { buildOrder } from "./hierarchy.js";
import { useScheduleEngine } from "./useScheduleEngine.js";
import { useAutosave } from "./useAutosave.js";
import { useScheduleSearchProvider } from "./useScheduleSearchProvider.js";
import { makeUpdateTaskFieldCommand, makeInsertTaskCommand } from "./commands.js";
import { makeRecordWetDayCommand } from "./calendarCommands.js";
import { ScheduleGrid } from "./ScheduleGrid.jsx";
import { ScheduleGantt } from "./ScheduleGantt.jsx";
import { ScheduleToolbar } from "./ScheduleToolbar.jsx";
import { WarningsPanel } from "./WarningsPanel.jsx";
import { NewScheduleDialog } from "./NewScheduleDialog.jsx";
import { ImportDialog } from "./ImportDialog.jsx";
import { TaskInfoDialog } from "./TaskInfoDialog.jsx";
import { CalendarEditorDialog } from "./CalendarEditorDialog.jsx";

const EMPTY_STATE = {
  scheduleMeta: { id: null, start_date: `${new Date().toISOString().slice(0, 10)}T08:00:00`, status_date: null, calendar_id: null, options: {}, extra: {}, version: 1 },
  calendars: {}, exceptions: {}, tasks: {}, links: {}, baselines: {},
  dirty: { tasks: new Set(), tasksDeleted: new Set(), links: new Set(), linksDeleted: new Set(), calendars: new Set(), exceptions: new Set(), exceptionsDeleted: new Set(), baselines: new Set(), baselinesDeleted: new Set(), scheduleMeta: false },
  undoStack: [], redoStack: [],
};

const HEARTBEAT_MS = 60_000;

export default function ScheduleBuilderPage({ project, programId, isAppAdmin, isProgramLead }) {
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

  const containerRef = useRef(null);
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

  // ---- lock lifecycle ----
  const releaseCurrentLock = useCallback(() => {
    if (isEditing && activeScheduleId) scheduleDb.releaseLock(activeScheduleId).catch(() => {});
  }, [isEditing, activeScheduleId]);

  useEffect(() => () => releaseCurrentLock(), [releaseCurrentLock]); // best-effort on unmount (leaving the tab/page)

  useEffect(() => {
    setIsEditing(false);
    setLockedByOther(null);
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

  function handleRecordWetDay(dates, note) {
    if (!activeCalendarId) { notify("Set up this schedule's calendar first (toolbar → Calendars)."); return; }
    const command = makeRecordWetDayCommand(effectiveState, activeCalendarId, dates, note);
    if (command) dispatch({ type: "APPLY_COMMAND", command });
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
    refreshSchedules();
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
    <div ref={containerRef} className="flex h-[calc(100vh-180px)] min-h-[420px] flex-col rounded-lg border border-gray-200 bg-white" tabIndex={-1}>
      <ScheduleToolbar
        schedules={schedules} activeScheduleId={activeScheduleId} onSelectSchedule={setActiveScheduleId} onSetPrimary={handleSetPrimary}
        canEdit={true} isEditing={isEditing} lockedByOther={lockedByOther} onToggleEdit={handleToggleEdit}
        saveStatus={saveStatus} canUndo={canUndo} canRedo={canRedo}
        undoLabel={ready ? selectUndoLabel(effectiveState) : null} redoLabel={ready ? selectRedoLabel(effectiveState) : null}
        onUndo={() => dispatch({ type: "UNDO" })} onRedo={() => dispatch({ type: "REDO" })}
        zoom={zoom} onZoomChange={setZoom} onNewSchedule={() => setShowNew(true)} onImportSchedule={() => setShowImport(true)}
        onAddTask={handleAddTask}
        onOpenCalendars={() => ready && setShowCalendars(true)} wetDays={wetDays} onRecordWetDay={handleRecordWetDay}
      />

      {conflict && (
        <div className="flex items-center justify-between gap-3 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>This schedule changed elsewhere. Reload to continue — your unsaved edits stay on screen until then.</span>
          <button onClick={handleReload} className="xb-head rounded border border-red-300 px-2 py-1 text-red-700 hover:bg-red-100">Reload</button>
        </div>
      )}

      {!ready && <div className="flex-1 p-6 text-sm text-gray-400">Loading schedule…</div>}

      {ready && (
        <div className="flex flex-1 overflow-hidden" style={{ cursor: "default" }}>
          <div style={{ width: `${splitPct}%` }} className="overflow-hidden border-r border-gray-200">
            <ScheduleGrid
              state={effectiveState} orderInfo={orderInfo} computedById={computedById} canEdit={isEditing} dispatch={dispatch}
              collapsedIds={collapsedIds} onToggleCollapse={(id) => setCollapsedIds((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; })}
              selectedIds={selectedIds} setSelectedIds={setSelectedIds} focusedId={focusedId} setFocusedId={setFocusedId}
              scrollTop={scrollTop} onScroll={setScrollTop} containerHeight={containerHeight}
              searchHighlightId={searchHighlightId} onOpenTaskInfo={setTaskInfoId} onToast={notify} onAddTask={handleAddTask}
            />
          </div>
          <div onMouseDown={(e) => startSplitDrag(e.clientX)} className="w-1 shrink-0 cursor-col-resize bg-gray-100 hover:bg-gray-300" />
          <div style={{ width: `${100 - splitPct}%` }} className="overflow-hidden">
            <ScheduleGantt
              state={effectiveState} orderInfo={orderInfo} computedById={computedById} canEdit={isEditing} dispatch={dispatch}
              collapsedIds={collapsedIds} selectedIds={selectedIds} setSelectedIds={setSelectedIds} focusedId={focusedId} setFocusedId={setFocusedId}
              scrollTop={scrollTop} onScroll={setScrollTop} containerHeight={containerHeight}
              searchHighlightId={searchHighlightId} zoom={zoom} onToast={notify}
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
          predecessors={taskInfoLinks.predecessors} successors={taskInfoLinks.successors}
          onClose={() => setTaskInfoId(null)}
          onManageCalendars={() => { setTaskInfoId(null); setShowCalendars(true); }}
          onSave={(patch) => {
            // One command for the whole dialog save (not a duration command + a field
            // command) — TaskInfoDialog already folds its never-auto-clear milestone
            // rule into `patch.is_milestone` itself, so a single full-row merge is correct.
            dispatchCommand(makeUpdateTaskFieldCommand(effectiveState, taskInfoId, patch, "Edit task"));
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
    </div>
  );
}

function buildTaskInfoLinks(state, orderInfo, taskId) {
  const displayIdOf = new Map(orderInfo.order.map((id, i) => [id, i + 1]));
  const predecessors = [];
  const successors = [];
  for (const l of Object.values(state.links)) {
    if (l.succ_id === taskId) predecessors.push({ linkId: l.id, type: l.type, lagMin: l.lag_min, otherTaskName: state.tasks[l.pred_id]?.name, otherDisplayId: displayIdOf.get(l.pred_id) });
    if (l.pred_id === taskId) successors.push({ linkId: l.id, type: l.type, lagMin: l.lag_min, otherTaskName: state.tasks[l.succ_id]?.name, otherDisplayId: displayIdOf.get(l.succ_id) });
  }
  return { predecessors, successors };
}
