-- ============================================================
--  PB-6: contractor program tracking. Adds replace_schedule_from_import —
--  imports a new program update INTO AN EXISTING schedule (contractor
--  schedules only, enforced client-side; this RPC itself doesn't need to
--  know about `kind`, same way save_schedule_changes doesn't special-case
--  anything about a schedule's kind).
--
--  Mirrors create_schedule_from_import's (0014) payload shape and two-pass
--  task insert (parent_id wired after every row exists, so the self-FK never
--  forward-references a not-yet-inserted row) — this is that same insert
--  logic, just preceded by (1) archiving the current state into
--  schedule_snapshots and (2) deleting what's being replaced, instead of
--  inserting a brand-new schedules row. Same lock/version gate as
--  save_schedule_changes.
--
--  Dashboard-only fields (is_key_milestone, is_phase, extra.xb_comment) are
--  NOT specially merged by this RPC — the client's matching step (matching.js)
--  already carries them over from each matched old task onto its new
--  counterpart before building p_payload, so this function's plain insert
--  already writes the right values. No separate match-map parameter.
--
--  schedule_baselines is deliberately untouched — a baseline has to outlive
--  many subsequent contractor updates to stay comparable (PB-6 plan).
--
--  Relies on 0016's schedule_calendars INSERT policy fix (the self-reference
--  bug that blocked creating a schedule's first calendar) — this RPC's own
--  calendars insert is the same kind of INSERT and would fail without it.
--
--  Idempotent (create or replace), single transaction, explicit grant. Run
--  once in the Supabase SQL editor, after 0017_baselines_in_save_schedule_changes.sql.
-- ============================================================

begin;

create or replace function replace_schedule_from_import(p_schedule_id uuid, p_expected_version int, p_payload jsonb, p_snapshot jsonb)
returns int
language plpgsql security invoker set search_path = '' as $$
declare
  v_version int;
  v_locked_by uuid;
  v_new_version int;
begin
  select version, locked_by into v_version, v_locked_by
  from public.schedules where id = p_schedule_id
  for update;

  if not found then
    raise exception 'not_found_or_no_access';
  end if;
  if v_locked_by is null or v_locked_by <> auth.uid() then
    raise exception 'lock_not_held';
  end if;
  if v_version <> p_expected_version then
    raise exception 'version_conflict';
  end if;

  -- (1) archive the current state before touching anything
  insert into public.schedule_snapshots (id, schedule_id, label, data_date, imported_at, source_filename, data)
  values (
    coalesce((p_snapshot->>'id')::uuid, gen_random_uuid()), p_schedule_id,
    p_snapshot->>'label', (p_snapshot->>'data_date')::timestamp, now(),
    p_snapshot->>'source_filename', coalesce(p_snapshot->'data', '{}'::jsonb)
  );

  -- (2) replace schedule-owned calendars (program_id is always null for these,
  -- per schedule_calendars_scope_chk — cascades their exceptions) and tasks
  -- (cascades schedule_links), then insert the new payload
  delete from public.schedule_calendars where schedule_id = p_schedule_id;
  delete from public.schedule_tasks where schedule_id = p_schedule_id;

  insert into public.schedule_calendars (id, schedule_id, program_id, name, week, extra)
  select (r->>'id')::uuid, p_schedule_id, null, r->>'name',
         coalesce(r->'week', '{}'::jsonb), coalesce(r->'extra', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_payload->'calendars', '[]'::jsonb)) as r;

  insert into public.schedule_calendar_exceptions (id, calendar_id, start_date, end_date, name, working, intervals)
  select (r->>'id')::uuid, (r->>'calendar_id')::uuid, (r->>'start_date')::date, (r->>'end_date')::date,
         r->>'name', coalesce((r->>'working')::boolean, false), r->'intervals'
  from jsonb_array_elements(coalesce(p_payload->'exceptions', '[]'::jsonb)) as r;

  -- pass 1: every task with parent_id left null
  insert into public.schedule_tasks
    (id, schedule_id, uid, parent_id, sort_index, name, mode, duration_min, duration_format,
     is_milestone, constraint_type, constraint_date, deadline, calendar_id, percent_complete,
     actual_start, actual_finish, remaining_min, manual_start, manual_finish,
     early_start, early_finish, late_start, late_finish,
     total_float_min, free_float_min, is_critical, is_key_milestone, is_phase, notes, extra)
  select
    (r->>'id')::uuid, p_schedule_id, (r->>'uid')::int, null, coalesce((r->>'sort_index')::int, 0),
    r->>'name', coalesce(r->>'mode', 'auto'),
    (r->>'duration_min')::int, r->>'duration_format', coalesce((r->>'is_milestone')::boolean, false),
    r->>'constraint_type', (r->>'constraint_date')::timestamp, (r->>'deadline')::timestamp,
    (r->>'calendar_id')::uuid, (r->>'percent_complete')::numeric,
    (r->>'actual_start')::timestamp, (r->>'actual_finish')::timestamp, (r->>'remaining_min')::int,
    (r->>'manual_start')::timestamp, (r->>'manual_finish')::timestamp,
    (r->>'early_start')::timestamp, (r->>'early_finish')::timestamp,
    (r->>'late_start')::timestamp, (r->>'late_finish')::timestamp,
    (r->>'total_float_min')::int, (r->>'free_float_min')::int, (r->>'is_critical')::boolean,
    coalesce((r->>'is_key_milestone')::boolean, false), coalesce((r->>'is_phase')::boolean, false),
    r->>'notes', coalesce(r->'extra', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_payload->'tasks', '[]'::jsonb)) as r;

  -- pass 2: wire up parent_id now every task row exists
  update public.schedule_tasks t
     set parent_id = (r->>'parent_id')::uuid
    from jsonb_array_elements(coalesce(p_payload->'tasks', '[]'::jsonb)) as r
   where t.id = (r->>'id')::uuid and r->>'parent_id' is not null;

  insert into public.schedule_links (id, schedule_id, pred_id, succ_id, type, lag_min, lag_format)
  select (r->>'id')::uuid, p_schedule_id, (r->>'pred_id')::uuid, (r->>'succ_id')::uuid,
         r->>'type', coalesce((r->>'lag_min')::int, 0), r->>'lag_format'
  from jsonb_array_elements(coalesce(p_payload->'links', '[]'::jsonb)) as r;

  -- (3) schedule meta — start_date/status_date/calendar_id/options/extra only;
  -- name/kind/project_id/is_primary are never touched by an update import
  update public.schedules set
    start_date  = coalesce((p_payload->'schedule'->>'start_date')::timestamp, start_date),
    status_date = (p_payload->'schedule'->>'status_date')::timestamp,
    calendar_id = (p_payload->'schedule'->>'calendar_id')::uuid,
    options     = coalesce(p_payload->'schedule'->'options', options),
    extra       = coalesce(p_payload->'schedule'->'extra', extra)
  where id = p_schedule_id;

  update public.schedules set version = version + 1
  where id = p_schedule_id
  returning version into v_new_version;

  return v_new_version;
end;
$$;

grant execute on function replace_schedule_from_import(uuid, int, jsonb, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
