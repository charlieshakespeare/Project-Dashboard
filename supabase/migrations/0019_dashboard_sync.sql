-- ============================================================
--  PB-8: dashboard sync — writes a project's PRIMARY schedule's forecast
--  dates/milestones back into the existing dashboard fields (projects.*,
--  "owned" register_items rows), so the Overview, program table, weekly PDF
--  and share link reflect the program without any of those surfaces
--  changing what they read or how.
--
--  Adds 1 column (register_items.schedule_task_id) + a partial unique index,
--  2 RPCs (apply_schedule_sync, unlink_schedule_sync), 1 view
--  (schedule_project_summary). Nothing existing is touched: no changes to
--  projects/register_items/schedules/schedule_tasks columns, RLS policies,
--  grants, or any other function.
--
--  Idempotent, single transaction. Run once in the Supabase SQL editor,
--  after 0018_replace_schedule_from_import.sql.
-- ============================================================

begin;

-- ---------- 1. register_items.schedule_task_id ----------
-- NULL = an ordinary manual row, never touched by sync. Non-null = "owned"
-- by whichever schedule task it mirrors; apply_schedule_sync and
-- unlink_schedule_sync are the only things that ever set or clear it.
alter table register_items
  add column if not exists schedule_task_id uuid references schedule_tasks(id) on delete set null;

-- Partial + unique so ON CONFLICT (schedule_task_id) below can upsert by it.
-- Partial (not a plain unique index) so it only ever indexes owned rows —
-- the manual rows it's never meant to constrain don't pay for it either.
create unique index if not exists register_items_schedule_task_id_key
  on register_items(schedule_task_id) where schedule_task_id is not null;

-- ---------- 2. schedules.options documented keys (jsonb, no DDL) ----------
--   sync_enabled     boolean   — default true (coalesced) for a schedule;
--                                apply_schedule_sync refuses to run when
--                                this is explicitly false.
--   pc_task_uid      int       — which task's forecast finish is the
--                                project's PC date; set from the Schedule
--                                tab's "Dashboard sync" settings section.
--   last_synced_at   timestamp — set by apply_schedule_sync on every run.
--   pc_variance_days int       — computed CLIENT-SIDE (buildSyncPayload, in
--                                src/scheduling/sync.js) against the
--                                schedule's own calendar, reusing the
--                                existing, tested workingDaysBetween/
--                                computeVariance helpers in variance.js.
--                                Reimplementing calendar-aware working-day
--                                arithmetic a second time in plpgsql would
--                                duplicate real scheduling logic in a second
--                                language; apply_schedule_sync just stores
--                                the value it's given, and
--                                schedule_project_summary (below) reads it
--                                straight back rather than recomputing it.

-- ---------- 3. apply_schedule_sync ----------
-- security invoker, with an explicit can_edit_project check up front (unlike
-- the plain CRUD RPCs in 0014, which rely on RLS alone) because this
-- function does more than a single insert/update/delete it can leave to RLS
-- to silently filter — it needs a clear, catchable error both for
-- "not your project" and for the sync-specific "sync_not_enabled" case.
create or replace function apply_schedule_sync(p_project_id uuid, p_schedule_id uuid, p_payload jsonb)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_schedule        public.schedules;
  v_milestone_ids   uuid[];
  v_payload_count   int;
  v_existing_count  int;
  v_preserved       int;
  v_deleted         int;
  v_updated_project boolean;
begin
  if not public.can_edit_project(p_project_id) then
    raise exception 'not_permitted';
  end if;

  select * into v_schedule from public.schedules where id = p_schedule_id and project_id = p_project_id;
  if v_schedule.id is null or not v_schedule.is_primary
     or not coalesce((v_schedule.options->>'sync_enabled')::boolean, true) then
    raise exception 'sync_not_enabled';
  end if;

  -- projects.* text columns + extra.phases only. jsonb_set reads the row's
  -- CURRENT extra value inside this same statement (never a client
  -- read-modify-write), touching only the 'phases' key — every other extra
  -- key (lat/lng/address/key_risks/approvals/budget_tbc) passes through
  -- untouched by construction.
  update public.projects
     set start_date    = p_payload->>'start_date',
         pc_date        = p_payload->>'pc_date',
         next_milestone = p_payload->>'next_milestone',
         next_date      = p_payload->>'next_date',
         extra          = jsonb_set(extra, '{phases}', coalesce(p_payload->'phases', '[]'::jsonb)),
         updated_at     = now()
   where id = p_project_id;
  v_updated_project := found;

  -- milestones: owned rows only (schedule_task_id not null). Never touches
  -- a row with schedule_task_id is null — those are manual, untouched.
  v_milestone_ids := array(
    select (m->>'schedule_task_id')::uuid
    from jsonb_array_elements(coalesce(p_payload->'milestones', '[]'::jsonb)) m
  );
  v_payload_count := coalesce(array_length(v_milestone_ids, 1), 0);

  select count(*) into v_existing_count
    from public.register_items
   where project_id = p_project_id and kind = 'milestone' and schedule_task_id = any(v_milestone_ids);

  -- MANUAL CODES WIN: count, before the upsert, how many of the rows it's
  -- about to touch currently sit on one of the four protected codes — those
  -- are the ones the CASE below will refuse to recode.
  select count(*) into v_preserved
    from public.register_items
   where project_id = p_project_id and kind = 'milestone' and schedule_task_id = any(v_milestone_ids)
     and code in ('A', 'R', 'V', 'PA');

  insert into public.register_items (id, project_id, kind, name, date, code, sort, schedule_task_id)
  select gen_random_uuid(), p_project_id, 'milestone', m->>'name', m->>'date',
         coalesce(m->>'code', 'P')::public.item_code, coalesce((m->>'sort')::int, 0), (m->>'schedule_task_id')::uuid
  from jsonb_array_elements(coalesce(p_payload->'milestones', '[]'::jsonb)) as m
  on conflict (schedule_task_id) where schedule_task_id is not null do update set
    name = excluded.name,
    date = excluded.date,
    sort = excluded.sort,
    code = case when public.register_items.code in ('A', 'R', 'V', 'PA')
                then public.register_items.code
                else excluded.code end;

  delete from public.register_items
   where project_id = p_project_id and kind = 'milestone' and schedule_task_id is not null
     and not (schedule_task_id = any(v_milestone_ids));
  get diagnostics v_deleted = row_count;

  update public.schedules
     set options = options
                 || jsonb_build_object('last_synced_at', to_jsonb(now()))
                 || jsonb_build_object('pc_variance_days', coalesce(p_payload->'pc_variance_days', 'null'::jsonb))
   where id = p_schedule_id;

  return jsonb_build_object(
    'updated_project', v_updated_project,
    'milestones_inserted', v_payload_count - v_existing_count,
    'milestones_updated', v_existing_count,
    'milestones_deleted', v_deleted,
    'codes_preserved', v_preserved
  );
end;
$$;

grant execute on function apply_schedule_sync(uuid, uuid, jsonb) to authenticated;

-- ---------- 4. unlink_schedule_sync ----------
-- Turns this schedule's owned rows into ordinary manual rows (values left
-- exactly as last synced) and flips sync_enabled off. Does not touch any
-- other schedule's rows, even for the same project.
create or replace function unlink_schedule_sync(p_schedule_id uuid)
returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_project_id uuid;
begin
  select project_id into v_project_id from public.schedules where id = p_schedule_id;
  if v_project_id is null then
    raise exception 'not_found_or_no_access';
  end if;
  if not public.can_edit_project(v_project_id) then
    raise exception 'not_permitted';
  end if;

  update public.schedules
     set options = options || '{"sync_enabled": false}'::jsonb
   where id = p_schedule_id;

  update public.register_items
     set schedule_task_id = null
   where project_id = v_project_id
     and schedule_task_id in (select id from public.schedule_tasks where schedule_id = p_schedule_id);
end;
$$;

grant execute on function unlink_schedule_sync(uuid) to authenticated;

-- ---------- 5. schedule_project_summary ----------
-- One row per project with a primary, sync-enabled schedule. security_invoker
-- means this runs with the CALLING user's own rights, so the existing RLS on
-- schedules/projects/schedule_tasks/schedule_baselines (can_view_project /
-- can_view_schedule) already gates every row it can return — no new policy
-- or grant needed, same as every other project-scoped read in this app.
--
-- warnings_count is deliberately omitted: PB-6's quality checks
-- (runQualityChecks, src/scheduling/ui/qualityChecks.js) are computed
-- on-demand client-side and never persisted anywhere, so there is nothing
-- in the database to read for it.
create or replace view schedule_project_summary with (security_invoker = true) as
select
  p.id as project_id,
  s.id as schedule_id,
  p.pc_date as pc_finish,
  (
    select b.data -> (s.options->>'pc_task_uid') ->> 'finish'
    from public.schedule_baselines b
    where b.schedule_id = s.id and b.number = 0
  ) as pc_baseline_finish,
  (s.options->>'pc_variance_days')::int as pc_variance_days,
  (
    -- duration-weighted average over leaf (non-summary) tasks only, so a
    -- summary's own rolled-up percent_complete (if it has one) never
    -- double-counts its children's.
    select sum(coalesce(t.duration_min, 0) * coalesce(t.percent_complete, 0))
         / greatest(sum(coalesce(t.duration_min, 0)), 1)
    from public.schedule_tasks t
    where t.schedule_id = s.id
      and not exists (select 1 from public.schedule_tasks c where c.parent_id = t.id)
  ) as percent_complete,
  (
    select count(*) from public.schedule_tasks t where t.schedule_id = s.id and t.is_critical
  ) as critical_count
from public.schedules s
join public.projects p on p.id = s.project_id
where s.is_primary and coalesce((s.options->>'sync_enabled')::boolean, true);

commit;
