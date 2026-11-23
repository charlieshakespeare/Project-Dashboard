-- ============================================================
--  Smoke test for 0017_baselines_in_save_schedule_changes.sql — proves
--  baselines_upsert/baselines_delete land correctly through
--  save_schedule_changes, and are gated by the exact same lock/version rules
--  as everything else that function saves (mirrors 0014_smoke_test.sql's own
--  technique for those two checks). Wrapped in BEGIN...ROLLBACK — nothing it
--  does is kept, even on success.
--
--  Before running, replace the two placeholders below:
--    v_project_id — a real projects.id you can edit right now
--                    (can_edit_project(v_project_id) must be true for v_user_id)
--    v_user_id    — your own auth.users.id (the account you're testing as —
--                    must be an approved app_users row, per is_approved_user())
--
--  Run once in the Supabase SQL editor, after 0017_baselines_in_save_schedule_changes.sql.
-- ============================================================

begin;

do $$
declare
  v_project_id   uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_user_id      uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_schedule_id  uuid;
  v_task_a_id    uuid := gen_random_uuid();
  v_task_b_id    uuid := gen_random_uuid();
  v_baseline_id  uuid := gen_random_uuid();
  v_lock_result  jsonb;
  v_new_version  int;
  v_stored_data  jsonb;
  v_caught       text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_id)::text, true);
  set local role authenticated;

  raise notice 'STEP 1: create a schedule with 2 tasks for project %', v_project_id;
  select create_schedule_from_import(v_project_id, jsonb_build_object(
    'schedule', jsonb_build_object(
      'id', gen_random_uuid(), 'name', 'Baselines smoke test schedule', 'kind', 'xburo',
      'start_date', '2026-01-05T08:00:00', 'source', 'manual'
    ),
    'calendars', '[]'::jsonb, 'exceptions', '[]'::jsonb,
    'tasks', jsonb_build_array(
      jsonb_build_object('id', v_task_a_id, 'uid', 1, 'name', 'Task A', 'duration_min', 480,
        'early_start', '2026-01-05T08:00:00', 'early_finish', '2026-01-05T16:00:00'),
      jsonb_build_object('id', v_task_b_id, 'uid', 2, 'name', 'Task B', 'duration_min', 480,
        'early_start', '2026-01-06T08:00:00', 'early_finish', '2026-01-06T16:00:00')
    ),
    'links', '[]'::jsonb, 'baselines', '[]'::jsonb
  )) into v_schedule_id;
  raise notice '  -> created schedule % with tasks % and %', v_schedule_id, v_task_a_id, v_task_b_id;

  raise notice 'STEP 2: acquire the lock';
  v_lock_result := acquire_schedule_lock(v_schedule_id);
  if not (v_lock_result->>'ok')::boolean then
    raise exception 'expected to acquire the lock, got %', v_lock_result;
  end if;

  raise notice 'STEP 3: save a baselines_upsert (baseline 0, both tasks) — expect version 1 -> 2';
  v_new_version := save_schedule_changes(v_schedule_id, 1, jsonb_build_object(
    'baselines_upsert', jsonb_build_array(jsonb_build_object(
      'id', v_baseline_id, 'number', 0, 'name', 'Initial baseline',
      'data', jsonb_build_object(
        '1', jsonb_build_object('start', '2026-01-05T08:00:00', 'finish', '2026-01-05T16:00:00', 'duration_min', 480),
        '2', jsonb_build_object('start', '2026-01-06T08:00:00', 'finish', '2026-01-06T16:00:00', 'duration_min', 480)
      )
    ))
  ));
  if v_new_version <> 2 then
    raise exception 'expected version 2, got %', v_new_version;
  end if;

  select data into v_stored_data from schedule_baselines where id = v_baseline_id;
  if v_stored_data is null or v_stored_data->'1'->>'duration_min' <> '480' then
    raise exception 'expected the baseline data to have landed, got %', v_stored_data;
  end if;
  if (select captured_by from schedule_baselines where id = v_baseline_id) <> v_user_id then
    raise exception 'expected captured_by to be stamped with the calling user';
  end if;
  raise notice '  -> baseline 0 stored correctly, captured_by stamped';

  raise notice 'STEP 4: save again with a STALE expected_version (should fail: version_conflict)';
  begin
    perform save_schedule_changes(v_schedule_id, 1, jsonb_build_object(
      'baselines_delete', jsonb_build_array(v_baseline_id)
    ));
    raise exception 'expected version_conflict, but the stale save succeeded';
  exception when others then
    v_caught := sqlerrm;
    if v_caught <> 'version_conflict' then
      raise exception 'expected the exact message "version_conflict", got %', v_caught;
    end if;
    raise notice '  -> caught: %', v_caught;
  end;

  raise notice 'STEP 5: release the lock, then save a baselines_delete without holding it (should fail: lock_not_held)';
  perform release_schedule_lock(v_schedule_id);
  begin
    perform save_schedule_changes(v_schedule_id, v_new_version, jsonb_build_object(
      'baselines_delete', jsonb_build_array(v_baseline_id)
    ));
    raise exception 'expected lock_not_held, but the unlocked save succeeded';
  exception when others then
    v_caught := sqlerrm;
    if v_caught <> 'lock_not_held' then
      raise exception 'expected the exact message "lock_not_held", got %', v_caught;
    end if;
    raise notice '  -> caught: %', v_caught;
  end;

  raise notice 'STEP 6: re-acquire the lock and delete the baseline — expect it gone';
  perform acquire_schedule_lock(v_schedule_id);
  perform save_schedule_changes(v_schedule_id, v_new_version, jsonb_build_object(
    'baselines_delete', jsonb_build_array(v_baseline_id)
  ));
  if exists (select 1 from schedule_baselines where id = v_baseline_id) then
    raise exception 'expected the baseline to have been deleted';
  end if;
  raise notice '  -> baseline 0 deleted';

  raise notice 'ALL STEPS PASSED';
end $$;

rollback;
