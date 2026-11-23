import { useCallback, useMemo, useRef } from "react";
import { useRegisterPageSearchProvider } from "../../searchProvider.js";

/**
 * Implements { search(term)->matches, goTo(i), clear() } over ALL tasks (not
 * just the ones currently mounted by the virtualizer) — see searchProvider.js
 * for why AppShell's default DOM-walking find-in-page can't see a virtualized
 * row. `onGoTo(taskId)` is given the matched task's id and is responsible for
 * expanding its collapsed ancestors and scrolling the virtualizer to it;
 * this hook only owns which task ids match.
 */
export function useScheduleSearchProvider({ order, tasksById, onGoTo, onClear, active }) {
  const matchesRef = useRef([]);

  const search = useCallback((term) => {
    const needle = term.toLowerCase();
    const matches = order.filter((id) => {
      const t = tasksById[id];
      if (!t) return false;
      return (t.name ?? "").toLowerCase().includes(needle) || (t.notes ?? "").toLowerCase().includes(needle);
    });
    matchesRef.current = matches;
    return matches;
  }, [order, tasksById]);

  const goTo = useCallback((i) => {
    const id = matchesRef.current[i];
    if (id != null) onGoTo(id);
  }, [onGoTo]);

  const clear = useCallback(() => {
    matchesRef.current = [];
    onClear?.();
  }, [onClear]);

  const provider = useMemo(() => (active ? { search, goTo, clear } : null), [active, search, goTo, clear]);
  useRegisterPageSearchProvider(provider);
}
