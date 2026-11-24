-- ============================================================
--  Smoke test for 0019_dashboard_sync.sql — proves apply_schedule_sync's
--  column writes, extra.phases merge, owned-row insert/update/delete,
--  MANUAL CODES WIN preservation, the sync_not_enabled gate, and
--  unlink_schedule_sync, mirroring 0014/0017/0018's own technique. Wrapped
--  in BEGIN...ROLLBACK — nothing it does is kept, even on success.
--
--  Before running, replace the two placeholders below:
--    v_project_id — a real projects.id you can edit right now
--    v_user_id    — your own auth.users.id (an approved app_users row)
--
--  Run once in the Supabase SQL editor, after 0019_dashboard_sync.sql.
-- ============================================================

begin;

do $$
declare
  v_project_id       uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_user_id          uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_primary_sched_id uuid;
  v_other_sched_id   uuid;
  v_task_a_id        uuid := gen_random_uuid();
  v_task_b_id        uuid := gen_random_uuid();
  v_manual_item_id   uuid := gen_random_uuid();
  v_protected_item_id uuid := gen_random_uuid();
  v_prior_extra      jsonb;
  v_result           jsonb;
  v_caught           text;
  v_row              record;
  v_count            int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_id)::text, true);
  set local role authenticated;

  raise notice 'STEP 0: seed a known extra.key_risks value, so STEP 4(b) can prove the sync leaves it untouched';
  update projects set extra = jsonb_set(coalesce(extra, '{}'::jsonb), '{key_risks}', '[{"item":"pre-existing risk"}]'::jsonb) where id = v_project_id;
  select extra->'key_risks' into v_prior_extra from projects where id = v_project_id;
  raise notice '  -> key_risks before sync: %', v_prior_extra;

  raise notice 'STEP 1: create a primary schedule with 2 tasks and a non-primary second schedule';
  select create_schedule_from_import(v_project_id, jsonb_build_object(
    'schedule', jsonb_build_object('id', gen_random_uuid(), 'name', 'Primary', 'kind', 'xburo', 'start_date', '2026-01-05T08:00:00', 'source', 'manual'),
    'calendars', '[]'::jsonb, 'exceptions', '[]'::jsonb,
    'tasks', jsonb_build_array(
      jsonb_build_object('id', v_task_a_id, 'uid', 1, 'name', 'DA Approval', 'duration_min', 480, 'is_key_milestone', true, 'early_finish', '2026-03-10T17:00:00'),
      jsonb_build_object('id', v_task_b_id, 'uid', 2, 'name', 'PC', 'duration_min', 480, 'is_key_milestone', true, 'early_finish', '2026-06-01T17:00:00')
    ),
    'links', '[]'::jsonb, 'baselines', '[]'::jsonb
  )) into v_primary_sched_id;
  select create_schedule_from_import(v_project_id, jsonb_build_object(
    'schedule', jsonb_build_object('id', gen_random_uuid(), 'name', 'Other', 'kind', 'xburo', 'start_date', '2026-01-05T08:00:00', 'source', 'manual'),
    'calendars', '[]'::jsonb, 'exceptions', '[]'::jsonb, 'tasks', '[]'::jsonb, 'links', '[]'::jsonb, 'baselines', '[]'::jsonb
  )) into v_other_sched_id;
  raise notice '  -> primary %, other %', v_primary_sched_id, v_other_sched_id;

  raise notice 'STEP 2: seed one manual register_items row and one owned row sitting on a protected code (PA)';
  insert into register_items (id, project_id, kind, name, date, code, sort, schedule_task_id)
  values (v_manual_item_id, v_project_id, 'milestone', 'Manual row — never touched', '2026-01-01', 'P', 0, null);
  insert into register_items (id, project_id, kind, name, date, code, sort, schedule_task_id)
  values (v_protected_item_id, v_project_id, 'milestone', 'DA Approval (stale name)', '2026-01-01', 'PA', 1, v_task_a_id);

  raise notice 'STEP 3: apply_schedule_sync — upserts task A (protected code) and task B (new), no deletes yet';
  v_result := apply_schedule_sync(v_project_id, v_primary_sched_id, jsonb_build_object(
    'start_date', '2026-01-05', 'pc_date', '2026-06-01',
    'next_milestone', 'DA Approval', 'next_date', '10 Mar',
    'milestones', jsonb_build_array(
      jsonb_build_object('schedule_task_id', v_task_a_id, 'name', 'DA Approval', 'date', '2026-03-10', 'code', 'C', 'sort', 0),
      jsonb_build_object('schedule_task_id', v_task_b_id, 'name', 'PC', 'date', '2026-06-01', 'code', 'P', 'sort', 1)
    ),
    'phases', jsonb_build_array(jsonb_build_object('id', 'phase-1', 'name', 'Design', 'start', '2026-01-05', 'end', '2026-03-01')),
    'pc_variance_days', 3
  ));
  raise notice '  -> result: %', v_result;
  if (v_result->>'milestones_inserted')::int <> 1 or (v_result->>'milestones_updated')::int <> 1 or (v_result->>'codes_preserved')::int <> 1 then
    raise exception 'expected 1 inserted, 1 updated, 1 code preserved — got %', v_result;
  end if;

  raise notice 'STEP 4 (a): verify the four project columns were written';
  select start_date, pc_date, next_milestone, next_date into v_row from projects where id = v_project_id;
  if v_row.start_date <> '2026-01-05' or v_row.pc_date <> '2026-06-01' or v_row.next_milestone <> 'DA Approval' or v_row.next_date <> '10 Mar' then
    raise exception 'project columns not written as expected, got %', v_row;
  end if;
  raise notice '  -> start_date/pc_date/next_milestone/next_date all correct';

  raise notice 'STEP 4 (b): verify extra.phases was set AND extra.key_risks (a pre-existing, unrelated key) is untouched';
  if not exists (select 1 from projects where id = v_project_id and extra->'phases' = jsonb_build_array(jsonb_build_object('id', 'phase-1', 'name', 'Design', 'start', '2026-01-05', 'end', '2026-03-01'))) then
    raise exception 'expected extra.phases to be set to the synced phase list';
  end if;
  if not exists (select 1 from projects where id = v_project_id and extra->'key_risks' = v_prior_extra) then
    raise exception 'expected extra.key_risks to be untouched by the sync';
  end if;
  raise notice '  -> extra.phases set, extra.key_risks untouched';

  raise notice 'STEP 4 (c) + (d): verify owned rows — manual row untouched, protected code preserved, new owned row inserted';
  if not exists (select 1 from register_items where id = v_manual_item_id and name = 'Manual row — never touched' and code = 'P') then
    raise exception 'expected the manual row to be completely untouched';
  end if;
  if not exists (select 1 from register_items where schedule_task_id = v_task_a_id and name = 'DA Approval' and date = '2026-03-10' and code = 'PA') then
    raise exception 'expected task A''s row: name/date updated, code PRESERVED as PA (MANUAL CODES WIN)';
  end if;
  if not exists (select 1 from register_items where schedule_task_id = v_task_b_id and name = 'PC' and code = 'P') then
    raise exception 'expected task B''s row to be newly inserted with the mapped code P';
  end if;
  raise notice '  -> manual row untouched, protected code preserved, new owned row inserted';

  raise notice 'STEP 5 (c): re-sync with only task B in the payload — task A''s owned row should be deleted, manual row still untouched';
  v_result := apply_schedule_sync(v_project_id, v_primary_sched_id, jsonb_build_object(
    'start_date', '2026-01-05', 'pc_date', '2026-06-01', 'next_milestone', 'PC', 'next_date', '01 Jun',
    'milestones', jsonb_build_array(jsonb_build_object('schedule_task_id', v_task_b_id, 'name', 'PC', 'date', '2026-06-01', 'code', 'P', 'sort', 0)),
    'phases', '[]'::jsonb, 'pc_variance_days', null
  ));
  if (v_result->>'milestones_deleted')::int <> 1 then
    raise exception 'expected 1 owned row deleted (task A, no longer in the payload), got %', v_result;
  end if;
  select count(*) into v_count from register_items where schedule_task_id = v_task_a_id;
  if v_count <> 0 then raise exception 'expected task A''s owned row to be gone'; end if;
  if not exists (select 1 from register_items where id = v_manual_item_id) then
    raise exception 'expected the manual row to still exist';
  end if;
  raise notice '  -> task A''s owned row deleted, manual row still present';

  raise notice 'STEP 6 (e): apply_schedule_sync against the NON-primary schedule should raise sync_not_enabled';
  begin
    perform apply_schedule_sync(v_project_id, v_other_sched_id, jsonb_build_object('milestones', '[]'::jsonb, 'phases', '[]'::jsonb));
    raise exception 'expected sync_not_enabled, but the call against a non-primary schedule succeeded';
  exception when others then
    v_caught := sqlerrm;
    if v_caught <> 'sync_not_enabled' then raise exception 'expected the exact message "sync_not_enabled", got %', v_caught; end if;
    raise notice '  -> caught: %', v_caught;
  end;

  raise notice 'STEP 7: unlink_schedule_sync — task B''s owned row becomes a manual row, options.sync_enabled flips off';
  perform unlink_schedule_sync(v_primary_sched_id);
  if exists (select 1 from register_items where project_id = v_project_id and schedule_task_id is not null) then
    raise exception 'expected every owned row for this project to have schedule_task_id cleared after unlink';
  end if;
  if not exists (select 1 from schedules where id = v_primary_sched_id and (options->>'sync_enabled')::boolean = false) then
    raise exception 'expected options.sync_enabled to be false after unlink';
  end if;
  raise notice '  -> owned rows became manual, sync_enabled is false';

  raise notice 'ALL STEPS PASSED';
end $$;

rollback;
