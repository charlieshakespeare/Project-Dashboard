import { useMemo, useRef, useState, useEffect } from "react";
import { toMinutes, fromMinutes } from "../time.js";
import { useRowVirtualizer } from "./useRowVirtualizer.js";
import { visibleOrderOf } from "./hierarchy.js";
import { makeDragMoveCommand, makeDragResizeCommand, makeDragCreateLinkCommand, makeUnlinkCommand } from "./commands.js";
import { resolveScheduleCalendar } from "./calendarCommands.js";
import { isWorkingDay, computeVariance, rollupBaselineForSummary } from "./variance.js";

const ROW_HEIGHT = 28;
const PIXELS_PER_DAY = { days: 32, weeks: 10, months: 4, quarters: 1.4 };
const ACCENT = "#92D050";
const CRITICAL_RED = "#EF4444"; // RAG.red.dot, duplicated here since ProgramReviewDashboard.jsx doesn't export it
const DAY_MIN = 24 * 60;

function dayStart(min) { return Math.floor(min / DAY_MIN) * DAY_MIN; }

export function ScheduleGantt({
  state, orderInfo, computedById, canEdit: canEditProp, dispatch,
  collapsedIds, selectedIds, setSelectedIds, focusedId, setFocusedId,
  scrollTop, onScroll, containerHeight, searchHighlightId,
  zoom, onToast, trackingView, progressLine, baselineData, filterSet, contractorLocked = false, ghostData,
}) {
  // PB-6: a contractor schedule's logic/durations/progress come only from imports —
  // every drag/edit entry point below already checks the plain `canEdit` name.
  const canEdit = canEditProp && !contractorLocked;
  const scrollRef = useRef(null);
  const [drag, setDrag] = useState(null); // { kind: "move"|"resize"|"link", taskId, startX, orig, ghost }
  const [hoverLinkTarget, setHoverLinkTarget] = useState(null);
  const [hoveredLinkId, setHoveredLinkId] = useState(null); // dependency arrow hovered for delete-on-click

  const visibleOrder = useMemo(
    () => visibleOrderOf(orderInfo.order, state.tasks, collapsedIds).filter((id) => filterSet.has(id)),
    [orderInfo.order, state.tasks, collapsedIds, filterSet]
  );
  const rowIndexOf = useMemo(() => new Map(visibleOrder.map((id, i) => [id, i])), [visibleOrder]);

  const { startIndex, endIndex } = useRowVirtualizer({
    rowCount: visibleOrder.length, rowHeight: ROW_HEIGHT, scrollTop, viewportHeight: containerHeight,
  });

  // Real schedule calendar once one exists (PB-4) — see calendarCommands.js's
  // resolveScheduleCalendar, also used by ScheduleGrid for baseline variance.
  const { calendar, namedExceptions } = useMemo(
    () => resolveScheduleCalendar(state),
    [state.scheduleMeta.calendar_id, state.calendars, state.exceptions]
  );
  const pxPerDay = PIXELS_PER_DAY[zoom] ?? PIXELS_PER_DAY.days;
  const pxPerMin = pxPerDay / DAY_MIN;

  const { originMin, endMin } = useMemo(() => {
    let min = toMinutes(state.scheduleMeta.start_date) ?? 0;
    let max = min + DAY_MIN * 30;
    for (const t of Object.values(state.tasks)) {
      const c = computedById[t.id];
      if (c?.earlyStart != null) min = Math.min(min, c.earlyStart);
      if (c?.earlyFinish != null) max = Math.max(max, c.earlyFinish);
    }
    return { originMin: dayStart(min) - DAY_MIN * 3, endMin: max + DAY_MIN * 5 };
  }, [state.scheduleMeta.start_date, state.tasks, computedById]);

  const xForMin = (min) => (min - originMin) * pxPerMin;
  const minForX = (x) => originMin + x / pxPerMin;
  const totalWidth = Math.max(400, xForMin(endMin));

  useEffect(() => {
    if (scrollRef.current && scrollRef.current.scrollTop !== scrollTop) scrollRef.current.scrollTop = scrollTop;
  }, [scrollTop]);

  const visibleRows = visibleOrder.slice(startIndex, endIndex + 1);

  // ---- drag handling (pointer events on the SVG, no DnD library — single-pointer drags don't need one) ----
  function barRectFor(taskId) {
    const task = state.tasks[taskId];
    const computed = computedById[taskId];
    const startM = computed?.earlyStart != null ? computed.earlyStart : toMinutes(task.early_start) ?? toMinutes(state.scheduleMeta.start_date);
    const finishM = computed?.earlyFinish != null ? computed.earlyFinish : toMinutes(task.early_finish) ?? startM;
    return { x1: xForMin(startM), x2: Math.max(xForMin(startM) + 2, xForMin(finishM)), startM, finishM };
  }

  // Tracking view: the task's own uid entry if it has one, else (for a summary
  // with none stored) the min/max of its children's baseline entries — see
  // variance.js's rollupBaselineForSummary.
  function baselineEntryFor(taskId) {
    if (!baselineData) return null;
    const task = state.tasks[taskId];
    if (!task) return null;
    return orderInfo.isSummary(taskId)
      ? rollupBaselineForSummary(baselineData, orderInfo, state.tasks, taskId)
      : baselineData[task.uid] ?? null;
  }

  function baselineRectFor(taskId) {
    const entry = baselineEntryFor(taskId);
    if (!entry || entry.start == null || entry.finish == null) return null;
    const startM = toMinutes(entry.start);
    const finishM = toMinutes(entry.finish);
    return { x1: xForMin(startM), x2: Math.max(xForMin(startM) + 2, xForMin(finishM)) };
  }

  function finishVarianceFor(taskId) {
    const entry = baselineEntryFor(taskId);
    const computed = computedById[taskId];
    if (!entry || entry.finish == null || computed?.earlyFinish == null) return null;
    return computeVariance(calendar, computed.earlyFinish, toMinutes(entry.finish));
  }

  // PB-6 Compare overlay: same {uid: {start,finish}} shape a baseline uses, just
  // sourced from whichever version the Compare dialog's "Show in Gantt" picked —
  // every task in a "full" comparison version already has its own start/finish,
  // so (unlike baselineEntryFor) there's no need to roll a summary up from children.
  function ghostRectFor(taskId) {
    if (!ghostData) return null;
    const task = state.tasks[taskId];
    const entry = task ? ghostData[task.uid] : null;
    if (!entry || entry.start == null || entry.finish == null) return null;
    const startM = toMinutes(entry.start);
    const finishM = toMinutes(entry.finish);
    return { x1: xForMin(startM), x2: Math.max(xForMin(startM) + 2, xForMin(finishM)) };
  }

  function onBarPointerDown(e, taskId, kind) {
    if (!canEdit) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = barRectFor(taskId);
    setDrag({ kind, taskId, startX: e.clientX, orig: rect, deltaDays: 0 });
    setSelectedIds(new Set([taskId]));
    setFocusedId(taskId);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function onPointerMove(e) {
    setDrag((d) => {
      if (!d) return d;
      const deltaPx = e.clientX - d.startX;
      const deltaDays = Math.round(deltaPx / pxPerDay);
      if (d.kind === "link") {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const targetId = el?.closest?.("[data-task-bar]")?.getAttribute("data-task-bar");
        setHoverLinkTarget(targetId && targetId !== d.taskId ? targetId : null);
      }
      return { ...d, deltaDays };
    });
  }

  function onPointerUp(e) {
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    setDrag((d) => {
      if (!d) return null;
      if (d.kind === "move" && d.deltaDays !== 0) {
        const iso = fromMinutes(d.orig.startM + d.deltaDays * DAY_MIN);
        dispatch({ type: "APPLY_COMMAND", command: makeDragMoveCommand(state, d.taskId, iso) });
        onToast(`Constraint added: Start No Earlier Than ${iso.slice(0, 10)}`);
      } else if (d.kind === "resize" && d.deltaDays !== 0) {
        const newDuration = Math.max(0, (state.tasks[d.taskId].duration_min ?? 0) + d.deltaDays * DAY_MIN);
        const cmd = makeDragResizeCommand(state, d.taskId, newDuration);
        if (cmd) dispatch({ type: "APPLY_COMMAND", command: cmd });
      } else if (d.kind === "link") {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const targetId = el?.closest?.("[data-task-bar]")?.getAttribute("data-task-bar");
        if (targetId && targetId !== d.taskId) {
          const cmd = makeDragCreateLinkCommand(state, d.taskId, targetId, "FS");
          if (cmd) dispatch({ type: "APPLY_COMMAND", command: cmd });
        }
      }
      return null;
    });
    setHoverLinkTarget(null);
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <GanttHeader originMin={originMin} totalWidth={totalWidth} xForMin={xForMin} pxPerDay={pxPerDay} zoom={zoom} />
      <div ref={scrollRef} className="flex-1 overflow-auto" onScroll={(e) => onScroll(e.currentTarget.scrollTop)} style={{ height: containerHeight }}>
        <svg width={totalWidth} height={visibleOrder.length * ROW_HEIGHT} style={{ display: "block" }}>
          <defs>
            <marker id="sched-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#9CA3AF" />
            </marker>
            <pattern id="sched-hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width="6" height="6" fill={ACCENT} />
              <line x1="0" y1="0" x2="0" y2="6" stroke="#6B8E35" strokeWidth="2" />
            </pattern>
          </defs>

          <NonWorkingShading calendar={calendar} namedExceptions={namedExceptions} originMin={originMin} endMin={endMin} xForMin={xForMin} height={visibleOrder.length * ROW_HEIGHT} />

          <TodayLine xForMin={xForMin} height={visibleOrder.length * ROW_HEIGHT} />
          {state.scheduleMeta.status_date && <StatusDateLine xForMin={xForMin} statusDateMin={toMinutes(state.scheduleMeta.status_date)} height={visibleOrder.length * ROW_HEIGHT} />}

          {/* Rows render at their true absolute y (startIndex+i)*ROW_HEIGHT within the
              full-height SVG — the surrounding div's native scroll shows the right slice,
              so there's no separate windowing offset to apply here (startIndex only
              decides which rows to skip rendering, never where to draw the rendered ones). */}
          <g>
            {visibleRows.map((id, i) => (
              <GanttRow key={id}
                task={state.tasks[id]} rect={barRectFor(id)} y={(startIndex + i) * ROW_HEIGHT}
                isSummary={orderInfo.isSummary(id)} isCritical={computedById[id]?.isCritical ?? state.tasks[id].is_critical}
                selected={selectedIds.has(id)} highlighted={searchHighlightId === id}
                dragging={drag?.taskId === id ? drag : null} linkHover={hoverLinkTarget === id}
                pxPerDay={pxPerDay} canEdit={canEdit}
                onPointerDown={(e, kind) => onBarPointerDown(e, id, kind)}
                onClick={() => { setSelectedIds(new Set([id])); setFocusedId(id); }}
                trackingView={trackingView} baselineRect={trackingView ? baselineRectFor(id) : null}
                finishVariance={trackingView ? finishVarianceFor(id) : null}
                ghostRect={ghostData ? ghostRectFor(id) : null}
              />
            ))}
          </g>

          {progressLine && <ProgressLine visibleRows={visibleRows} startIndex={startIndex} barRectFor={barRectFor} tasksById={state.tasks} />}

          <DependencyArrows state={state} rowIndexOf={rowIndexOf} barRectFor={barRectFor} startIndex={startIndex} endIndex={endIndex}
            canEdit={canEdit} dispatch={dispatch} hoveredLinkId={hoveredLinkId} onHoverLink={setHoveredLinkId} />
        </svg>
      </div>
    </div>
  );
}

function GanttHeader({ originMin, totalWidth, xForMin, pxPerDay, zoom }) {
  const days = Math.ceil(totalWidth / pxPerDay);
  const topTicks = [];
  const bottomTicks = [];
  let lastTopKey = null;

  for (let i = 0; i <= days; i++) {
    const min = originMin + i * DAY_MIN;
    const d = new Date(min * 60000);
    if (zoom === "days" || zoom === "weeks") {
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
      if (key !== lastTopKey) { topTicks.push({ x: xForMin(min), label: d.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }) }); lastTopKey = key; }
      if (zoom === "days" || d.getUTCDay() === 1) bottomTicks.push({ x: xForMin(min), label: zoom === "days" ? String(d.getUTCDate()) : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }) });
    } else {
      const key = String(d.getUTCFullYear());
      if (key !== lastTopKey) { topTicks.push({ x: xForMin(min), label: key }); lastTopKey = key; }
      if (zoom === "months" ? d.getUTCDate() === 1 : d.getUTCDate() === 1 && d.getUTCMonth() % 3 === 0) {
        bottomTicks.push({ x: xForMin(min), label: zoom === "months" ? d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }) : `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}` });
      }
    }
  }

  return (
    <div className="relative shrink-0 border-b border-gray-200 bg-gray-50 overflow-hidden" style={{ height: 36, width: "100%" }}>
      <div style={{ position: "relative", width: totalWidth, height: 36 }}>
        {topTicks.map((t, i) => <div key={i} className="absolute top-0 text-[0.625rem] text-gray-500 px-1 border-l border-gray-200" style={{ left: t.x }}>{t.label}</div>)}
        {bottomTicks.map((t, i) => <div key={i} className="absolute bottom-0 text-[0.625rem] text-gray-400 px-0.5 border-l border-gray-100" style={{ left: t.x }}>{t.label}</div>)}
      </div>
    </div>
  );
}

/** named exceptions (holidays/shutdowns/RDO/wet weather) get a distinct amber fill plus
    a hover title naming them; an ordinary weekly-pattern non-working day (a weekend)
    keeps the plain grey. Renders at every zoom level — a multi-week shutdown needs to
    stay visible even zoomed out, which is exactly when it matters most. */
function NonWorkingShading({ calendar, namedExceptions, originMin, endMin, xForMin, height }) {
  function namedExceptionAt(ds) {
    return namedExceptions.find((e) => ds >= e.startMin && ds <= e.endMin) ?? null;
  }

  const rects = [];
  for (let min = dayStart(originMin); min < endMin; min += DAY_MIN) {
    if (!isWorkingDay(calendar, min)) { // PB-5 fix: was sampling 1am, which falls outside every realistic calendar's hours — see variance.js
      const named = namedExceptionAt(min);
      const x = xForMin(min);
      const width = xForMin(min + DAY_MIN) - x;
      rects.push(
        <rect key={min} x={x} y={0} width={width} height={height} fill={named ? "rgba(217,119,6,0.18)" : "#F3F4F6"}>
          {named && <title>{named.name}</title>}
        </rect>
      );
    }
  }
  return <>{rects}</>;
}

function TodayLine({ xForMin, height }) {
  const x = xForMin(toMinutes(new Date().toISOString().slice(0, 10) + "T00:00:00"));
  return <line x1={x} y1={0} x2={x} y2={height} stroke="#EF4444" strokeDasharray="2,2" strokeWidth={1} />;
}

/** Always shown when a status date is set (not gated by the tracking/progress-line
    toggles) — a solid line distinct from TodayLine's red dashes, since the two
    dates often differ. */
function StatusDateLine({ xForMin, statusDateMin, height }) {
  const x = xForMin(statusDateMin);
  return <line x1={x} y1={0} x2={x} y2={height} stroke="#2563EB" strokeWidth={1.5} />;
}

/** Simplified progress line: connects, for each visible non-milestone row with
    some progress, the point along its bar where progress has reached — a
    lighter-weight reading of MS Project's own progress line (which also kinks
    at the status date to show ahead/behind) rather than a pixel-exact copy. */
function ProgressLine({ visibleRows, startIndex, barRectFor, tasksById }) {
  const points = [];
  visibleRows.forEach((id, i) => {
    const task = tasksById[id];
    const percent = task?.percent_complete ?? 0;
    if (!task || task.is_milestone || percent <= 0) return;
    const rect = barRectFor(id);
    const x = rect.x1 + (rect.x2 - rect.x1) * (percent / 100);
    const y = (startIndex + i) * ROW_HEIGHT + ROW_HEIGHT / 2;
    points.push(`${x},${y}`);
  });
  if (points.length < 2) return null;
  return <polyline points={points.join(" ")} fill="none" stroke="#2563EB" strokeWidth={1.5} strokeDasharray="4,2" />;
}

function GanttRow({
  task, rect, y, isSummary, isCritical, selected, highlighted, dragging, linkHover, pxPerDay, canEdit, onPointerDown, onClick,
  trackingView, baselineRect, finishVariance, ghostRect,
}) {
  const barHeight = isSummary ? 8 : task.is_milestone ? 14 : 16;
  const barY = y + (ROW_HEIGHT - barHeight) / 2;
  const dragOffsetPx = dragging ? dragging.deltaDays * pxPerDay : 0;
  const x1 = rect.x1 + (dragging?.kind === "move" ? dragOffsetPx : 0);
  const x2 = (dragging?.kind === "resize" ? Math.max(x1 + 2, rect.x2 + dragOffsetPx) : rect.x2 + (dragging?.kind === "move" ? dragOffsetPx : 0));
  const fill = isCritical ? CRITICAL_RED : isSummary ? "#374151" : ACCENT;
  const percent = task.percent_complete ?? 0;
  const baselineY = barY + barHeight + 2;
  const varianceLabel = finishVariance == null ? "" : finishVariance === 0 ? " (on baseline)" : ` (${finishVariance > 0 ? "+" : ""}${finishVariance}d)`;

  return (
    <g data-task-bar={task.id} className="cursor-pointer" onClick={onClick}>
      {highlighted && <rect x={0} y={y} width={100000} height={ROW_HEIGHT} fill="rgba(146,208,80,0.15)" />}
      {selected && <rect x={0} y={y} width={100000} height={ROW_HEIGHT} fill="rgba(0,0,0,0.03)" />}
      {linkHover && <rect x={x1 - 3} y={barY - 3} width={x2 - x1 + 6} height={barHeight + 6} fill="none" stroke={ACCENT} strokeWidth={2} rx={3} />}

      {/* PB-6 Compare overlay: a dashed outline at the comparison version's own dates,
          distinct from tracking view's solid grey baseline bar below. */}
      {ghostRect && (
        <rect x={ghostRect.x1} y={barY} width={Math.max(2, ghostRect.x2 - ghostRect.x1)} height={barHeight} rx={2}
          fill="none" stroke="#9333EA" strokeWidth={1.5} strokeDasharray="3,2" />
      )}

      {/* Tracking view: a thin grey bar under the task bar, or a hollow diamond for a
          milestone baseline — drawn first so the live bar sits on top of it. */}
      {trackingView && baselineRect && (
        task.is_milestone ? (
          <rect x={baselineRect.x1 - 3.5} y={baselineY} width={7} height={7} fill="white" stroke="#9CA3AF" strokeWidth={1.5} transform={`rotate(45, ${baselineRect.x1}, ${baselineY + 3.5})`} />
        ) : (
          <rect x={baselineRect.x1} y={baselineY} width={Math.max(2, baselineRect.x2 - baselineRect.x1)} height={3} fill="#9CA3AF" />
        )
      )}

      {task.is_milestone ? (
        <rect x={x1 - barHeight / 2} y={barY} width={barHeight} height={barHeight} fill={fill} transform={`rotate(45, ${x1}, ${barY + barHeight / 2})`} />
      ) : isSummary ? (
        <>
          <rect x={x1} y={barY} width={Math.max(2, x2 - x1)} height={barHeight} fill={fill} />
          <polygon points={`${x1},${barY + barHeight} ${x1 - 5},${barY + barHeight + 6} ${x1 + 5},${barY + barHeight + 6}`} fill={fill} />
          <polygon points={`${x2},${barY + barHeight} ${x2 - 5},${barY + barHeight + 6} ${x2 + 5},${barY + barHeight + 6}`} fill={fill} />
        </>
      ) : (
        <>
          <rect x={x1} y={barY} width={Math.max(2, x2 - x1)} height={barHeight} rx={2} fill={task.mode === "manual" ? "url(#sched-hatch)" : fill} stroke={task.mode === "manual" ? fill : "none"} strokeWidth={task.mode === "manual" ? 1 : 0} />
          {percent > 0 && <rect x={x1} y={barY + barHeight * 0.3} width={Math.max(0, (x2 - x1) * (percent / 100))} height={barHeight * 0.4} fill="rgba(0,0,0,0.35)" />}
        </>
      )}
      <text x={x2 + 4} y={barY + barHeight / 2 + 3} fontSize={10} fill="#374151">
        {task.name}
        {trackingView && varianceLabel && <tspan fill={finishVariance > 0 ? CRITICAL_RED : "#6B7280"}>{varianceLabel}</tspan>}
      </text>

      {canEdit && !task.is_milestone && (
        <>
          <rect x={x1} y={barY} width={Math.max(2, x2 - x1)} height={barHeight} fill="transparent" onPointerDown={(e) => onPointerDown(e, "move")} />
          <rect x={x2 - 3} y={barY} width={6} height={barHeight} fill="transparent" style={{ cursor: "ew-resize" }} onPointerDown={(e) => onPointerDown(e, "resize")} />
          <circle cx={x2 + 2} cy={barY + barHeight / 2} r={4} fill="white" stroke="#9CA3AF" strokeWidth={1} style={{ cursor: "crosshair" }} onPointerDown={(e) => onPointerDown(e, "link")} />
        </>
      )}
    </g>
  );
}

const EXIT_DIR = { FS: 1, FF: 1, SS: -1, SF: -1 }; // direction the path leaves the predecessor's anchor
const ENTER_DIR = { FS: 1, SS: 1, FF: -1, SF: -1 }; // direction of travel arriving at the successor's anchor

function elbowPath(predAnchorX, predY, succAnchorX, succY, type, step = 10) {
  const exitDir = EXIT_DIR[type] ?? 1;
  const enterDir = ENTER_DIR[type] ?? 1;
  const xOut = predAnchorX + exitDir * step;
  const xIn = succAnchorX - enterDir * step;
  const ym = (predY + succY) / 2;
  return `M${predAnchorX},${predY} L${xOut},${predY} L${xOut},${ym} L${xIn},${ym} L${xIn},${succY} L${succAnchorX},${succY}`;
}

function DependencyArrows({ state, rowIndexOf, barRectFor, startIndex, endIndex, canEdit, dispatch, hoveredLinkId, onHoverLink }) {
  const overscanRows = 10;
  const paths = [];
  for (const link of Object.values(state.links)) {
    const predRow = rowIndexOf.get(link.pred_id);
    const succRow = rowIndexOf.get(link.succ_id);
    if (predRow == null || succRow == null) continue;
    // Only draw for rows in or near the viewport (both ends) — a schedule can have thousands of links.
    if ((predRow < startIndex - overscanRows || predRow > endIndex + overscanRows) &&
        (succRow < startIndex - overscanRows || succRow > endIndex + overscanRows)) continue;

    const predRect = barRectFor(link.pred_id);
    const succRect = barRectFor(link.succ_id);
    const predY = predRow * ROW_HEIGHT + ROW_HEIGHT / 2;
    const succY = succRow * ROW_HEIGHT + ROW_HEIGHT / 2;
    const predAnchorX = link.type === "SS" || link.type === "SF" ? predRect.x1 : predRect.x2;
    const succAnchorX = link.type === "FS" || link.type === "SS" ? succRect.x1 : succRect.x2;
    const d = elbowPath(predAnchorX, predY, succAnchorX, succY, link.type);
    const hovered = hoveredLinkId === link.id;

    paths.push(
      <g key={link.id}>
        <path d={d} fill="none" stroke={hovered ? CRITICAL_RED : "#9CA3AF"} strokeWidth={hovered ? 2 : 1} markerEnd="url(#sched-arrow)" />
        {canEdit && (
          // Wide, invisible "hit" path on top of the thin visible one — pointer-events
          // explicitly set to "stroke" rather than relying on a transparent stroke's
          // default hit-testing, which some browsers treat as unpainted.
          <path d={d} fill="none" stroke="transparent" strokeWidth={10} style={{ cursor: "pointer", pointerEvents: "stroke" }}
            onMouseEnter={() => onHoverLink(link.id)} onMouseLeave={() => onHoverLink((id) => (id === link.id ? null : id))}
            onClick={() => { onHoverLink(null); dispatch({ type: "APPLY_COMMAND", command: makeUnlinkCommand(state, [link.pred_id, link.succ_id]) }); }}>
            <title>Click to remove this dependency (Ctrl+Z to undo)</title>
          </path>
        )}
      </g>
    );
  }
  return <>{paths}</>;
}
