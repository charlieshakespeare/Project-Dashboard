-- ============================================================
--  Fixes a bug in 0014_scheduling_tables.sql: can_edit_schedule_calendar(p_calendar)
--  looks itself up by id ("select ... from schedule_calendars c where c.id =
--  p_calendar") so it can branch on schedule_id/program_id/global. That's fine
--  for UPDATE/DELETE/SELECT on a row that already exists, but when it's called
--  from schedule_calendars_write's WITH CHECK during an INSERT into
--  schedule_calendars ITSELF, the row being inserted isn't visible yet to that
--  nested lookup (a separate query within the same command) — the lookup finds
--  zero rows, the CASE expression evaluates to NULL, and Postgres rejects the
--  insert as an RLS violation. This is why creating a schedule's first calendar
--  (or a calendar template) failed with a bare "Save failed"/"new row violates
--  row-level security policy for table schedule_calendars".
--
--  Fix: an INSERT-specific policy that checks the NEW row's own schedule_id/
--  program_id columns directly instead of re-querying the table for the row
--  being created. Permissive policies are OR'd per command, so this is purely
--  additive — the existing schedule_calendars_write policy is untouched and
--  still governs SELECT/UPDATE/DELETE exactly as before.
--
--  Idempotent, single transaction. Run once in the Supabase SQL editor, after
--  0015_fix_schedule_rpc_ambiguous_r.sql.
-- ============================================================

begin;

drop policy if exists schedule_calendars_insert on schedule_calendars;
create policy schedule_calendars_insert on schedule_calendars for insert
with check (
  case
    when schedule_id is not null then can_edit_schedule(schedule_id)
    when program_id  is not null then is_program_lead(program_id)
    else is_app_admin()
  end
);

commit;

notify pgrst, 'reload schema';
