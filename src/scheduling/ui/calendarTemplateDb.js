/**
 * Direct Supabase CRUD for calendar TEMPLATES (program_id set, or both program_id
 * and schedule_id null for a global template) — these aren't owned by any single
 * schedule, so they never go through save_schedule_changes' version/lock pipeline
 * the way a schedule-owned calendar does (scheduleDb.js). RLS (can_edit_schedule_calendar
 * in 0014_scheduling_tables.sql) is the real gate: is_app_admin() for global,
 * is_program_lead() for program-level — this module just reads/writes the tables
 * directly, same pattern scheduleDb.setPrimarySchedule already uses for a write
 * with no RPC.
 */
import { supabase } from "../../supabaseClient.js";

class TemplatePermissionError extends Error {}

/** Postgres throws outright when an INSERT's WITH CHECK fails, but an UPDATE/DELETE
    blocked by a USING clause just matches zero rows with no error — select()-ing the
    id back and checking for an empty result is what turns that silent no-op into a
    thrown error, same idea as db.js's assertWritten. */
async function assertWritten(promise, what) {
  const { data, error } = await promise;
  if (error) throw new TemplatePermissionError(`Couldn't save ${what} — ${error.message}`);
  if (Array.isArray(data) && data.length === 0) throw new TemplatePermissionError(`That change to ${what} was blocked — you don't have permission to edit this.`);
  return data;
}

/** Global templates (program_id null, schedule_id null) ∪ this program's own templates. */
export async function listTemplates(programId) {
  const { data, error } = await supabase
    .from("schedule_calendars")
    .select("id, program_id, name, week, extra")
    .is("schedule_id", null)
    .or(`program_id.is.null,program_id.eq.${programId}`)
    .order("program_id", { ascending: true, nullsFirst: true })
    .order("name");
  if (error) throw new TemplatePermissionError(error.message);
  return data;
}

export async function listTemplateExceptions(calendarId) {
  const { data, error } = await supabase
    .from("schedule_calendar_exceptions")
    .select("*")
    .eq("calendar_id", calendarId)
    .order("start_date");
  if (error) throw new TemplatePermissionError(error.message);
  return data;
}

/** programId null makes a GLOBAL template (admin-only per RLS); set it for a program-level one (lead-or-admin). */
export async function createTemplate({ programId = null, name, week }) {
  const { data, error } = await supabase
    .from("schedule_calendars")
    .insert({ program_id: programId, schedule_id: null, name, week, extra: {} })
    .select("id")
    .single();
  if (error) throw new TemplatePermissionError(`Couldn't create that template — ${error.message}`);
  return data.id;
}

export async function renameTemplate(id, name) {
  await assertWritten(supabase.from("schedule_calendars").update({ name }).eq("id", id).select("id"), "that template's name");
}

export async function updateTemplateWeek(id, week) {
  await assertWritten(supabase.from("schedule_calendars").update({ week }).eq("id", id).select("id"), "that template's weekly pattern");
}

/** Cascades to the template's own exceptions (schedule_calendar_exceptions.calendar_id has ON DELETE CASCADE). */
export async function deleteTemplate(id) {
  await assertWritten(supabase.from("schedule_calendars").delete().eq("id", id).select("id"), "that template");
}

/** row: { id? , start_date, end_date, name, working, intervals } — omit id to create. */
export async function upsertTemplateException(calendarId, row) {
  const id = row.id ?? crypto.randomUUID();
  const { error } = await supabase
    .from("schedule_calendar_exceptions")
    .upsert({ ...row, id, calendar_id: calendarId });
  if (error) throw new TemplatePermissionError(`Couldn't save that exception — ${error.message}`);
  return id;
}

export async function deleteTemplateException(id) {
  await assertWritten(supabase.from("schedule_calendar_exceptions").delete().eq("id", id).select("id"), "that exception");
}
