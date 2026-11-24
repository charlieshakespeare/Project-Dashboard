import { supabase } from "../supabaseClient.js";
import { parseMspdi } from "./mspdi.js";
import { computeSchedule } from "./engine.js";
import { compareWithMsProject } from "./compare.js";
import { mapParsedToImportPayload, mapRowsToEngineInput, mapComputedToTaskPatch } from "./mapping.js";
import { matchTasks } from "./matching.js";

/** The RPCs raise these two as the literal exception message — see 0014_scheduling_tables.sql. */
export class ScheduleLockError extends Error {}
export class ScheduleVersionConflictError extends Error {}

function unwrap(message, fallback) {
  if (message === "lock_not_held") throw new ScheduleLockError("Someone else is editing this schedule right now.");
  if (message === "version_conflict") throw new ScheduleVersionConflictError("This schedule changed elsewhere — reload before saving again.");
  if (message === "sync_not_enabled") throw new Error("Dashboard sync isn't enabled for this schedule.");
  if (message === "not_permitted") throw new Error("You don't have permission to sync this schedule.");
  throw new Error(message || fallback);
}

export async function listSchedules(projectId) {
  const { data, error } = await supabase
    .from("schedules")
    .select("id, name, kind, is_primary, archived, version, locked_by, locked_at, updated_at")
    .eq("project_id", projectId)
    .order("is_primary", { ascending: false })
    .order("name");
  if (error) unwrap(error.message, "Couldn't load schedules for this project.");
  return data;
}

export async function loadSchedule(scheduleId) {
  const [scheduleRes, calendarsRes, tasksRes, linksRes, baselinesRes] = await Promise.all([
    supabase.from("schedules").select("*").eq("id", scheduleId).single(),
    supabase.from("schedule_calendars").select("*").eq("schedule_id", scheduleId),
    supabase.from("schedule_tasks").select("*").eq("schedule_id", scheduleId).order("sort_index"),
    supabase.from("schedule_links").select("*").eq("schedule_id", scheduleId),
    supabase.from("schedule_baselines").select("*").eq("schedule_id", scheduleId).order("number"),
  ]);
  for (const res of [scheduleRes, calendarsRes, tasksRes, linksRes, baselinesRes]) {
    if (res.error) unwrap(res.error.message, "Couldn't load this schedule.");
  }
  const calendarIds = calendarsRes.data.map((c) => c.id);
  const { data: exceptions, error: exceptionsError } = calendarIds.length
    ? await supabase.from("schedule_calendar_exceptions").select("*").in("calendar_id", calendarIds)
    : { data: [], error: null };
  if (exceptionsError) unwrap(exceptionsError.message, "Couldn't load this schedule's calendar exceptions.");

  return {
    schedule: scheduleRes.data,
    calendars: calendarsRes.data,
    exceptions,
    tasks: tasksRes.data,
    links: linksRes.data,
    baselines: baselinesRes.data,
  };
}

export async function createBlankSchedule(projectId, { name, kind, startDate } = {}) {
  const payload = {
    schedule: {
      id: crypto.randomUUID(),
      name: name || "Untitled schedule",
      kind,
      start_date: `${startDate || new Date().toISOString().slice(0, 10)}T08:00:00`,
      status_date: null,
      calendar_id: null,
      options: {},
      source: "manual",
      source_filename: null,
      extra: {},
    },
    calendars: [],
    exceptions: [],
    tasks: [],
    links: [],
    baselines: [],
  };
  const { data, error } = await supabase.rpc("create_schedule_from_import", { p_project_id: projectId, p_payload: payload });
  if (error) unwrap(error.message, "Couldn't create the schedule.");
  return data; // new schedule id
}

/**
 * Parses an MSPDI XML string and computes the schedule locally — no network
 * call. Returns { payload, warnings, agreement } so a caller (the import
 * dialog) can show the agreement report and let the user Confirm/Cancel
 * *before* anything is written, rather than importing first and asking
 * questions after. `payload` is exactly what commitMspdiImport expects.
 */
export function prepareMspdiImport(xmlString, { name, kind, filename } = {}) {
  const parsed = parseMspdi(xmlString);
  if (!parsed.project) {
    throw new Error("That file doesn't look like a valid MS Project XML export.");
  }
  const payload = mapParsedToImportPayload(parsed, { name, kind, filename });

  const engineInput = mapRowsToEngineInput({
    schedule: payload.schedule,
    calendars: payload.calendars,
    exceptions: payload.exceptions,
    tasks: payload.tasks,
    links: payload.links,
  });
  const { tasks: computedById, warnings } = computeSchedule(engineInput);

  // Re-key computed-by-id back to computed-by-uid so compareWithMsProject
  // (which reads MSP's own per-uid Start/Finish/TotalSlack/Critical) can
  // line each task up against our result.
  const uidByTaskId = new Map(payload.tasks.map((t) => [t.id, t.uid]));
  const computedByUid = {};
  for (const [id, computed] of Object.entries(computedById)) {
    computedByUid[uidByTaskId.get(id)] = computed;
  }
  const agreement = compareWithMsProject(parsed.tasks, computedByUid);

  payload.tasks = mapComputedToTaskPatch(payload.tasks, computedById);
  const taskCount = parsed.tasks.filter((t) => !t.isSummary).length;

  return { payload, warnings, agreement, taskCount };
}

/** Commits a payload already prepared by prepareMspdiImport (or by createBlankSchedule's
    own shape) via create_schedule_from_import. Returns the new schedule id. */
export async function commitMspdiImport(projectId, payload) {
  const { data, error } = await supabase.rpc("create_schedule_from_import", { p_project_id: projectId, p_payload: payload });
  if (error) unwrap(error.message, "Couldn't import that file.");
  return data;
}

/** One-shot parse + compute + import, for callers that don't need the
    preview/confirm split (e.g. tests). The import dialog uses the two
    functions above directly so it can show the agreement report first. */
export async function importMspdiFile(projectId, xmlString, meta = {}) {
  const { payload, warnings, agreement } = prepareMspdiImport(xmlString, meta);
  const scheduleId = await commitMspdiImport(projectId, payload);
  return { scheduleId, warnings, agreement };
}

/** No RPC covers this (save_schedule_changes' schedule_patch doesn't touch is_primary, and
    PB-3 adds no migrations) — two plain, RLS-gated table writes instead. Not atomic, but the
    worst case (a race between two users) just leaves 0 or 2 schedules briefly marked primary,
    which is a cosmetic toolbar detail, not a data-integrity concern. */
export async function setPrimarySchedule(projectId, scheduleId) {
  const { error: clearError } = await supabase.from("schedules").update({ is_primary: false }).eq("project_id", projectId).eq("is_primary", true);
  if (clearError) unwrap(clearError.message, "Couldn't update the current primary schedule.");
  const { error } = await supabase.from("schedules").update({ is_primary: true }).eq("id", scheduleId);
  if (error) unwrap(error.message, "Couldn't set this schedule as primary.");
}

/** payload: buildSyncPayload(...)'s output. Returns { updated_project,
    milestones_inserted, milestones_updated, milestones_deleted, codes_preserved }. */
export async function applySync(projectId, scheduleId, payload) {
  const { data, error } = await supabase.rpc("apply_schedule_sync", { p_project_id: projectId, p_schedule_id: scheduleId, p_payload: payload });
  if (error) unwrap(error.message, "Couldn't sync this schedule to the dashboard.");
  return data;
}

/** Turns this schedule's owned register_items rows into ordinary manual rows and flips options.sync_enabled off. */
export async function unlinkSync(scheduleId) {
  const { error } = await supabase.rpc("unlink_schedule_sync", { p_schedule_id: scheduleId });
  if (error) unwrap(error.message, "Couldn't unlink this schedule from the dashboard.");
}

export async function acquireLock(scheduleId) {
  const { data, error } = await supabase.rpc("acquire_schedule_lock", { p_schedule_id: scheduleId });
  if (error) unwrap(error.message, "Couldn't lock this schedule.");
  return data; // { ok, locked_by, locked_at }
}

/** Call on the same interval the lock's staleness window allows (2 minutes server-side) while a schedule is open for editing. */
export async function heartbeat(scheduleId) {
  return acquireLock(scheduleId);
}

export async function releaseLock(scheduleId) {
  const { error } = await supabase.rpc("release_schedule_lock", { p_schedule_id: scheduleId });
  if (error) unwrap(error.message, "Couldn't release the lock on this schedule.");
}

/**
 * changes = { schedule_patch?, tasks_upsert?, tasks_delete?, links_upsert?,
 *             links_delete?, calendars_upsert?, exceptions_upsert?, exceptions_delete? }
 * Throws ScheduleLockError / ScheduleVersionConflictError for those two
 * specific, expected failure modes — callers should catch them by type, not
 * by inspecting a message string.
 */
export async function saveChanges(scheduleId, expectedVersion, changes) {
  const { data, error } = await supabase.rpc("save_schedule_changes", {
    p_schedule_id: scheduleId,
    p_expected_version: expectedVersion,
    p_changes: changes,
  });
  if (error) unwrap(error.message, "Couldn't save changes to this schedule.");
  return data; // new version
}

// ---- PB-6: contractor program updates ----

/**
 * Parses a contractor program update, computes it, and matches its tasks
 * against `currentState.tasks` (the schedule as currently loaded) via
 * matching.js. No network call. Returns everything ImportUpdateDialog needs
 * to show the match summary + comparison preview before committing:
 *   { payload, warnings, agreement, taskCount, matchResult, computedById, dataDate }
 *
 * `resolvedAmbiguous` ([{oldId, newUid, accepted}]) lets the caller fold in
 * the user's confirm/reject decisions on matchTasks()'s own "ambiguous" list
 * before dashboard fields are merged — call this again after the user
 * decides, rather than trying to patch the first result in place.
 *
 * payload.tasks already carries each matched new task's is_key_milestone/
 * is_phase/extra.xb_comment forward from its matched old task — see
 * matching.js and 0018's own comment on why there's no separate match-map
 * RPC parameter.
 */
export function prepareScheduleUpdate(currentState, xmlString, { filename, resolvedAmbiguous = [] } = {}) {
  const parsed = parseMspdi(xmlString);
  if (!parsed.project) {
    throw new Error("That file doesn't look like a valid MS Project XML export.");
  }

  const oldTasks = Object.values(currentState.tasks).map((t) => ({ id: t.id, uid: t.uid, name: t.name, parent_id: t.parent_id }));
  const newTasksForMatching = parsed.tasks.map((t) => ({ uid: t.uid, name: t.name, parentUid: t.parentUid }));
  const matchResult = matchTasks(oldTasks, newTasksForMatching);

  const confirmed = resolvedAmbiguous.filter((r) => r.accepted).map((r) => ({ oldId: r.oldId, newUid: r.newUid, method: "confirmed" }));
  const oldIdByNewUid = new Map([...matchResult.matched, ...confirmed].map((m) => [m.newUid, m.oldId]));

  const payload = mapParsedToImportPayload(parsed, { name: currentState.scheduleMeta.name, kind: "contractor", filename });

  // dashboard-only fields carried over from the matched old task, before duration_min
  // or anything else about the IMPORTED fields is touched — the contractor's file
  // owns everything but these three
  payload.tasks = payload.tasks.map((t) => {
    const oldTask = oldIdByNewUid.has(t.uid) ? currentState.tasks[oldIdByNewUid.get(t.uid)] : null;
    if (!oldTask) return t;
    return {
      ...t, is_key_milestone: !!oldTask.is_key_milestone, is_phase: !!oldTask.is_phase,
      extra: { ...t.extra, xb_comment: oldTask.extra?.xb_comment ?? null },
    };
  });

  const engineInput = mapRowsToEngineInput({
    schedule: payload.schedule, calendars: payload.calendars, exceptions: payload.exceptions, tasks: payload.tasks, links: payload.links,
  });
  const { tasks: computedById, warnings } = computeSchedule(engineInput);

  const uidByTaskId = new Map(payload.tasks.map((t) => [t.id, t.uid]));
  const computedByUid = {};
  for (const [id, computed] of Object.entries(computedById)) computedByUid[uidByTaskId.get(id)] = computed;
  const agreement = compareWithMsProject(parsed.tasks, computedByUid);

  payload.tasks = mapComputedToTaskPatch(payload.tasks, computedById);

  // this update's own data date — the file's status date, or null (the dialog
  // prompts the user for one when absent, per the brief)
  const dataDate = parsed.project.statusDate ?? null;
  payload.schedule.extra = { ...payload.schedule.extra, data_date: dataDate };

  const taskCount = parsed.tasks.filter((t) => !t.isSummary).length;
  return { payload, warnings, agreement, taskCount, matchResult, computedById, dataDate };
}

/** The schedule_snapshots row for "the current state right before a contractor
    update replaces it" — tasks/links/calendars/exceptions exactly as currently
    loaded (already carrying their last-computed columns, the same shape
    loadSchedule() returns them in). */
export function buildSnapshotFromState(state, { label, sourceFilename } = {}) {
  return {
    id: crypto.randomUUID(),
    label: label ?? null,
    data_date: state.scheduleMeta.extra?.data_date ?? null,
    source_filename: sourceFilename ?? null,
    data: {
      tasks: Object.values(state.tasks),
      links: Object.values(state.links),
      calendars: Object.values(state.calendars),
      exceptions: Object.values(state.exceptions),
    },
  };
}

/** Commits a payload already prepared by prepareScheduleUpdate, via replace_schedule_from_import.
    Returns the new version. Throws ScheduleLockError/ScheduleVersionConflictError like saveChanges. */
export async function commitScheduleUpdate(scheduleId, expectedVersion, payload, snapshot) {
  const { data, error } = await supabase.rpc("replace_schedule_from_import", {
    p_schedule_id: scheduleId, p_expected_version: expectedVersion, p_payload: payload, p_snapshot: snapshot,
  });
  if (error) unwrap(error.message, "Couldn't import that update.");
  return data; // new version
}

export async function listSnapshots(scheduleId) {
  const { data, error } = await supabase
    .from("schedule_snapshots")
    .select("id, label, data_date, imported_at, source_filename")
    .eq("schedule_id", scheduleId)
    .order("data_date");
  if (error) unwrap(error.message, "Couldn't load this schedule's update history.");
  return data;
}

export async function loadSnapshotData(snapshotId) {
  const { data, error } = await supabase.from("schedule_snapshots").select("data").eq("id", snapshotId).single();
  if (error) unwrap(error.message, "Couldn't load that snapshot.");
  return data.data; // { tasks, links, calendars, exceptions }
}
