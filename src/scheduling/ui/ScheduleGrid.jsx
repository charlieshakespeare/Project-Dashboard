import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, ChevronDown, AlertTriangle, Pencil, Hand, Flag, Calendar as CalendarIcon } from "lucide-react";
import { fromMinutes, toMinutes } from "../time.js";
import { parseDuration, formatDuration, parsePredecessors, formatPredecessors } from "../syntax.js";
import { useRowVirtualizer } from "./useRowVirtualizer.js";
import { visibleOrderOf } from "./hierarchy.js";
import {
  makeInsertTaskCommand, makeDeleteTaskCommand, makeMoveTaskCommand, makeIndentTaskCommand,
  makeOutdentTaskCommand, makeLinkCommand, makeUnlinkCommand, makeToggleMilestoneCommand,
  makeUpdateTaskFieldCommand, makeSetDurationCommand, makeSetPredecessorsCommand,
} from "./commands.js";
import { deriveProgressPatch, validateProgressPatch } from "./progress.js";
import { computeVariance, computeDurationVariance, rollupBaselineForSummary } from "./variance.js";

const ROW_HEIGHT = 28;
const BASE_EDITABLE_COLUMNS = ["name", "duration", "start", "finish", "predecessors"];
const PROGRESS_EDITABLE_COLUMNS = ["actualStart", "actualFinish", "percentComplete", "remainingDuration"];
const DEFAULT_WIDTHS = {
  indicators: 28, id: 34, name: 220, duration: 64, start: 92, finish: 92, predecessors: 90, totalFloat: 64, critical: 56,
  baselineStart: 92, baselineFinish: 92, baselineDuration: 70, startVar: 56, finishVar: 56, durationVar: 56,
  actualStart: 92, actualFinish: 92, percentComplete: 56, remainingDuration: 70,
};
const ACCENT = "#92D050";

function isoDate(iso) { return iso ? iso.slice(0, 10) : ""; }
function fmtVar(days) { return days == null ? "" : `${days > 0 ? "+" : ""}${days}d`; }

export function ScheduleGrid({
  state, orderInfo, computedById, canEdit, dispatch,
  collapsedIds, onToggleCollapse, selectedIds, setSelectedIds, focusedId, setFocusedId,
  scrollTop, onScroll, containerHeight, searchHighlightId, onOpenTaskInfo, onToast, onAddTask,
  visibleColumns, baselineData, calendar, filterSet, contractorLocked = false,
}) {
  // PB-6: a contractor schedule's logic/durations/progress come only from imports —
  // every edit entry point in this file checks this instead of the raw lock state.
  const effectiveCanEdit = canEdit && !contractorLocked;
  const editableColumns = useMemo(
    () => [...BASE_EDITABLE_COLUMNS, ...PROGRESS_EDITABLE_COLUMNS.filter((c) => visibleColumns.has(c))],
    [visibleColumns]
  );
  const [widths, setWidths] = useState(DEFAULT_WIDTHS);
  const [editingCell, setEditingCell] = useState(null); // { id, col, draft }
  const [focusedCol, setFocusedCol] = useState("name");
  const scrollRef = useRef(null);

  const displayIdOf = useMemo(() => new Map(orderInfo.order.map((id, i) => [id, i + 1])), [orderInfo.order]);

  const visibleOrder = useMemo(
    () => visibleOrderOf(orderInfo.order, state.tasks, collapsedIds).filter((id) => filterSet.has(id)),
    [orderInfo.order, state.tasks, collapsedIds, filterSet]
  );

  // Keeps the real DOM scroll position in sync when scrollTop changes for a
  // reason other than the user scrolling this pane (Gantt scrolled, or a
  // search match jumped here) — guarded so it never fights the onScroll
  // handler that updates the lifted scrollTop in the first place.
  useEffect(() => {
    if (scrollRef.current && scrollRef.current.scrollTop !== scrollTop) scrollRef.current.scrollTop = scrollTop;
  }, [scrollTop]);

  const { startIndex, endIndex, offsetY, totalHeight } = useRowVirtualizer({
    rowCount: visibleOrder.length, rowHeight: ROW_HEIGHT, scrollTop, viewportHeight: containerHeight,
  });
  const visibleRows = visibleOrder.slice(startIndex, endIndex + 1);

  const linksBySucc = useMemo(() => {
    const m = new Map();
    for (const l of Object.values(state.links)) {
      if (!m.has(l.succ_id)) m.set(l.succ_id, []);
      m.get(l.succ_id).push(l);
    }
    return m;
  }, [state.links]);

  function run(command) {
    if (!command) return;
    dispatch({ type: "APPLY_COMMAND", command });
  }

  function startEdit(id, col) {
    if (!effectiveCanEdit) return;
    if (PROGRESS_EDITABLE_COLUMNS.includes(col) && orderInfo.isSummary(id)) return; // % Complete etc. are rollup-only on a summary
    const task = state.tasks[id];
    const draft = col === "name" ? task.name ?? ""
      : col === "duration" ? formatDuration(task.duration_min)
      : col === "start" ? isoDate(computedById[id]?.earlyStart != null ? fromMinutes(computedById[id].earlyStart) : task.early_start)
      : col === "finish" ? isoDate(computedById[id]?.earlyFinish != null ? fromMinutes(computedById[id].earlyFinish) : task.early_finish)
      : col === "predecessors" ? formatPredecessors(linksBySucc.get(id) ?? [], { displayIdFor: (pid) => displayIdOf.get(pid) })
      : col === "actualStart" ? isoDate(task.actual_start)
      : col === "actualFinish" ? isoDate(task.actual_finish)
      : col === "percentComplete" ? String(task.percent_complete ?? 0)
      : col === "remainingDuration" ? formatDuration(task.remaining_min ?? Math.round((task.duration_min ?? 0) * (1 - (task.percent_complete ?? 0) / 100)))
      : "";
    setEditingCell({ id, col, draft });
  }

  function commitEdit() {
    if (!editingCell) return;
    const { id, col, draft } = editingCell;
    const task = state.tasks[id];
    if (col === "name") {
      run(makeUpdateTaskFieldCommand(state, id, { name: draft }));
    } else if (col === "duration") {
      const parsed = parseDuration(draft);
      if (parsed.error) { onToast(parsed.error); setEditingCell(null); return; }
      run(makeSetDurationCommand(state, id, parsed));
    } else if (col === "start" || col === "finish") {
      if (!draft) { setEditingCell(null); return; }
      const iso = `${draft}T08:00:00`;
      if (task.mode === "manual") {
        run(makeUpdateTaskFieldCommand(state, id, col === "start" ? { manual_start: iso } : { manual_finish: iso }));
      } else {
        const constraintType = col === "start" ? "SNET" : "FNET";
        run(makeUpdateTaskFieldCommand(state, id, { constraint_type: constraintType, constraint_date: iso }));
        onToast(`Constraint added: ${constraintType === "SNET" ? "Start No Earlier Than" : "Finish No Earlier Than"} ${draft}`);
      }
    } else if (col === "predecessors") {
      const ownDisplayId = displayIdOf.get(id);
      const { links, errors } = parsePredecessors(draft, { ownDisplayId, resolveDisplayId: (d) => orderInfo.order[d - 1] ?? null });
      if (errors.length) { onToast(errors[0]); setEditingCell(null); return; }
      const resolved = links.map((l) => ({ predTaskId: orderInfo.order[l.predDisplayId - 1], type: l.type, lagMin: l.lagMin, lagFormat: l.lagFormat }));
      run(makeSetPredecessorsCommand(state, id, resolved));
    } else if (col === "actualStart" || col === "actualFinish") {
      const edits = { [col === "actualStart" ? "actual_start" : "actual_finish"]: draft ? `${draft}T08:00:00` : null };
      if (edits.actual_start === null && task.actual_start != null && !window.confirm("Clearing the actual start also clears this task's progress. Continue?")) { setEditingCell(null); return; }
      commitProgressPatch(id, deriveProgressPatch(task, edits));
    } else if (col === "percentComplete") {
      const pct = Math.max(0, Math.min(100, Number(draft) || 0));
      commitProgressPatch(id, deriveProgressPatch(task, { percent_complete: pct }));
    } else if (col === "remainingDuration") {
      const parsed = parseDuration(draft);
      if (parsed.error) { onToast(parsed.error); setEditingCell(null); return; }
      commitProgressPatch(id, deriveProgressPatch(task, { remaining_min: parsed.minutes }));
    }
    setEditingCell(null);
  }

  function commitProgressPatch(id, patch) {
    const task = state.tasks[id];
    const error = validateProgressPatch(task, patch);
    if (error) { onToast(error.error); return; }
    run(makeUpdateTaskFieldCommand(state, id, patch, "Edit progress"));
  }

  function handleCellKeyDown(e, id, col) {
    if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      if (editingCell?.id === id && editingCell?.col === col) commitEdit();
      else startEdit(id, col);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEditingCell(null); // cancel — discards the draft, unlike the rest of the app's always-live fields
    } else if (e.key === "Tab" && editingCell) {
      e.preventDefault();
      commitEdit();
      const idx = editableColumns.indexOf(col);
      const nextCol = editableColumns[idx + 1];
      if (nextCol) startEdit(id, nextCol);
    }
  }

  function clickRow(id, e) {
    if (e.shiftKey && focusedId) {
      const a = visibleOrder.indexOf(focusedId);
      const b = visibleOrder.indexOf(id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSelectedIds(new Set(visibleOrder.slice(lo, hi + 1)));
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedIds);
      next.has(id) ? next.delete(id) : next.add(id);
      setSelectedIds(next);
      setFocusedId(id);
    } else {
      setSelectedIds(new Set([id]));
      setFocusedId(id);
    }
  }

  function handleRowOpKeyDown(e) {
    if (!effectiveCanEdit || editingCell) return;
    const id = focusedId;
    if ((e.key === "Enter" || e.key === "F2") && id) { e.preventDefault(); startEdit(id, focusedCol); }
    else if (e.key === "Insert") { e.preventDefault(); run(makeInsertTaskCommand(state, orderInfo, { afterId: id, parentId: id ? state.tasks[id]?.parent_id : null })); }
    else if (e.key === "Delete" && id) { e.preventDefault(); run(makeDeleteTaskCommand(state, orderInfo, id)); }
    else if (e.altKey && e.shiftKey && e.key === "ArrowRight" && id) { e.preventDefault(); run(makeIndentTaskCommand(state, orderInfo, id)); }
    else if (e.altKey && e.shiftKey && e.key === "ArrowLeft" && id) { e.preventDefault(); run(makeOutdentTaskCommand(state, orderInfo, id)); }
    else if (e.ctrlKey && e.key === "F2") { e.preventDefault(); run(makeLinkCommand(state, [...selectedIds])); }
    else if (e.ctrlKey && e.shiftKey && e.key === "F2") { e.preventDefault(); run(makeUnlinkCommand(state, [...selectedIds])); }
    else if (e.key === "ArrowUp" && id) { e.preventDefault(); const i = visibleOrder.indexOf(id); if (i > 0) { setFocusedId(visibleOrder[i - 1]); if (!e.shiftKey) setSelectedIds(new Set([visibleOrder[i - 1]])); } }
    else if (e.key === "ArrowDown" && id) { e.preventDefault(); const i = visibleOrder.indexOf(id); if (i < visibleOrder.length - 1) { setFocusedId(visibleOrder[i + 1]); if (!e.shiftKey) setSelectedIds(new Set([visibleOrder[i + 1]])); } }
  }

  function startColumnResize(col, startX) {
    const startWidth = widths[col];
    function onMove(ev) {
      const next = Math.max(32, startWidth + (ev.clientX - startX));
      setWidths((w) => ({ ...w, [col]: next }));
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  const OPTIONAL_COLUMN_DEFS = [
    { key: "baselineStart", label: "Baseline Start" }, { key: "baselineFinish", label: "Baseline Finish" }, { key: "baselineDuration", label: "Baseline Dur." },
    { key: "startVar", label: "Start Var" }, { key: "finishVar", label: "Finish Var" }, { key: "durationVar", label: "Dur. Var" },
    { key: "actualStart", label: "Actual Start" }, { key: "actualFinish", label: "Actual Finish" },
    { key: "percentComplete", label: "% Complete" }, { key: "remainingDuration", label: "Remaining Dur." },
  ];
  const columns = [
    { key: "indicators", label: "" }, { key: "id", label: "ID" }, { key: "name", label: "Task name" },
    { key: "duration", label: "Duration" }, { key: "start", label: "Start" }, { key: "finish", label: "Finish" },
    { key: "predecessors", label: "Predecessors" }, { key: "totalFloat", label: "Float" }, { key: "critical", label: "Crit." },
    ...OPTIONAL_COLUMN_DEFS.filter((c) => visibleColumns.has(c.key)),
  ];

  function baselineEntryFor(id) {
    if (!baselineData) return null;
    return orderInfo.isSummary(id)
      ? rollupBaselineForSummary(baselineData, orderInfo, state.tasks, id)
      : baselineData[state.tasks[id]?.uid] ?? null;
  }

  return (
    <div className="flex h-full flex-col" onKeyDown={handleRowOpKeyDown} tabIndex={0}>
      <div className="flex border-b border-gray-200 bg-gray-50 text-[0.6875rem] text-gray-400" style={{ height: 24 }}>
        {columns.map((c) => (
          <div key={c.key} className="relative shrink-0 border-r border-gray-100 px-1.5 py-1 truncate" style={{ width: widths[c.key] }}>
            {c.label}
            <span onMouseDown={(e) => startColumnResize(c.key, e.clientX)}
              className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-gray-300" />
          </div>
        ))}
      </div>
      {effectiveCanEdit && visibleOrder.length === 0 && (
        <div className="flex flex-col items-center gap-2 border-b border-gray-100 bg-gray-50 px-3 py-6 text-center">
          <p className="text-xs text-gray-400">No tasks yet.</p>
          <button onClick={onAddTask} className="xb-head rounded px-3 py-1.5 text-xs text-black" style={{ background: ACCENT }}>Add task</button>
        </div>
      )}
      <div ref={scrollRef} className="flex-1 overflow-auto" onScroll={(e) => onScroll(e.currentTarget.scrollTop)} style={{ height: containerHeight }}>
        <div style={{ height: totalHeight, position: "relative" }}>
          <div style={{ position: "absolute", top: offsetY, left: 0, right: 0 }}>
            {visibleRows.map((id) => (
              <GridRow key={id}
                task={state.tasks[id]} computed={computedById[id]} depth={orderInfo.depthOf.get(id) ?? 0}
                displayId={displayIdOf.get(id)} isSummary={orderInfo.isSummary(id)} collapsed={collapsedIds.has(id)}
                predecessors={linksBySucc.get(id) ?? []} displayIdOf={displayIdOf}
                selected={selectedIds.has(id)} focused={focusedId === id} highlighted={searchHighlightId === id}
                widths={widths} editingCell={editingCell?.id === id ? editingCell : null} canEdit={effectiveCanEdit}
                visibleColumns={visibleColumns} baselineEntry={baselineEntryFor(id)} calendar={calendar}
                onToggleCollapse={() => onToggleCollapse(id)}
                onClickRow={(e) => clickRow(id, e)}
                onFocusCell={(col) => setFocusedCol(col)}
                onDoubleClick={() => onOpenTaskInfo(id)}
                onDraftChange={(draft) => setEditingCell((ec) => (ec ? { ...ec, draft } : ec))}
                onCommitEdit={commitEdit}
                onKeyDown={(e, col) => handleCellKeyDown(e, id, col)}
                onToggleMilestone={() => run(makeToggleMilestoneCommand(state, id))}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function GridRow({
  task, computed, depth, displayId, isSummary, collapsed, predecessors, displayIdOf,
  selected, focused, highlighted, widths, editingCell, canEdit,
  onToggleCollapse, onClickRow, onFocusCell, onDoubleClick, onDraftChange, onCommitEdit, onKeyDown, onToggleMilestone,
  visibleColumns, baselineEntry, calendar,
}) {
  const start = computed?.earlyStart != null ? fromMinutes(computed.earlyStart) : task.early_start;
  const finish = computed?.earlyFinish != null ? fromMinutes(computed.earlyFinish) : task.early_finish;
  const isCritical = computed?.isCritical ?? task.is_critical;
  const totalFloat = computed?.totalFloatMin ?? task.total_float_min;

  const baselineStartMin = baselineEntry?.start != null ? toMinutes(baselineEntry.start) : null;
  const baselineFinishMin = baselineEntry?.finish != null ? toMinutes(baselineEntry.finish) : null;
  const currentStartMin = computed?.earlyStart ?? (task.early_start ? toMinutes(task.early_start) : null);
  const currentFinishMin = computed?.earlyFinish ?? (task.early_finish ? toMinutes(task.early_finish) : null);
  const startVar = computeVariance(calendar, currentStartMin, baselineStartMin);
  const finishVar = computeVariance(calendar, currentFinishMin, baselineFinishMin);
  const durationVar = computeDurationVariance(calendar, task.duration_min, baselineEntry?.duration_min ?? null);

  const cellClass = "shrink-0 border-r border-gray-100 px-1.5 flex items-center truncate";
  const rowStyle = { height: ROW_HEIGHT, background: highlighted ? "rgba(146,208,80,0.25)" : selected ? "#EAF6DA" : "white" };

  function editable(col, display) {
    if (editingCell?.col === col) {
      return (
        <input autoFocus value={editingCell.draft} onChange={(e) => onDraftChange(e.target.value)}
          onBlur={onCommitEdit} onKeyDown={(e) => onKeyDown(e, col)}
          className="w-full bg-white outline-none border border-gray-300 rounded px-0.5" />
      );
    }
    // Double-click is reserved for opening the Task Information dialog (row-level) —
    // Enter/F2 on the focused cell is what starts inline editing here.
    return <span tabIndex={-1} className="truncate w-full">{display}</span>;
  }

  return (
    <div className={`flex items-center text-xs cursor-default outline-none ${focused ? "ring-1 ring-inset ring-gray-400" : ""}`}
      style={rowStyle} onClick={onClickRow} onDoubleClick={onDoubleClick} tabIndex={-1}>
      <div className={cellClass} style={{ width: widths.indicators }}>
        {task.constraint_type && <Pencil size="0.6875rem" className="text-gray-400" title={`Constraint: ${task.constraint_type}`} />}
        {task.calendar_id && <CalendarIcon size="0.6875rem" className="text-gray-400" title="Has its own calendar" />}
        {task.mode === "manual" && <Hand size="0.6875rem" className="text-amber-500" title="Manually scheduled" />}
        {task.is_key_milestone && <Flag size="0.6875rem" className="text-black" title="Key milestone" />}
        {task.deadline && finish && finish > task.deadline && <AlertTriangle size="0.6875rem" className="text-red-500" title="Deadline missed" />}
      </div>
      <div className={cellClass} style={{ width: widths.id }}>{displayId}</div>
      <div className={cellClass} style={{ width: widths.name, paddingLeft: 4 + depth * 14 }} onClick={() => onFocusCell("name")}>
        {isSummary && (
          <button onClick={(e) => { e.stopPropagation(); onToggleCollapse(); }} className="mr-1 shrink-0 text-gray-500">
            {collapsed ? <ChevronRight size="0.75rem" /> : <ChevronDown size="0.75rem" />}
          </button>
        )}
        {task.is_milestone && !isSummary && (
          canEdit ? (
            <button onClick={(e) => { e.stopPropagation(); onToggleMilestone(); }} title="Milestone" className="mr-1 shrink-0">
              <span className="inline-block h-2 w-2 rotate-45" style={{ background: ACCENT }} />
            </button>
          ) : (
            <span className="mr-1 inline-block h-2 w-2 shrink-0 rotate-45" style={{ background: ACCENT }} title="Milestone" />
          )
        )}
        {editable("name", task.name)}
      </div>
      <div className={cellClass} style={{ width: widths.duration }} onClick={() => onFocusCell("duration")}>{editable("duration", formatDuration(task.duration_min))}</div>
      <div className={cellClass} style={{ width: widths.start }} onClick={() => onFocusCell("start")}>{editable("start", isoDate(start))}</div>
      <div className={cellClass} style={{ width: widths.finish }} onClick={() => onFocusCell("finish")}>{editable("finish", isoDate(finish))}</div>
      <div className={cellClass} style={{ width: widths.predecessors }} onClick={() => onFocusCell("predecessors")}>{editable("predecessors", formatPredecessors(predecessors, { displayIdFor: (pid) => displayIdOf.get(pid) }))}</div>
      <div className={cellClass} style={{ width: widths.totalFloat, color: totalFloat < 0 ? "#C81E1E" : undefined }}>{totalFloat != null ? Math.round(totalFloat / 60) + "h" : ""}</div>
      <div className={cellClass} style={{ width: widths.critical, color: isCritical ? "#C81E1E" : undefined }}>{isCritical ? "Yes" : ""}</div>

      {visibleColumns.has("baselineStart") && <div className={cellClass} style={{ width: widths.baselineStart }}>{isoDate(baselineEntry?.start)}</div>}
      {visibleColumns.has("baselineFinish") && <div className={cellClass} style={{ width: widths.baselineFinish }}>{isoDate(baselineEntry?.finish)}</div>}
      {visibleColumns.has("baselineDuration") && <div className={cellClass} style={{ width: widths.baselineDuration }}>{baselineEntry?.duration_min != null ? formatDuration(baselineEntry.duration_min) : ""}</div>}
      {visibleColumns.has("startVar") && <div className={cellClass} style={{ width: widths.startVar, color: startVar > 0 ? "#C81E1E" : undefined }}>{fmtVar(startVar)}</div>}
      {visibleColumns.has("finishVar") && <div className={cellClass} style={{ width: widths.finishVar, color: finishVar > 0 ? "#C81E1E" : undefined }}>{fmtVar(finishVar)}</div>}
      {visibleColumns.has("durationVar") && <div className={cellClass} style={{ width: widths.durationVar, color: durationVar > 0 ? "#C81E1E" : undefined }}>{fmtVar(durationVar)}</div>}
      {visibleColumns.has("actualStart") && <div className={cellClass} style={{ width: widths.actualStart }} onClick={() => !isSummary && onFocusCell("actualStart")}>{isSummary ? "" : editable("actualStart", isoDate(task.actual_start))}</div>}
      {visibleColumns.has("actualFinish") && <div className={cellClass} style={{ width: widths.actualFinish }} onClick={() => !isSummary && onFocusCell("actualFinish")}>{isSummary ? "" : editable("actualFinish", isoDate(task.actual_finish))}</div>}
      {visibleColumns.has("percentComplete") && (
        <div className={cellClass} style={{ width: widths.percentComplete }} onClick={() => !isSummary && onFocusCell("percentComplete")}>
          {isSummary ? `${task.percent_complete ?? 0}%` : editable("percentComplete", `${task.percent_complete ?? 0}%`)}
        </div>
      )}
      {visibleColumns.has("remainingDuration") && (
        <div className={cellClass} style={{ width: widths.remainingDuration }} onClick={() => !isSummary && onFocusCell("remainingDuration")}>
          {isSummary ? "" : editable("remainingDuration", formatDuration(task.remaining_min ?? Math.round((task.duration_min ?? 0) * (1 - (task.percent_complete ?? 0) / 100))))}
        </div>
      )}
    </div>
  );
}
