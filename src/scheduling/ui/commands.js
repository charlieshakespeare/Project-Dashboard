/**
 * Command creators — each returns { type, label, ops } or null for a no-op
 * (e.g. outdenting a root task), which callers should treat as "don't
 * dispatch, don't push an undo entry." Every op carries full before/after
 * row snapshots (see scheduleReducer.js) so apply/invert never need to
 * special-case partial patches.
 */
import { descendantsOf } from "./hierarchy.js";

export function upsertOp(scope, id, before, after) {
  return { scope, kind: "upsert", id, before, after };
}
export function deleteOp(scope, id, before) {
  return { scope, kind: "delete", id, before, after: null };
}
export function shallowEqual(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

/** Renumbers `orderedIds` to sort_index 0..n-1, skipping any id already correct. */
function renumberOps(tasksById, orderedIds) {
  const ops = [];
  orderedIds.forEach((id, idx) => {
    const t = tasksById[id];
    if (!t || t.sort_index === idx) return;
    ops.push(upsertOp("tasks", id, t, { ...t, sort_index: idx }));
  });
  return ops;
}

const BLANK_TASK_FIELDS = {
  name: "", mode: "auto", duration_min: 0, duration_format: null, is_milestone: false,
  constraint_type: null, constraint_date: null, deadline: null, calendar_id: null,
  percent_complete: 0, actual_start: null, actual_finish: null, remaining_min: null,
  manual_start: null, manual_finish: null,
  early_start: null, early_finish: null, late_start: null, late_finish: null,
  total_float_min: null, free_float_min: null, is_critical: null,
  is_key_milestone: false, is_phase: false, notes: "", extra: {},
};

/** Inserts a new blank task as a sibling right after `afterId` (or at the end
    of `parentId`'s children if afterId is null). */
export function makeInsertTaskCommand(state, orderInfo, { afterId = null, parentId = null } = {}) {
  const maxUid = Object.values(state.tasks).reduce((m, t) => Math.max(m, t.uid ?? 0), 0);
  const siblingIds = orderInfo.childrenOf(parentId);
  const insertAt = afterId != null && siblingIds.includes(afterId) ? siblingIds.indexOf(afterId) + 1 : siblingIds.length;
  const newId = crypto.randomUUID();
  const newTask = { id: newId, schedule_id: state.scheduleMeta.id, uid: maxUid + 1, parent_id: parentId, sort_index: insertAt, ...BLANK_TASK_FIELDS };

  const reordered = [...siblingIds];
  reordered.splice(insertAt, 0, newId);
  const ops = [upsertOp("tasks", newId, null, newTask), ...renumberOps(state.tasks, reordered)];
  return { type: "insertTask", label: "Insert task", ops };
}

/** Deletes a task and its whole subtree, plus any links touching any of those ids. */
export function makeDeleteTaskCommand(state, orderInfo, id) {
  const task = state.tasks[id];
  if (!task) return null;
  const descendants = descendantsOf(orderInfo.order, orderInfo.depthOf, id);
  const idsToRemove = new Set([id, ...descendants]);

  const ops = [];
  for (const rid of idsToRemove) ops.push(deleteOp("tasks", rid, state.tasks[rid]));
  for (const link of Object.values(state.links)) {
    if (idsToRemove.has(link.pred_id) || idsToRemove.has(link.succ_id)) ops.push(deleteOp("links", link.id, link));
  }
  const remainingSiblings = orderInfo.childrenOf(task.parent_id).filter((sid) => sid !== id);
  ops.push(...renumberOps(state.tasks, remainingSiblings));
  return { type: "deleteTask", label: "Delete task", ops };
}

/** Swaps a task with its adjacent sibling (dir -1/1) — same idea as the rest
    of the app's moveItem/ReorderButtons, applied to sort_index. */
export function makeMoveTaskCommand(state, orderInfo, id, dir) {
  const task = state.tasks[id];
  if (!task) return null;
  const siblingIds = orderInfo.childrenOf(task.parent_id);
  const idx = siblingIds.indexOf(id);
  const targetIdx = idx + dir;
  if (idx === -1 || targetIdx < 0 || targetIdx >= siblingIds.length) return null;
  const reordered = [...siblingIds];
  [reordered[idx], reordered[targetIdx]] = [reordered[targetIdx], reordered[idx]];
  const ops = renumberOps(state.tasks, reordered);
  return ops.length ? { type: "moveTask", label: "Move task", ops } : null;
}

/** New parent = the immediately preceding sibling; the task becomes its last child.
    No-op if there's no preceding sibling (can't indent the first task of a group). */
export function makeIndentTaskCommand(state, orderInfo, id) {
  const task = state.tasks[id];
  if (!task) return null;
  const siblingIds = orderInfo.childrenOf(task.parent_id);
  const idx = siblingIds.indexOf(id);
  if (idx <= 0) return null;
  const newParentId = siblingIds[idx - 1];
  const newParentChildren = orderInfo.childrenOf(newParentId);

  const ops = [upsertOp("tasks", id, task, { ...task, parent_id: newParentId, sort_index: newParentChildren.length })];
  const remainingOldSiblings = siblingIds.filter((sid) => sid !== id);
  ops.push(...renumberOps(state.tasks, remainingOldSiblings));
  return { type: "indentTask", label: "Indent", ops };
}

/** New parent = the current parent's own parent, inserted right after the old
    parent. No-op if the task is already at the root — children follow for
    free since only this one task's parent_id changes, never its own children's. */
export function makeOutdentTaskCommand(state, orderInfo, id) {
  const task = state.tasks[id];
  if (!task || task.parent_id == null) return null;
  const oldParent = state.tasks[task.parent_id];
  const grandParentId = oldParent ? oldParent.parent_id : null;
  const grandSiblingIds = orderInfo.childrenOf(grandParentId); // old parent's level; id is not a member of this today
  const insertAt = grandSiblingIds.indexOf(task.parent_id) + 1;

  const ops = [upsertOp("tasks", id, task, { ...task, parent_id: grandParentId, sort_index: insertAt })];
  grandSiblingIds.forEach((sid, idx) => {
    const newIdx = idx >= insertAt ? idx + 1 : idx; // make room at insertAt
    const t = state.tasks[sid];
    if (t.sort_index !== newIdx) ops.push(upsertOp("tasks", sid, t, { ...t, sort_index: newIdx }));
  });
  const oldSiblingIds = orderInfo.childrenOf(task.parent_id).filter((sid) => sid !== id);
  ops.push(...renumberOps(state.tasks, oldSiblingIds));
  return { type: "outdentTask", label: "Outdent", ops };
}

/** Ctrl+F2: links selected tasks FS in the given (selection) order. */
export function makeLinkCommand(state, selectedIdsInOrder) {
  if (selectedIdsInOrder.length < 2) return null;
  const ops = [];
  for (let i = 0; i < selectedIdsInOrder.length - 1; i++) {
    const predId = selectedIdsInOrder[i];
    const succId = selectedIdsInOrder[i + 1];
    const already = Object.values(state.links).some((l) => l.pred_id === predId && l.succ_id === succId);
    if (already) continue;
    const newId = crypto.randomUUID();
    ops.push(upsertOp("links", newId, null, { id: newId, schedule_id: state.scheduleMeta.id, pred_id: predId, succ_id: succId, type: "FS", lag_min: 0, lag_format: "working" }));
  }
  return ops.length ? { type: "linkTasks", label: "Link tasks", ops } : null;
}

/** Ctrl+Shift+F2: removes any link directly between two selected tasks. */
export function makeUnlinkCommand(state, selectedIds) {
  const idSet = new Set(selectedIds);
  const ops = Object.values(state.links)
    .filter((l) => idSet.has(l.pred_id) && idSet.has(l.succ_id))
    .map((l) => deleteOp("links", l.id, l));
  return ops.length ? { type: "unlinkTasks", label: "Unlink tasks", ops } : null;
}

export function makeToggleMilestoneCommand(state, id) {
  const task = state.tasks[id];
  if (!task) return null;
  return { type: "toggleMilestone", label: "Toggle milestone", ops: [upsertOp("tasks", id, task, { ...task, is_milestone: !task.is_milestone })] };
}

/** Generic single-task field patch — name, notes, constraint, flags, the Task
    Info dialog's bulk save. Duration and predecessors go through their own
    commands below since they need parsed-syntax -> column mapping first. */
export function makeUpdateTaskFieldCommand(state, id, patch, label = "Edit task") {
  const task = state.tasks[id];
  if (!task) return null;
  const after = { ...task, ...patch };
  return shallowEqual(task, after) ? null : { type: "updateTaskField", label, ops: [upsertOp("tasks", id, task, after)] };
}

/** `parsed` is parseDuration()'s result — never auto-clears is_milestone on a
    non-zero duration (deviation: "Toggle milestone" is the explicit way off). */
export function makeSetDurationCommand(state, id, parsed) {
  const task = state.tasks[id];
  if (!task) return null;
  const after = { ...task, duration_min: parsed.minutes };
  if (parsed.isMilestone) after.is_milestone = true;
  return shallowEqual(task, after) ? null : { type: "setDuration", label: "Edit duration", ops: [upsertOp("tasks", id, task, after)] };
}

/** Replaces every incoming link on `id` with `resolvedLinks` ([{predTaskId,type,lagMin,lagFormat}],
    already resolved from display-id to task-id by the caller). */
export function makeSetPredecessorsCommand(state, id, resolvedLinks) {
  const existing = Object.values(state.links).filter((l) => l.succ_id === id);
  const ops = existing.map((l) => deleteOp("links", l.id, l));
  for (const rl of resolvedLinks) {
    const newId = crypto.randomUUID();
    ops.push(upsertOp("links", newId, null, { id: newId, schedule_id: state.scheduleMeta.id, pred_id: rl.predTaskId, succ_id: id, type: rl.type, lag_min: rl.lagMin, lag_format: rl.lagFormat }));
  }
  return ops.length ? { type: "setPredecessors", label: "Edit predecessors", ops } : null;
}

/** Dragging a bar: MS Project's own behaviour for a typed Start date — applies SNET. */
export function makeDragMoveCommand(state, id, newStartIso) {
  const task = state.tasks[id];
  if (!task) return null;
  return { type: "dragMove", label: "Move task", ops: [upsertOp("tasks", id, task, { ...task, constraint_type: "SNET", constraint_date: newStartIso })] };
}

export function makeDragResizeCommand(state, id, newDurationMin) {
  const task = state.tasks[id];
  if (!task) return null;
  const duration_min = Math.max(0, Math.round(newDurationMin));
  return duration_min === task.duration_min ? null : { type: "dragResize", label: "Resize task", ops: [upsertOp("tasks", id, task, { ...task, duration_min })] };
}

export function makeDragCreateLinkCommand(state, predId, succId, type = "FS") {
  if (predId === succId) return null;
  const already = Object.values(state.links).some((l) => l.pred_id === predId && l.succ_id === succId);
  if (already) return null;
  const newId = crypto.randomUUID();
  return { type: "dragCreateLink", label: "Link tasks", ops: [upsertOp("links", newId, null, { id: newId, schedule_id: state.scheduleMeta.id, pred_id: predId, succ_id: succId, type, lag_min: 0, lag_format: "working" })] };
}

export function makeScheduleMetaCommand(state, patch) {
  const before = state.scheduleMeta;
  const after = { ...before, ...patch };
  return shallowEqual(before, after) ? null : { type: "scheduleMeta", label: "Edit schedule", ops: [{ scope: "scheduleMeta", kind: "upsert", id: before.id, before, after }] };
}
