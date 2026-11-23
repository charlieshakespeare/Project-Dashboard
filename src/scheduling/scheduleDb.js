import { supabase } from "../supabaseClient.js";
import { parseMspdi } from "./mspdi.js";
import { computeSchedule } from "./engine.js";
import { compareWithMsProject } from "./compare.js";
import { mapParsedToImportPayload, mapRowsToEngineInput, mapComputedToTaskPatch } from "./mapping.js";

/** The RPCs raise these two as the literal exception message — see 0014_scheduling_tables.sql. */
export class ScheduleLockError extends Error {}
export class ScheduleVersionConflictError extends Error {}

function unwrap(message, fallback) {
  if (message === "lock_not_held") throw new ScheduleLockError("Someone else is editing this schedule right now.");
  if (message === "version_conflict") throw new ScheduleVersionConflictError("This schedule changed elsewhere — reload before saving again.");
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

export async function createBlankSchedule(projectId, { name, kind }) {
  const payload = {
    schedule: {
      id: crypto.randomUUID(),
      name: name || "Untitled schedule",
      kind,
      start_date: new Date().toISOString().slice(0, 10) + "T08:00:00",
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
 * Parses an MSPDI XML string, computes the schedule locally, imports it via
 * create_schedule_from_import with the computed columns already filled in,
 * and returns { scheduleId, warnings, agreement } — agreement is the same
 * MS-Project-vs-ours mismatch table the golden tests produce, so an import's
 * accuracy is visible immediately rather than only discoverable by re-running
 * `npm run test` against a committed fixture later.
 */
export async function importMspdiFile(projectId, xmlString, { name, kind, filename } = {}) {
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

  const { data, error } = await supabase.rpc("create_schedule_from_import", { p_project_id: projectId, p_payload: payload });
  if (error) unwrap(error.message, "Couldn't import that file.");

  return { scheduleId: data, warnings, agreement };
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
