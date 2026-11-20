import { toMinutes } from "./time.js";
import { defaultCalendar, isWorking, nextWorkingStart, prevWorkingEnd, addWorking, workingBetween } from "./calendar.js";

/**
 * computeSchedule(input) -> { tasks: { [id]: Computed }, warnings: [] }
 *
 * Pure. Never throws — every failure mode becomes a warning and the rest of
 * the network is still scheduled as far as possible.
 *
 * input = {
 *   projectStart: "YYYY-MM-DDTHH:mm:ss",
 *   statusDate: "YYYY-MM-DDTHH:mm:ss" | null,
 *   calendars: { [calendarId]: Calendar },   // see calendar.js
 *   defaultCalendarId: string | undefined,   // falls back to calendar.js's defaultCalendar() if absent
 *   options: { unstartedAfterStatusDate, criticalFloatThreshold, hoursPerDay, daysPerWeek, daysPerMonth },
 *   tasks: [{ id, parentId, sortIndex, name, mode: "auto"|"manual", durationMin, isMilestone,
 *             constraintType, constraintDate, deadline, calendarId,
 *             percentComplete, actualStart, actualFinish, remainingMin,
 *             manualStart, manualFinish }],
 *   links: [{ predId, succId, type: "FS"|"SS"|"FF"|"SF", lagMin, lagFormat: "working"|"elapsed"|"percent" }],
 * }
 *
 * Computed per task = {
 *   earlyStart, earlyFinish, lateStart, lateFinish,   // minutes (time.js)
 *   totalFloatMin, freeFloatMin, isCritical,
 *   start, finish,                                     // the dates actually reported (== early dates, except
 *                                                        // where progress/manual scheduling fixes them — rule 10/11)
 *   percentComplete,                                    // echoed back (rolled up for summaries)
 * }
 */
export function computeSchedule(input) {
  const warnings = [];
  const options = {
    unstartedAfterStatusDate: true,
    criticalFloatThreshold: 0,
    ...input.options,
  };
  const projectStartMin = toMinutes(input.projectStart);
  const statusDateMin = input.statusDate ? toMinutes(input.statusDate) : null;
  const calendars = input.calendars ?? {};
  const fallbackCalendar = calendars[input.defaultCalendarId] ?? defaultCalendar();
  const calendarFor = (task) => calendars[task?.calendarId] ?? fallbackCalendar;

  const byId = new Map(input.tasks.map((t) => [t.id, t]));
  const childrenOf = new Map(input.tasks.map((t) => [t.id, []]));
  for (const t of input.tasks) {
    if (t.parentId != null) {
      if (!childrenOf.has(t.parentId)) warnings.push({ type: "missing-parent", taskId: t.id, parentId: t.parentId });
      else childrenOf.get(t.parentId).push(t);
    }
  }
  const isSummary = (id) => (childrenOf.get(id) ?? []).length > 0;

  // ---- Rule 13 (partial): validate links before building the graph ----
  const validLinks = [];
  for (const link of input.links ?? []) {
    if (!byId.has(link.predId) || !byId.has(link.succId)) {
      warnings.push({ type: "link-missing-task", predId: link.predId, succId: link.succId });
      continue;
    }
    validLinks.push(link);
  }

  // ---- Rule 3: a link whose successor is a summary constrains every leaf
  // descendant of that summary directly, rather than the summary itself
  // (the summary has no independent schedule — only a rollup). A link whose
  // PREDECESSOR is a summary is left as-is: the summary's own rolled-up
  // early/late dates (computed during the topological walk below) already
  // serve as that event. ----
  function leafDescendants(id) {
    const kids = childrenOf.get(id) ?? [];
    if (kids.length === 0) return [id];
    return kids.flatMap((k) => leafDescendants(k.id));
  }
  const expandedLinks = [];
  for (const link of validLinks) {
    if (isSummary(link.succId)) {
      for (const leafId of leafDescendants(link.succId)) {
        expandedLinks.push({ ...link, succId: leafId, viaSummary: link.succId });
      }
    } else {
      expandedLinks.push(link);
    }
  }

  // ---- Build the dependency graph for a single topological pass: ----
  // child -> parent (so a summary rolls up only after every child is done)
  // pred -> succ for every expanded link
  const predsOf = new Map(input.tasks.map((t) => [t.id, []])); // for forward pass
  const succsOf = new Map(input.tasks.map((t) => [t.id, []])); // for backward pass
  const outEdges = new Map(input.tasks.map((t) => [t.id, []])); // for topo sort
  const inDegree = new Map(input.tasks.map((t) => [t.id, 0]));

  function addEdge(fromId, toId) {
    outEdges.get(fromId).push(toId);
    inDegree.set(toId, (inDegree.get(toId) ?? 0) + 1);
  }
  for (const t of input.tasks) {
    if (t.parentId != null && childrenOf.has(t.parentId)) addEdge(t.id, t.parentId);
  }
  for (const link of expandedLinks) {
    addEdge(link.predId, link.succId);
    predsOf.get(link.succId).push(link);
    succsOf.get(link.predId).push(link);
  }

  // ---- Kahn's algorithm: also IS the cycle detector (rule 12). ----
  const order = [];
  const indeg = new Map(inDegree);
  const queue = input.tasks.map((t) => t.id).filter((id) => indeg.get(id) === 0);
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const next of outEdges.get(id)) {
      indeg.set(next, indeg.get(next) - 1);
      if (indeg.get(next) === 0) queue.push(next);
    }
  }
  if (order.length < input.tasks.length) {
    const cyclic = input.tasks.map((t) => t.id).filter((id) => !order.includes(id));
    warnings.push({ type: "cycle", taskIds: cyclic });
    // The acyclic remainder still gets scheduled below (order already holds it);
    // cyclic tasks are left out of `order` entirely and simply never computed.
  }

  const computed = new Map();

  // ---- Lag conversion: working minutes, elapsed (calendar) minutes, or a
  // percentage of the predecessor task's own duration. ----
  function lagToWorkingMinutes(link, predTask, cal) {
    const lag = link.lagMin ?? 0;
    if (link.lagFormat === "percent") return Math.round((predTask.durationMin ?? 0) * (lag / 100));
    if (link.lagFormat === "elapsed") return lag; // treated as calendar minutes, added outside the working-time walk
    return lag; // working minutes (default) — walked through addWorking, which already skips non-working time
  }

  // Applies a link's lag, respecting elapsed vs working time.
  function applyLag(cal, fromMin, link, predTask) {
    const lag = lagToWorkingMinutes(link, predTask, cal);
    if (link.lagFormat === "elapsed") return fromMin + lag; // pure calendar-time shift, no calendar skipping
    return addWorking(cal, fromMin, lag);
  }

  // ---- Forward pass ----
  for (const id of order) {
    const task = byId.get(id);
    const cal = calendarFor(task);

    if (isSummary(id)) {
      const kids = childrenOf.get(id).map((k) => computed.get(k.id)).filter(Boolean);
      if (kids.length === 0) continue;
      const earlyStart = Math.min(...kids.map((k) => k.earlyStart));
      const earlyFinish = Math.max(...kids.map((k) => k.earlyFinish));
      const totalDuration = childrenOf.get(id).reduce((s, k) => s + (k.durationMin ?? 0), 0) || 1;
      const weightedPct = childrenOf.get(id).reduce((s, k) => s + (k.durationMin ?? 0) * ((k.percentComplete ?? 0) / 100), 0);
      computed.set(id, {
        earlyStart, earlyFinish, start: earlyStart, finish: earlyFinish,
        percentComplete: Math.round((weightedPct / totalDuration) * 100),
        durationMin: earlyFinish - earlyStart, // not used for rollup further up beyond this value
      });
      continue;
    }

    // Two separate floors: FS/SS links bound the START directly (startFloor);
    // FF/SF links bound the FINISH directly (finishFloor, kept as the raw
    // target, never pre-converted to a start). A finish target is often
    // itself a "day-open" instant (e.g. exactly 08:00, whenever the thing
    // it's tied to has no working time immediately before it) that a
    // forward duration-walk can structurally never land back on exactly
    // (forward walks only ever land mid-interval or at a interval's CLOSE) —
    // so finishFloor is applied as its own max() against the computed
    // earlyFinish below, rather than folded into startFloor and trusted to
    // round-trip through a backward-then-forward walk.
    let startFloor = projectStartMin;
    let finishFloor = null;
    for (const link of predsOf.get(id)) {
      const predComputed = computed.get(link.predId);
      if (!predComputed) continue; // predecessor itself was cyclic/unscheduled
      const predTask = byId.get(link.predId);
      if (link.type === "SS") {
        startFloor = Math.max(startFloor, applyLag(cal, predComputed.earlyStart, link, predTask));
      } else if (link.type === "FF") {
        const target = applyLag(cal, predComputed.earlyFinish, link, predTask);
        finishFloor = finishFloor == null ? target : Math.max(finishFloor, target);
      } else if (link.type === "SF") {
        const target = applyLag(cal, predComputed.earlyStart, link, predTask);
        finishFloor = finishFloor == null ? target : Math.max(finishFloor, target);
      } else {
        // FS (default)
        startFloor = Math.max(startFloor, applyLag(cal, predComputed.earlyFinish, link, predTask));
      }
    }

    let earlyStart = nextWorkingStart(cal, startFloor);
    if (finishFloor != null) {
      const derivedStart = task.isMilestone ? finishFloor : nextWorkingStart(cal, addWorking(cal, finishFloor, -(task.durationMin ?? 0)));
      earlyStart = Math.max(earlyStart, derivedStart);
    }
    const constraintMin = task.constraintDate ? toMinutes(task.constraintDate) : null;

    // ---- Rule 5: constraints. ASAP/ALAP both resolve to the predecessor
    // floor for the forward/early pass — true ALAP placement (pushing a task
    // as late as the backward pass allows, absent other constraints) is a
    // known, documented simplification versus MS Project; flagged rather
    // than guessed at, pending a real fixture to check it against. ----
    switch (task.constraintType) {
      case "SNET":
        earlyStart = Math.max(earlyStart, constraintMin);
        break;
      case "MSO":
        if (constraintMin != null) {
          if (earlyStart > constraintMin) warnings.push({ type: "constraint-conflict", taskId: id, constraintType: "MSO" });
          earlyStart = constraintMin;
        }
        break;
      case "SNLT":
        if (constraintMin != null && earlyStart > constraintMin) {
          warnings.push({ type: "constraint-conflict", taskId: id, constraintType: "SNLT" });
        }
        break;
      // FNET/FNLT/MFO are applied after earlyFinish is known, below.
      default:
        break;
    }

    let earlyFinish = task.isMilestone ? earlyStart : addWorking(cal, earlyStart, task.durationMin ?? 0);
    if (finishFloor != null) earlyFinish = Math.max(earlyFinish, finishFloor);

    if (task.constraintType === "FNET" && constraintMin != null) {
      earlyFinish = Math.max(earlyFinish, constraintMin);
      earlyStart = task.isMilestone ? earlyFinish : prevWorkingEnd(cal, addWorking(cal, earlyFinish, -(task.durationMin)));
      earlyStart = nextWorkingStart(cal, earlyStart);
    } else if (task.constraintType === "MFO" && constraintMin != null) {
      if (earlyFinish > constraintMin) warnings.push({ type: "constraint-conflict", taskId: id, constraintType: "MFO" });
      earlyFinish = constraintMin;
      earlyStart = task.isMilestone ? earlyFinish : addWorking(cal, earlyFinish, -(task.durationMin));
    } else if (task.constraintType === "FNLT" && constraintMin != null && earlyFinish > constraintMin) {
      warnings.push({ type: "constraint-conflict", taskId: id, constraintType: "FNLT" });
    }

    // ---- Rule 11: progress. ----
    const actualStartMin = task.actualStart ? toMinutes(task.actualStart) : null;
    const actualFinishMin = task.actualFinish ? toMinutes(task.actualFinish) : null;
    let percentComplete = task.percentComplete ?? 0;

    if (actualFinishMin != null) {
      earlyStart = actualStartMin ?? actualFinishMin;
      earlyFinish = actualFinishMin;
      percentComplete = 100;
      if (actualStartMin != null && actualFinishMin < actualStartMin) {
        warnings.push({ type: "actual-finish-before-start", taskId: id });
      }
    } else if (actualStartMin != null) {
      earlyStart = actualStartMin;
      const remaining = task.remainingMin ?? Math.round((task.durationMin ?? 0) * (1 - percentComplete / 100));
      const resumeFrom = statusDateMin != null ? Math.max(statusDateMin, earlyStart) : earlyStart;
      earlyFinish = task.isMilestone ? earlyStart : addWorking(cal, nextWorkingStart(cal, resumeFrom), remaining);
    } else if (options.unstartedAfterStatusDate && statusDateMin != null) {
      if (earlyStart < statusDateMin) {
        earlyStart = nextWorkingStart(cal, statusDateMin);
        earlyFinish = task.isMilestone ? earlyStart : addWorking(cal, earlyStart, task.durationMin ?? 0);
      }
    }

    // ---- Rule 10: manually scheduled tasks keep their own given dates,
    // computed above only so they still produce a value for successors/float;
    // the fixed manual dates now override whatever the forward pass derived. ----
    if (task.mode === "manual") {
      if (task.manualStart) earlyStart = toMinutes(task.manualStart);
      if (task.manualFinish) earlyFinish = toMinutes(task.manualFinish);
      else if (task.manualStart) earlyFinish = task.isMilestone ? earlyStart : addWorking(cal, earlyStart, task.durationMin ?? 0);
    }

    // ---- Rule 6: deadlines never move the task — just recorded for the
    // backward pass (which caps lateFinish) and warned on here if already missed. ----
    const deadlineMin = task.deadline ? toMinutes(task.deadline) : null;
    if (deadlineMin != null && earlyFinish > deadlineMin) {
      warnings.push({ type: "deadline-missed", taskId: id });
    }

    computed.set(id, {
      earlyStart, earlyFinish, start: earlyStart, finish: earlyFinish,
      percentComplete, durationMin: task.durationMin ?? 0, deadlineMin,
    });
  }

  // ---- Backward pass (rule 7): reverse topological order. ----
  const projectLateFinish = Math.max(
    ...order.filter((id) => !isSummary(id)).map((id) => computed.get(id)?.earlyFinish ?? projectStartMin),
    projectStartMin
  );

  // Inverse of applyLag: given a target date on the successor side, finds
  // the predecessor-side late date that produces it once the lag is applied.
  function reverseApplyLag(cal, toMin, link, predTask) {
    const lag = lagToWorkingMinutes(link, predTask, cal);
    if (link.lagFormat === "elapsed") return toMin - lag;
    return addWorking(cal, toMin, -lag);
  }

  const lateDates = new Map(); // id -> { lateStart, lateFinish }, filled in this same reverse pass

  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (isSummary(id)) continue; // summaries' late dates are rolled up from children below, after children are done (reverse order already guarantees this)
    const task = byId.get(id);
    const self = computed.get(id);
    if (!self) continue;
    const cal = calendarFor(task);

    let lateFinishCandidates = [];
    for (const link of succsOf.get(id)) {
      const succLate = lateDates.get(link.succId);
      if (!succLate) continue; // successor was cyclic/unscheduled
      let candidateFinish;
      if (link.type === "SS") {
        const impliedStart = reverseApplyLag(cal, succLate.lateStart, link, task);
        candidateFinish = task.isMilestone ? impliedStart : addWorking(cal, impliedStart, task.durationMin ?? 0);
      } else if (link.type === "SF") {
        candidateFinish = reverseApplyLag(cal, succLate.lateFinish, link, task);
      } else if (link.type === "FF") {
        candidateFinish = reverseApplyLag(cal, succLate.lateFinish, link, task);
      } else {
        // FS (default)
        candidateFinish = reverseApplyLag(cal, succLate.lateStart, link, task);
      }
      lateFinishCandidates.push(candidateFinish);
    }

    let lateFinish = lateFinishCandidates.length ? Math.min(...lateFinishCandidates) : projectLateFinish;
    if (self.deadlineMin != null) lateFinish = Math.min(lateFinish, self.deadlineMin);

    const lateStart = task.isMilestone ? lateFinish : addWorking(cal, lateFinish, -(task.durationMin ?? 0));

    const totalFloatMin = lateStart >= self.earlyStart
      ? workingBetween(cal, self.earlyStart, lateStart)
      : -workingBetween(cal, lateStart, self.earlyStart);

    lateDates.set(id, { lateStart, lateFinish });
    computed.set(id, {
      ...self, lateStart, lateFinish, totalFloatMin,
      isCritical: totalFloatMin <= options.criticalFloatThreshold,
    });
  }

  // ---- Free float: how far this task can slip without delaying its
  // successors (or, with none, the whole project). Must be WORKING minutes
  // (via workingBetween), not a raw minute subtraction — a raw subtraction
  // across a weekend would count the weekend itself as slack.
  for (const id of order) {
    if (isSummary(id)) continue;
    const self = computed.get(id);
    if (!self) continue;
    const cal = calendarFor(byId.get(id));
    const succLinks = succsOf.get(id);
    let freeFloatMin;
    if (succLinks.length === 0) {
      freeFloatMin = self.totalFloatMin;
    } else {
      const earliestSuccNeed = Math.min(
        ...succLinks.map((link) => {
          const succSelf = computed.get(link.succId);
          return succSelf ? succSelf.earlyStart : Infinity;
        })
      );
      freeFloatMin = earliestSuccNeed === Infinity ? self.totalFloatMin : workingBetween(cal, self.earlyFinish, earliestSuccNeed);
    }
    computed.set(id, { ...self, freeFloatMin });
  }

  // ---- Summary rollup of late dates / float, now that children are done. ----
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (!isSummary(id)) continue;
    const kids = childrenOf.get(id).map((k) => computed.get(k.id)).filter(Boolean);
    if (kids.length === 0) continue;
    const lateStart = Math.min(...kids.map((k) => k.lateStart));
    const lateFinish = Math.max(...kids.map((k) => k.lateFinish));
    const totalFloatMin = Math.min(...kids.map((k) => k.totalFloatMin));
    computed.set(id, {
      ...computed.get(id), lateStart, lateFinish, totalFloatMin,
      freeFloatMin: totalFloatMin,
      isCritical: kids.some((k) => k.isCritical),
    });
  }

  const tasksOut = {};
  for (const id of order) tasksOut[id] = computed.get(id);
  return { tasks: tasksOut, warnings };
}
