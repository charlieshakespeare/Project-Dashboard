import { mapComputedToTaskPatch } from "../mapping.js";

/**
 * useReducer store for one open schedule. Everything is keyed by id (not
 * arrays) so a command touches O(1) entries; display order is derived on
 * demand (hierarchy.js), never stored here.
 *
 * A "command" is { type, label, ops: [op, ...] }, each op one of:
 *   { scope: "tasks"|"links"|"calendars"|"exceptions"|"baselines", kind: "upsert"|"delete", id, before, after }
 *   { scope: "scheduleMeta", kind: "upsert", id, before, after }
 * before/after are always FULL row snapshots (never partial patches) so
 * invertOp's before/after swap and applyOp's whole-row replace are both
 * correct without special-casing partial merges.
 */

function toMap(rows) {
  const map = {};
  for (const r of rows ?? []) map[r.id] = r;
  return map;
}

function emptyDirty() {
  return {
    tasks: new Set(), tasksDeleted: new Set(),
    links: new Set(), linksDeleted: new Set(),
    calendars: new Set(), exceptions: new Set(), exceptionsDeleted: new Set(),
    baselines: new Set(), baselinesDeleted: new Set(),
    scheduleMeta: false,
  };
}

export function loadState({ schedule, calendars, exceptions, tasks, links, baselines }) {
  return {
    scheduleMeta: schedule,
    calendars: toMap(calendars),
    exceptions: toMap(exceptions),
    tasks: toMap(tasks),
    links: toMap(links),
    baselines: toMap(baselines), // PB-5: keyed by row id, same as every other editable slice
    dirty: emptyDirty(),
    undoStack: [],
    redoStack: [],
  };
}

export function invertOp(op) {
  if (op.kind === "delete") return { ...op, kind: "upsert", before: null, after: op.before };
  if (op.before == null) return { ...op, kind: "delete", before: op.after, after: null }; // was a create
  return { ...op, before: op.after, after: op.before }; // was an update — swap
}

export function invertCommand(command) {
  return { ...command, ops: [...command.ops].reverse().map(invertOp) };
}

function applyOp(state, op) {
  if (op.scope === "scheduleMeta") {
    return { ...state, scheduleMeta: op.after, dirty: { ...state.dirty, scheduleMeta: true } };
  }
  const key = op.scope;
  const nextSlice = { ...state[key] };
  const deletedKey = `${key}Deleted`;
  const added = new Set(state.dirty[key]);
  const deleted = new Set(state.dirty[deletedKey]);
  if (op.kind === "delete") {
    delete nextSlice[op.id];
    added.delete(op.id);
    deleted.add(op.id);
  } else {
    nextSlice[op.id] = op.after;
    added.add(op.id);
    deleted.delete(op.id);
  }
  return { ...state, [key]: nextSlice, dirty: { ...state.dirty, [key]: added, [deletedKey]: deleted } };
}

export function applyCommand(state, command) {
  let next = state;
  for (const op of command.ops) next = applyOp(next, op);
  return next;
}

const UNDO_STACK_LIMIT = 200;

function mergeComputed(state, computedById) {
  const patchedRows = mapComputedToTaskPatch(Object.values(state.tasks), computedById);
  let tasks = state.tasks;
  let dirtyTasks = state.dirty.tasks;
  let changed = false;
  for (const row of patchedRows) {
    const prev = state.tasks[row.id];
    if (!prev || !computedFieldsDiffer(prev, row)) continue;
    if (!changed) {
      tasks = { ...state.tasks };
      dirtyTasks = new Set(state.dirty.tasks);
      changed = true;
    }
    tasks[row.id] = {
      ...prev,
      early_start: row.early_start, early_finish: row.early_finish,
      late_start: row.late_start, late_finish: row.late_finish,
      total_float_min: row.total_float_min, free_float_min: row.free_float_min,
      is_critical: row.is_critical, percent_complete: row.percent_complete,
    };
    dirtyTasks.add(row.id);
  }
  if (!changed) return state;
  return { ...state, tasks, dirty: { ...state.dirty, tasks: dirtyTasks } };
}

function computedFieldsDiffer(a, b) {
  return (
    a.early_start !== b.early_start || a.early_finish !== b.early_finish ||
    a.late_start !== b.late_start || a.late_finish !== b.late_finish ||
    a.total_float_min !== b.total_float_min || a.free_float_min !== b.free_float_min ||
    a.is_critical !== b.is_critical
  );
}

function markSaved(state, payload) {
  const dirty = { ...state.dirty };
  for (const key of ["tasks", "links", "calendars", "exceptions", "baselines"]) {
    if (payload[key]?.length) {
      const set = new Set(dirty[key]);
      for (const id of payload[key]) set.delete(id);
      dirty[key] = set;
    }
    const deletedKey = `${key}Deleted`;
    if (payload[deletedKey]?.length) {
      const set = new Set(dirty[deletedKey]);
      for (const id of payload[deletedKey]) set.delete(id);
      dirty[deletedKey] = set;
    }
  }
  if (payload.scheduleMeta) dirty.scheduleMeta = false;
  return {
    ...state,
    dirty,
    scheduleMeta: payload.newVersion != null ? { ...state.scheduleMeta, version: payload.newVersion } : state.scheduleMeta,
  };
}

export function scheduleReducer(state, action) {
  switch (action.type) {
    case "LOAD":
      return loadState(action.payload);
    case "APPLY_COMMAND": {
      // Stack entries carry dirty-set snapshots from just before/after the
      // original apply, so UNDO/REDO restore the exact prior dirty state
      // instead of re-marking everything dirty via the generic upsert path
      // (which would otherwise make undoing back to a saved state look dirty
      // again, and could trigger a needless autosave).
      const dirtyBefore = state.dirty;
      const next = applyCommand(state, action.command);
      const entry = { command: action.command, dirtyBefore, dirtyAfter: next.dirty };
      const undoStack = [...state.undoStack, entry].slice(-UNDO_STACK_LIMIT);
      return { ...next, undoStack, redoStack: [] };
    }
    case "UNDO": {
      if (!state.undoStack.length) return state;
      const entry = state.undoStack[state.undoStack.length - 1];
      const reverted = applyCommand(state, invertCommand(entry.command));
      const next = { ...reverted, dirty: entry.dirtyBefore };
      return { ...next, undoStack: state.undoStack.slice(0, -1), redoStack: [...state.redoStack, entry] };
    }
    case "REDO": {
      if (!state.redoStack.length) return state;
      const entry = state.redoStack[state.redoStack.length - 1];
      const reapplied = applyCommand(state, entry.command);
      const next = { ...reapplied, dirty: entry.dirtyAfter };
      return { ...next, undoStack: [...state.undoStack, entry], redoStack: state.redoStack.slice(0, -1) };
    }
    case "MERGE_COMPUTED":
      return mergeComputed(state, action.computedById);
    case "MARK_SAVED":
      return markSaved(state, action.payload);
    default:
      return state;
  }
}

export function undoLabel(state) {
  return state.undoStack.at(-1)?.command.label ?? null;
}
export function redoLabel(state) {
  return state.redoStack.at(-1)?.command.label ?? null;
}

export function isDirty(state) {
  return (
    state.dirty.tasks.size > 0 || state.dirty.tasksDeleted.size > 0 ||
    state.dirty.links.size > 0 || state.dirty.linksDeleted.size > 0 ||
    state.dirty.calendars.size > 0 || state.dirty.exceptions.size > 0 || state.dirty.exceptionsDeleted.size > 0 ||
    state.dirty.baselines.size > 0 || state.dirty.baselinesDeleted.size > 0 ||
    state.dirty.scheduleMeta
  );
}

/** Snapshot of exactly which ids are dirty right now — pass to MARK_SAVED after
    a successful save so it clears only what that save actually included, not
    whatever became dirty while the request was in flight. */
export function snapshotDirty(state) {
  return {
    tasks: [...state.dirty.tasks], tasksDeleted: [...state.dirty.tasksDeleted],
    links: [...state.dirty.links], linksDeleted: [...state.dirty.linksDeleted],
    calendars: [...state.dirty.calendars],
    exceptions: [...state.dirty.exceptions], exceptionsDeleted: [...state.dirty.exceptionsDeleted],
    baselines: [...state.dirty.baselines], baselinesDeleted: [...state.dirty.baselinesDeleted],
    scheduleMeta: state.dirty.scheduleMeta,
  };
}

/** Builds save_schedule_changes' `p_changes` payload from a dirty snapshot — tasks/links/calendars/exceptions
    are already DB-row shaped (MERGE_COMPUTED folds computed columns in before anything is marked dirty), so
    no further mapping is needed here. */
export function buildSavePayload(state, dirtySnapshot) {
  const d = dirtySnapshot;
  const changes = {};
  if (d.tasks.length) changes.tasks_upsert = d.tasks.map((id) => state.tasks[id]).filter(Boolean);
  if (d.tasksDeleted.length) changes.tasks_delete = d.tasksDeleted;
  if (d.links.length) changes.links_upsert = d.links.map((id) => state.links[id]).filter(Boolean);
  if (d.linksDeleted.length) changes.links_delete = d.linksDeleted;
  if (d.calendars.length) changes.calendars_upsert = d.calendars.map((id) => state.calendars[id]).filter(Boolean);
  if (d.exceptions.length) changes.exceptions_upsert = d.exceptions.map((id) => state.exceptions[id]).filter(Boolean);
  if (d.exceptionsDeleted.length) changes.exceptions_delete = d.exceptionsDeleted;
  if (d.baselines.length) changes.baselines_upsert = d.baselines.map((id) => state.baselines[id]).filter(Boolean);
  if (d.baselinesDeleted.length) changes.baselines_delete = d.baselinesDeleted;
  if (d.scheduleMeta) {
    const { id, project_id, version, locked_by, locked_at, created_by, created_at, updated_at, ...rest } = state.scheduleMeta;
    changes.schedule_patch = rest;
  }
  return changes;
}
