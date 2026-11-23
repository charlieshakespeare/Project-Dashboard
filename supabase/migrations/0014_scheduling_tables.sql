-- ============================================================
--  PB-2: persistence for the in-house MS-Project-style scheduling engine
--  (src/scheduling/, built in PB-1 — pure module, no DB ties until now).
--
--  Adds 7 new tables (schedules, schedule_calendars,
--  schedule_calendar_exceptions, schedule_tasks, schedule_links,
--  schedule_baselines, schedule_snapshots), 4 new RLS helper functions,
--  RLS on all 7 tables, and 4 RPCs (create_schedule_from_import,
--  acquire_schedule_lock, release_schedule_lock, save_schedule_changes).
--
--  Nothing existing is touched: no changes to projects, register_items,
--  actions, get_shared_program, can_edit_project, can_view_project, or any
--  other function/table/policy from a prior migration.
--
--  Idempotent, single transaction. Run once in the Supabase SQL editor,
--  after 0013_project_contacts.sql.
--
--  Access model reused as-is (confirmed live 2026-11-23, see PB-2 pre-flight):
--    can_view_project(project_id) / can_edit_project(project_id) — the same
--    helpers register_items/actions already gate on. Table-level grants are
--    deliberately left alone, matching every other migration in this repo —
--    Supabase's platform-level default privileges already grant
--    select/insert/update/delete on every public-schema table to
--    anon/authenticated, and RLS (gated on an approved, authenticated user)
--    is what actually does the blocking, exactly like every existing table.
-- ============================================================

begin;

-- ---------- 1. Tables ----------

-- schedules.calendar_id and schedule_calendars.schedule_id reference each
-- other. schedules is created first with calendar_id left unconstrained by
-- an FK until schedule_calendars exists (added via ALTER TABLE below), so
-- neither table forward-references a not-yet-created one.
create table if not exists schedules (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references projects(id) on delete cascade,
  name            text not null default 'Untitled schedule',
  kind            text not null check (kind in ('xburo','contractor')),
  is_primary      boolean not null default false,
  start_date      timestamp not null,
  status_date     timestamp,
  calendar_id     uuid,
  options         jsonb not null default '{}'::jsonb,
  source          text not null check (source in ('manual','mspdi')),
  source_filename text,
  version         int not null default 1,
  locked_by       uuid references auth.users(id),
  locked_at       timestamp,
  archived        boolean not null default false,
  extra           jsonb not null default '{}'::jsonb,
  created_by      uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists schedules_project_id_idx on schedules(project_id);
create unique index if not exists schedules_one_primary_per_project
  on schedules(project_id) where is_primary;

create table if not exists schedule_calendars (
  id          uuid primary key default gen_random_uuid(),
  program_id  uuid references programs(id) on delete cascade,
  schedule_id uuid references schedules(id) on delete cascade,
  name        text not null default 'Standard',
  week        jsonb not null,
  extra       jsonb not null default '{}'::jsonb,
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists schedule_calendars_schedule_id_idx on schedule_calendars(schedule_id);
create index if not exists schedule_calendars_program_id_idx on schedule_calendars(program_id);

do $$ begin
  alter table schedules
    add constraint schedules_calendar_id_fkey
    foreign key (calendar_id) references schedule_calendars(id);
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table schedule_calendars
    add constraint schedule_calendars_scope_chk
    check (not (program_id is not null and schedule_id is not null));
exception when duplicate_object then null;
end $$;

create table if not exists schedule_calendar_exceptions (
  id          uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references schedule_calendars(id) on delete cascade,
  start_date  date not null,
  end_date    date not null,
  name        text,
  working     boolean not null default false,
  intervals   jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint schedule_calendar_exceptions_date_chk check (end_date >= start_date)
);
create index if not exists schedule_calendar_exceptions_calendar_id_idx
  on schedule_calendar_exceptions(calendar_id);

create table if not exists schedule_tasks (
  id                uuid primary key default gen_random_uuid(),
  schedule_id       uuid not null references schedules(id) on delete cascade,
  uid               int not null,
  parent_id         uuid references schedule_tasks(id) on delete cascade,
  sort_index        int not null default 0,
  name              text,
  mode              text not null default 'auto' check (mode in ('auto','manual')),
  duration_min      int,
  duration_format   text,
  is_milestone      boolean not null default false,
  constraint_type   text check (constraint_type is null or constraint_type in
                        ('ASAP','ALAP','MSO','MFO','SNET','SNLT','FNET','FNLT')),
  constraint_date   timestamp,
  deadline          timestamp,
  calendar_id       uuid references schedule_calendars(id),
  percent_complete  numeric check (percent_complete is null or (percent_complete >= 0 and percent_complete <= 100)),
  actual_start      timestamp,
  actual_finish     timestamp,
  remaining_min     int,
  -- manual_start/manual_finish: distinct from actual_start/actual_finish —
  -- these are a manually-scheduled task's fixed given dates (engine rule 10,
  -- src/scheduling/engine.js:265-272), not progress. Not in the brief's own
  -- column list; added because the engine can't honour mode='manual' without
  -- them, and that's core engine input, not an unmapped `extra` field.
  manual_start      timestamp,
  manual_finish     timestamp,
  -- computed by src/scheduling/engine.js, written back by save_schedule_changes
  early_start       timestamp,
  early_finish      timestamp,
  late_start        timestamp,
  late_finish       timestamp,
  total_float_min   int,
  free_float_min    int,
  is_critical       boolean,
  is_key_milestone  boolean not null default false,
  is_phase          boolean not null default false,
  notes             text,
  extra             jsonb not null default '{}'::jsonb,
  created_by        uuid references auth.users(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint schedule_tasks_schedule_uid_key unique (schedule_id, uid)
);
create index if not exists schedule_tasks_schedule_id_sort_idx on schedule_tasks(schedule_id, sort_index);
create index if not exists schedule_tasks_parent_id_idx on schedule_tasks(parent_id);

create table if not exists schedule_links (
  id          uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references schedules(id) on delete cascade,
  pred_id     uuid not null references schedule_tasks(id) on delete cascade,
  succ_id     uuid not null references schedule_tasks(id) on delete cascade,
  type        text not null check (type in ('FS','SS','FF','SF')),
  lag_min     int not null default 0,
  lag_format  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint schedule_links_no_self_link_chk check (pred_id <> succ_id),
  constraint schedule_links_pred_succ_key unique (pred_id, succ_id)
);
create index if not exists schedule_links_schedule_id_idx on schedule_links(schedule_id);
create index if not exists schedule_links_succ_id_idx on schedule_links(succ_id);

create table if not exists schedule_baselines (
  id           uuid primary key default gen_random_uuid(),
  schedule_id  uuid not null references schedules(id) on delete cascade,
  number       int not null check (number >= 0 and number <= 10),
  name         text,
  captured_at  timestamptz not null default now(),
  captured_by  uuid references auth.users(id),
  data         jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint schedule_baselines_schedule_number_key unique (schedule_id, number)
);
create index if not exists schedule_baselines_schedule_id_idx on schedule_baselines(schedule_id);

create table if not exists schedule_snapshots (
  id              uuid primary key default gen_random_uuid(),
  schedule_id     uuid not null references schedules(id) on delete cascade,
  label           text,
  data_date       timestamp,
  imported_at     timestamptz not null default now(),
  source_filename text,
  data            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists schedule_snapshots_schedule_id_idx on schedule_snapshots(schedule_id);

-- ---------- 2. updated_at trigger ----------
-- Nothing in this repo has one yet (projects.updated_at is a bare `default
-- now()`, never touched by a trigger) — new, small, generic, reused by all 7
-- tables above only.
create or replace function set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['schedules','schedule_calendars','schedule_calendar_exceptions',
                            'schedule_tasks','schedule_links','schedule_baselines','schedule_snapshots']
  loop
    execute format('drop trigger if exists trg_set_updated_at on %I', t);
    execute format('create trigger trg_set_updated_at before update on %I for each row execute function set_updated_at()', t);
  end loop;
end $$;

-- ---------- 3. RLS helper functions ----------
-- Mirrors the style of every confirmed-live helper (language sql, stable,
-- security definer, search_path = '').

create or replace function can_view_schedule(p_schedule uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_view_project(s.project_id) from public.schedules s where s.id = p_schedule;
$$;

create or replace function can_edit_schedule(p_schedule uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_edit_project(s.project_id) from public.schedules s where s.id = p_schedule;
$$;

-- A calendar is exactly one of: schedule-owned, program-level, or global —
-- enforced by schedule_calendars_scope_chk above.
create or replace function can_view_schedule_calendar(p_calendar uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when c.schedule_id is not null then public.can_view_schedule(c.schedule_id)
    when c.program_id  is not null then public.is_program_member(c.program_id)
    else public.is_approved_user()
  end
  from public.schedule_calendars c where c.id = p_calendar;
$$;

create or replace function can_edit_schedule_calendar(p_calendar uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when c.schedule_id is not null then public.can_edit_schedule(c.schedule_id)
    when c.program_id  is not null then public.is_program_lead(c.program_id)
    else public.is_app_admin()
  end
  from public.schedule_calendars c where c.id = p_calendar;
$$;

-- ---------- 4. RLS ----------
alter table schedules                    enable row level security;
alter table schedule_calendars           enable row level security;
alter table schedule_calendar_exceptions enable row level security;
alter table schedule_tasks               enable row level security;
alter table schedule_links               enable row level security;
alter table schedule_baselines           enable row level security;
alter table schedule_snapshots           enable row level security;

drop policy if exists schedules_read  on schedules;
drop policy if exists schedules_write on schedules;
create policy schedules_read  on schedules for select using (can_view_project(project_id));
create policy schedules_write on schedules for all
  using (can_edit_project(project_id)) with check (can_edit_project(project_id));

drop policy if exists schedule_calendars_read  on schedule_calendars;
drop policy if exists schedule_calendars_write on schedule_calendars;
create policy schedule_calendars_read  on schedule_calendars for select using (can_view_schedule_calendar(id));
create policy schedule_calendars_write on schedule_calendars for all
  using (can_edit_schedule_calendar(id)) with check (can_edit_schedule_calendar(id));

drop policy if exists schedule_calendar_exceptions_read  on schedule_calendar_exceptions;
drop policy if exists schedule_calendar_exceptions_write on schedule_calendar_exceptions;
create policy schedule_calendar_exceptions_read  on schedule_calendar_exceptions for select
  using (can_view_schedule_calendar(calendar_id));
create policy schedule_calendar_exceptions_write on schedule_calendar_exceptions for all
  using (can_edit_schedule_calendar(calendar_id)) with check (can_edit_schedule_calendar(calendar_id));

drop policy if exists schedule_tasks_read  on schedule_tasks;
drop policy if exists schedule_tasks_write on schedule_tasks;
create policy schedule_tasks_read  on schedule_tasks for select using (can_view_schedule(schedule_id));
create policy schedule_tasks_write on schedule_tasks for all
  using (can_edit_schedule(schedule_id)) with check (can_edit_schedule(schedule_id));

drop policy if exists schedule_links_read  on schedule_links;
drop policy if exists schedule_links_write on schedule_links;
create policy schedule_links_read  on schedule_links for select using (can_view_schedule(schedule_id));
create policy schedule_links_write on schedule_links for all
  using (can_edit_schedule(schedule_id)) with check (can_edit_schedule(schedule_id));

drop policy if exists schedule_baselines_read  on schedule_baselines;
drop policy if exists schedule_baselines_write on schedule_baselines;
create policy schedule_baselines_read  on schedule_baselines for select using (can_view_schedule(schedule_id));
create policy schedule_baselines_write on schedule_baselines for all
  using (can_edit_schedule(schedule_id)) with check (can_edit_schedule(schedule_id));

drop policy if exists schedule_snapshots_read  on schedule_snapshots;
drop policy if exists schedule_snapshots_write on schedule_snapshots;
create policy schedule_snapshots_read  on schedule_snapshots for select using (can_view_schedule(schedule_id));
create policy schedule_snapshots_write on schedule_snapshots for all
  using (can_edit_schedule(schedule_id)) with check (can_edit_schedule(schedule_id));

-- ---------- 5. RPCs ----------
-- security invoker: RLS (section 4) applies using the caller's own rights,
-- so these never need to duplicate can_edit_project checks for a plain
-- insert/update/delete — an unauthorized write is filtered or rejected by
-- RLS itself, exactly like every hand-written write elsewhere in the app.

create or replace function create_schedule_from_import(p_project_id uuid, p_payload jsonb)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_schedule_id uuid := (p_payload->'schedule'->>'id')::uuid;
  v_is_primary  boolean;
  r             jsonb;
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

create or replace function acquire_schedule_lock(p_schedule_id uuid)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_row public.schedules;
begin
  select * into v_row from public.schedules where id = p_schedule_id;
  if v_row.id is null then
    raise exception 'not_found_or_no_access';
  end if;
  if not public.can_edit_schedule(p_schedule_id) then
    raise exception 'not_authorized';
  end if;

  update public.schedules
     set locked_by = auth.uid(), locked_at = now()
   where id = p_schedule_id
     and (locked_by is null or locked_by = auth.uid() or locked_at < now() - interval '2 minutes')
  returning * into v_row;

  if v_row.id is not null then
    return jsonb_build_object('ok', true, 'locked_by', v_row.locked_by, 'locked_at', v_row.locked_at);
  end if;

  select * into v_row from public.schedules where id = p_schedule_id;
  return jsonb_build_object('ok', false, 'locked_by', v_row.locked_by, 'locked_at', v_row.locked_at);
end;
$$;

create or replace function release_schedule_lock(p_schedule_id uuid)
returns void
language plpgsql security invoker set search_path = '' as $$
begin
  update public.schedules
     set locked_by = null, locked_at = null
   where id = p_schedule_id and locked_by = auth.uid();
end;
$$;

create or replace function save_schedule_changes(p_schedule_id uuid, p_expected_version int, p_changes jsonb)
returns int
language plpgsql security invoker set search_path = '' as $$
declare
  v_row jsonb; -- current {version, locked_by} row, read with FOR UPDATE below
  v_version int;
  v_locked_by uuid;
  v_new_version int;
  r jsonb;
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

grant execute on function create_schedule_from_import(uuid, jsonb) to authenticated;
grant execute on function acquire_schedule_lock(uuid)              to authenticated;
grant execute on function release_schedule_lock(uuid)              to authenticated;
grant execute on function save_schedule_changes(uuid, int, jsonb)  to authenticated;
grant execute on function can_view_schedule(uuid)                  to authenticated;
grant execute on function can_edit_schedule(uuid)                  to authenticated;
grant execute on function can_view_schedule_calendar(uuid)         to authenticated;
grant execute on function can_edit_schedule_calendar(uuid)         to authenticated;

commit;

notify pgrst, 'reload schema';
