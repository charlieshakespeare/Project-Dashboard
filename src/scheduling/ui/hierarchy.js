/**
 * Derives display order, depth, and parent/child lookups from a tasks map
 * purely off parent_id + sort_index — this is recomputed (cheaply; it's one
 * pass + a per-group sort) whenever tasks change, never stored in the
 * reducer state itself.
 */
const ROOT = null;

export function buildOrder(tasksById) {
  const byParent = new Map();
  for (const t of Object.values(tasksById)) {
    const key = t.parent_id ?? ROOT;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(t);
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sort_index ?? 0) - (b.sort_index ?? 0));

  const order = [];
  const depthOf = new Map();
  const parentOf = new Map();
  const visited = new Set(); // defensive: a malformed parent_id cycle can't infinite-loop this

  function walk(parentKey, depth) {
    for (const t of byParent.get(parentKey) ?? []) {
      if (visited.has(t.id)) continue;
      visited.add(t.id);
      order.push(t.id);
      depthOf.set(t.id, depth);
      parentOf.set(t.id, parentKey === ROOT ? null : parentKey);
      walk(t.id, depth + 1);
    }
  }
  walk(ROOT, 0);

  return {
    order,
    depthOf,
    parentOf,
    /** Children of parentId (or the roots, for null/undefined), in display order — also doubles as "siblings of X" via X's own parent_id. */
    childrenOf: (parentId) => (byParent.get(parentId ?? ROOT) ?? []).map((t) => t.id),
    isSummary: (id) => (byParent.get(id) ?? []).length > 0,
  };
}

/** `order` filtered down to rows with no collapsed ancestor — shared by the
    grid and Gantt panes so their windows always agree on which rows exist. */
export function visibleOrderOf(order, tasksById, collapsedIds) {
  const out = [];
  for (const id of order) {
    let p = tasksById[id]?.parent_id;
    let hidden = false;
    while (p) {
      if (collapsedIds.has(p)) { hidden = true; break; }
      p = tasksById[p]?.parent_id;
    }
    if (!hidden) out.push(id);
  }
  return out;
}

/** Every descendant of `id` (not including itself), in display order. */
export function descendantsOf(order, depthOf, id) {
  const startIdx = order.indexOf(id);
  if (startIdx === -1) return [];
  const startDepth = depthOf.get(id);
  const result = [];
  for (let i = startIdx + 1; i < order.length; i++) {
    if (depthOf.get(order[i]) <= startDepth) break;
    result.push(order[i]);
  }
  return result;
}
