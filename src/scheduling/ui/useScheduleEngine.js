import { useEffect, useMemo, useRef, useState } from "react";
import { computeSchedule } from "../engine.js";
import { mapRowsToEngineInput } from "../mapping.js";
import { actualAfterStatusDateWarnings } from "./progress.js";

const SLOW_RECOMPUTE_MS = 150; // PB-3 brief's own threshold — see performance.test.js for the measured baseline (5,000 tasks / 9,481 links in ~42ms)

/** Recomputes the engine on every change to the reducer's tasks/links/calendars/
    schedule meta, times it, and warns (cheap, console-only) past the brief's own
    150ms threshold rather than building a Web Worker speculatively. */
export function useScheduleEngine(state) {
  const [result, setResult] = useState({ computed: {}, warnings: [] });
  const lastTimingRef = useRef(0);

  const engineInput = useMemo(
    () => mapRowsToEngineInput({
      schedule: state.scheduleMeta,
      calendars: Object.values(state.calendars),
      exceptions: Object.values(state.exceptions),
      tasks: Object.values(state.tasks),
      links: Object.values(state.links),
    }),
    [state.scheduleMeta, state.calendars, state.exceptions, state.tasks, state.links]
  );

  useEffect(() => {
    const start = performance.now();
    const { tasks: computed, warnings } = computeSchedule(engineInput);
    const ms = performance.now() - start;
    lastTimingRef.current = ms;
    if (ms > SLOW_RECOMPUTE_MS) {
      console.warn(`[ScheduleBuilder] computeSchedule took ${ms.toFixed(1)}ms for ${engineInput.tasks.length} tasks — consider a Web Worker (PB-3 plan, not built yet).`);
    }
    // PB-5: "actual date after status date" is a soft warning the brief asks for, but
    // adding a new warning type to engine.js wouldn't be a bug fix — computed here
    // instead, over the same rows, and merged into the engine's own warnings.
    const extraWarnings = actualAfterStatusDateWarnings(state.tasks, state.scheduleMeta.status_date);
    setResult({ computed, warnings: [...warnings, ...extraWarnings] });
  }, [engineInput, state.tasks, state.scheduleMeta.status_date]);

  return { ...result, lastRecomputeMs: lastTimingRef.current };
}
