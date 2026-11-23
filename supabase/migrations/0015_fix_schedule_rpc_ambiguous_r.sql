-- ============================================================
--  Fixes a bug in 0014_scheduling_tables.sql: both create_schedule_from_import
--  and save_schedule_changes declared an unused plpgsql variable `r jsonb`
--  that collides with the `r` alias used throughout each function's own
--  `... from jsonb_array_elements(...) as r` queries. PL/pgSQL's default
--  variable_conflict behaviour is to ERROR on that collision rather than let
--  the query alias shadow it, surfacing as "column reference 'r' is
--  ambiguous" the moment either RPC is actually called (e.g. creating a new
--  schedule). save_schedule_changes also had an unused, never-assigned
--  `v_row jsonb` left over from an earlier draft — removed too, no bug of
--  its own, just dead code.
--
--  Nothing here changes behaviour — both functions are byte-for-byte the
--  same as 0014's except for the two dropped declarations. Idempotent
--  (create or replace), single transaction. Run once in the Supabase SQL
--  editor, after 0014_scheduling_tables.sql.
-- ============================================================

begin;

create or replace function create_schedule_from_import(p_project_id uuid, p_payload jsonb)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_schedule_id uuid := (p_payload->'schedule'->>'id')::uuid;
  v_is_primary  boolean;
begin
  v_is_primary := not exists (select 1 from public.schedules where project_id = p_project_id and is_primary);

  insert into public.schedules
    (id, project_id, name, kind, is_primary, start_date, status_date, options, source, source_filename, extra)
  values (
    v_schedule_id, p_project_id,
    p_payload->'schedule'->>'name',
    p_payload->'schedule'->>'kind',
    v_is_primary,
    (p_payload->'schedule'->>'start_date')::timestamp,
    (p_payload->'schedule'->>'status_date')::timestamp,
    coalesce(p_payload->'schedule'->'options', '{}'::jsonb),
    p_payload->'schedule'->>'source',
    p_payload->'schedule'->>'source_filename',
    coalesce(p_payload->'schedule'->'extra', '{}'::jsonb)
  );

  insert into public.schedule_calendars (id, schedule_id, program_id, name, week, extra)
  select (r->>'id')::uuid, v_schedule_id, null, r->>'name',
         coalesce(r->'week', '{}'::jsonb), coalesce(r->'extra', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_payload->'calendars', '[]'::jsonb)) as r;

  if p_payload->'schedule'->>'calendar_id' is not null then
    update public.schedules set calendar_id = (p_payload->'schedule'->>'calendar_id')::uuid
    where id = v_schedule_id;
  end if;

  insert into public.schedule_calendar_exceptions (id, calendar_id, start_date, end_date, name, working, intervals)
  select (r->>'id')::uuid, (r->>'calendar_id')::uuid, (r->>'start_date')::date, (r->>'end_date')::date,
         r->>'name', coalesce((r->>'working')::boolean, false), r->'intervals'
  from jsonb_array_elements(coalesce(p_payload->'exceptions', '[]'::jsonb)) as r;

  -- pass 1: insert every task with parent_id left null, so the self-FK never
  -- forward-references a row that doesn't exist yet, regardless of the
  -- payload array's order
  insert into public.schedule_tasks
    (id, schedule_id, uid, parent_id, sort_index, name, mode, duration_min, duration_format,
     is_milestone, constraint_type, constraint_date, deadline, calendar_id, percent_complete,
     actual_start, actual_finish, remaining_min, manual_start, manual_finish,
     early_start, early_finish, late_start, late_finish,
     total_float_min, free_float_min, is_critical, is_key_milestone, is_phase, notes, extra)
  select
    (r->>'id')::uuid, v_schedule_id, (r->>'uid')::int, null, coalesce((r->>'sort_index')::int, 0),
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

  -- pass 2: now every task row exists, wire up parent_id
  update public.schedule_tasks t
     set parent_id = (r->>'parent_id')::uuid
    from jsonb_array_elements(coalesce(p_payload->'tasks', '[]'::jsonb)) as r
   where t.id = (r->>'id')::uuid and r->>'parent_id' is not null;

  insert into public.schedule_links (id, schedule_id, pred_id, succ_id, type, lag_min, lag_format)
  select (r->>'id')::uuid, v_schedule_id, (r->>'pred_id')::uuid, (r->>'succ_id')::uuid,
         r->>'type', coalesce((r->>'lag_min')::int, 0), r->>'lag_format'
  from jsonb_array_elements(coalesce(p_payload->'links', '[]'::jsonb)) as r;

  insert into public.schedule_baselines (id, schedule_id, number, name, captured_at, captured_by, data)
  select (r->>'id')::uuid, v_schedule_id, (r->>'number')::int, r->>'name',
         coalesce((r->>'captured_at')::timestamptz, now()), auth.uid(), coalesce(r->'data', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_payload->'baselines', '[]'::jsonb)) as r;

  return v_schedule_id;
end;
$$;

create or replace function save_schedule_changes(p_schedule_id uuid, p_expected_version int, p_changes jsonb)
returns int
language plpgsql security invoker set search_path = '' as $$
declare
  v_version int;
  v_locked_by uuid;
  v_new_version int;
begin
  select s.version, s.locked_by into v_version, v_locked_by
  from public.schedules s where s.id = p_schedule_id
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

  -- deletes first, so a delete+recreate of the same id in one save can't
  -- collide with the upsert below
  delete from public.schedule_tasks
   where schedule_id = p_schedule_id
     and id in (select (jsonb_array_elements_text(coalesce(p_changes->'tasks_delete', '[]'::jsonb)))::uuid);

  delete from public.schedule_links
   where schedule_id = p_schedule_id
     and id in (select (jsonb_array_elements_text(coalesce(p_changes->'links_delete', '[]'::jsonb)))::uuid);

  delete from public.schedule_calendar_exceptions
   where calendar_id in (select id from public.schedule_calendars where schedule_id = p_schedule_id)
     and id in (select (jsonb_array_elements_text(coalesce(p_changes->'exceptions_delete', '[]'::jsonb)))::uuid);

  insert into public.schedule_calendars (id, schedule_id, program_id, name, week, extra)
  select (r->>'id')::uuid, p_schedule_id, null, r->>'name',
         coalesce(r->'week', '{}'::jsonb), coalesce(r->'extra', '{}'::jsonb)
  from jsonb_array_elements(coalesce(p_changes->'calendars_upsert', '[]'::jsonb)) as r
  on conflict (id) do update set
    name = excluded.name, week = excluded.week, extra = excluded.extra;

  insert into public.schedule_calendar_exceptions (id, calendar_id, start_date, end_date, name, working, intervals)
  select (r->>'id')::uuid, (r->>'calendar_id')::uuid, (r->>'start_date')::date, (r->>'end_date')::date,
         r->>'name', coalesce((r->>'working')::boolean, false), r->'intervals'
  from jsonb_array_elements(coalesce(p_changes->'exceptions_upsert', '[]'::jsonb)) as r
  on conflict (id) do update set
    calendar_id = excluded.calendar_id, start_date = excluded.start_date, end_date = excluded.end_date,
    name = excluded.name, working = excluded.working, intervals = excluded.intervals;

  insert into public.schedule_tasks
    (id, schedule_id, uid, parent_id, sort_index, name, mode, duration_min, duration_format,
     is_milestone, constraint_type, constraint_date, deadline, calendar_id, percent_complete,
     actual_start, actual_finish, remaining_min, manual_start, manual_finish,
     early_start, early_finish, late_start, late_finish,
     total_float_min, free_float_min, is_critical, is_key_milestone, is_phase, notes, extra)
  select
    (r->>'id')::uuid, p_schedule_id, (r->>'uid')::int, (r->>'parent_id')::uuid, coalesce((r->>'sort_index')::int, 0),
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
  from jsonb_array_elements(coalesce(p_changes->'tasks_upsert', '[]'::jsonb)) as r
  on conflict (id) do update set
    uid = excluded.uid, parent_id = excluded.parent_id, sort_index = excluded.sort_index,
    name = excluded.name, mode = excluded.mode, duration_min = excluded.duration_min,
    duration_format = excluded.duration_format, is_milestone = excluded.is_milestone,
    constraint_type = excluded.constraint_type, constraint_date = excluded.constraint_date,
    deadline = excluded.deadline, calendar_id = excluded.calendar_id, percent_complete = excluded.percent_complete,
    actual_start = excluded.actual_start, actual_finish = excluded.actual_finish, remaining_min = excluded.remaining_min,
    manual_start = excluded.manual_start, manual_finish = excluded.manual_finish,
    early_start = excluded.early_start, early_finish = excluded.early_finish,
    late_start = excluded.late_start, late_finish = excluded.late_finish,
    total_float_min = excluded.total_float_min, free_float_min = excluded.free_float_min,
    is_critical = excluded.is_critical, is_key_milestone = excluded.is_key_milestone,
    is_phase = excluded.is_phase, notes = excluded.notes, extra = excluded.extra;

  insert into public.schedule_links (id, schedule_id, pred_id, succ_id, type, lag_min, lag_format)
  select (r->>'id')::uuid, p_schedule_id, (r->>'pred_id')::uuid, (r->>'succ_id')::uuid,
         r->>'type', coalesce((r->>'lag_min')::int, 0), r->>'lag_format'
  from jsonb_array_elements(coalesce(p_changes->'links_upsert', '[]'::jsonb)) as r
  on conflict (id) do update set
    pred_id = excluded.pred_id, succ_id = excluded.succ_id, type = excluded.type,
    lag_min = excluded.lag_min, lag_format = excluded.lag_format;

  if p_changes ? 'schedule_patch' then
    update public.schedules set
      name        = coalesce(p_changes->'schedule_patch'->>'name', name),
      start_date  = coalesce((p_changes->'schedule_patch'->>'start_date')::timestamp, start_date),
      status_date = case when p_changes->'schedule_patch' ? 'status_date'
                         then (p_changes->'schedule_patch'->>'status_date')::timestamp
                         else status_date end,
      calendar_id = coalesce((p_changes->'schedule_patch'->>'calendar_id')::uuid, calendar_id),
      options     = coalesce(p_changes->'schedule_patch'->'options', options),
      extra       = coalesce(p_changes->'schedule_patch'->'extra', extra)
    where id = p_schedule_id;
  end if;

  update public.schedules set version = version + 1
  where id = p_schedule_id
  returning version into v_new_version;

  return v_new_version;
end;
$$;

commit;

notify pgrst, 'reload schema';
