-- ============================================================
--  Smoke test for 0018_replace_schedule_from_import.sql — proves a contractor
--  update's snapshot/replace/dashboard-field-preservation and lock/version
--  gating, mirroring 0014_smoke_test.sql's/0017's own technique. Wrapped in
--  BEGIN...ROLLBACK — nothing it does is kept, even on success.
--
--  Before running, replace the two placeholders below:
--    v_project_id — a real projects.id you can edit right now
--    v_user_id    — your own auth.users.id (an approved app_users row)
--
--  Run once in the Supabase SQL editor, after 0018_replace_schedule_from_import.sql.
-- ============================================================

begin;

do $$
declare
  v_project_id    uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_user_id       uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_schedule_id   uuid;
  v_task_keep_id  uuid := gen_random_uuid();
  v_task_drop_id  uuid := gen_random_uuid();
  v_lock_result   jsonb;
  v_new_version   int;
  v_caught        text;
  v_new_task_id   uuid := gen_random_uuid();
  v_snapshot_data jsonb;
  v_kept_flag     boolean;
  v_remaining     int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_id)::text, true);
  set local role authenticated;

  raise notice 'STEP 1: create a contractor schedule with 2 tasks, one is_key_milestone';
  select create_schedule_from_import(v_project_id, jsonb_build_object(
    'schedule', jsonb_build_object(
      'id', gen_random_uuid(), 'name', 'Contractor smoke test', 'kind', 'contractor',
      'start_date', '2026-01-05T08:00:00', 'source', 'manual'
    ),
    'calendars', '[]'::jsonb, 'exceptions', '[]'::jsonb,
    'tasks', jsonb_build_array(
      jsonb_build_object('id', v_task_keep_id, 'uid', 1, 'name', 'Mobilise', 'duration_min', 480, 'is_key_milestone', true),
      jsonb_build_object('id', v_task_drop_id, 'uid', 2, 'name', 'Early works', 'duration_min', 480)
    ),
    'links', '[]'::jsonb, 'baselines', '[]'::jsonb
  )) into v_schedule_id;
  raise notice '  -> created schedule %', v_schedule_id;

  raise notice 'STEP 2: acquire the lock';
  v_lock_result := acquire_schedule_lock(v_schedule_id);
  if not (v_lock_result->>'ok')::boolean then
    raise exception 'expected to acquire the lock, got %', v_lock_result;
  end if;

  raise notice 'STEP 3: replace with an update — uid 1 matched (new id, dashboard flag pre-merged by the client), uid 2 dropped, uid 3 added';
  v_snapshot_data := jsonb_build_object('note', 'pretend full snapshot of the outgoing state');
  v_new_version := replace_schedule_from_import(
    v_schedule_id, 1,
    jsonb_build_object(
      'schedule', jsonb_build_object('start_date', '2026-01-05T08:00:00', 'status_date', '2026-01-12T00:00:00', 'options', '{}'::jsonb, 'extra', jsonb_build_object('data_date', '2026-01-12')),
      'calendars', '[]'::jsonb, 'exceptions', '[]'::jsonb,
      'tasks', jsonb_build_array(
        -- matched to the old "Mobilise" (uid 1) — is_key_milestone carried over by the
        -- client's matching step, exactly as replace_schedule_from_import expects
        jsonb_build_object('id', v_new_task_id, 'uid', 1, 'name', 'Mobilise', 'duration_min', 480, 'is_key_milestone', true),
        jsonb_build_object('id', gen_random_uuid(), 'uid', 3, 'name', 'New scope item', 'duration_min', 240)
      ),
      'links', '[]'::jsonb
    ),
    jsonb_build_object('id', gen_random_uuid(), 'label', 'Update 1', 'data_date', '2026-01-05', 'source_filename', 'update1.xml', 'data', v_snapshot_data)
  );
  if v_new_version <> 2 then
    raise exception 'expected version 2, got %', v_new_version;
  end if;
  raise notice '  -> new version %', v_new_version;

  raise notice 'STEP 4: verify the snapshot landed with the pre-replace data';
  if not exists (select 1 from schedule_snapshots where schedule_id = v_schedule_id and label = 'Update 1' and data = v_snapshot_data) then
    raise exception 'expected the snapshot row with the pre-replace data to exist';
  end if;
  raise notice '  -> snapshot present';

  raise notice 'STEP 5: verify the matched task kept its dashboard flag and the old rows are gone';
  select is_key_milestone into v_kept_flag from schedule_tasks where id = v_new_task_id;
  if v_kept_flag is not true then
    raise exception 'expected is_key_milestone to be preserved on the matched task, got %', v_kept_flag;
  end if;
  select count(*) into v_remaining from schedule_tasks where id in (v_task_keep_id, v_task_drop_id);
  if v_remaining <> 0 then
    raise exception 'expected the old task rows to be gone, found %', v_remaining;
  end if;
  select count(*) into v_remaining from schedule_tasks where schedule_id = v_schedule_id;
  if v_remaining <> 2 then
    raise exception 'expected exactly 2 tasks after the replace (uid 1 + uid 3), got %', v_remaining;
  end if;
  raise notice '  -> dashboard flag preserved, old rows replaced, new row count correct';

  raise notice 'STEP 6: replace again with a STALE expected_version (should fail: version_conflict)';
  begin
    perform replace_schedule_from_import(v_schedule_id, 1, jsonb_build_object('schedule', '{}'::jsonb, 'tasks', '[]'::jsonb), jsonb_build_object('data', '{}'::jsonb));
    raise exception 'expected version_conflict, but the stale replace succeeded';
  exception when others then
    v_caught := sqlerrm;
    if v_caught <> 'version_conflict' then
      raise exception 'expected the exact message "version_conflict", got %', v_caught;
    end if;
    raise notice '  -> caught: %', v_caught;
  end;

  raise notice 'STEP 7: release the lock, then replace without holding it (should fail: lock_not_held)';
  perform release_schedule_lock(v_schedule_id);
  begin
    perform replace_schedule_from_import(v_schedule_id, v_new_version, jsonb_build_object('schedule', '{}'::jsonb, 'tasks', '[]'::jsonb), jsonb_build_object('data', '{}'::jsonb));
    raise exception 'expected lock_not_held, but the unlocked replace succeeded';
  exception when others then
    v_caught := sqlerrm;
    if v_caught <> 'lock_not_held' then
      raise exception 'expected the exact message "lock_not_held", got %', v_caught;
    end if;
    raise notice '  -> caught: %', v_caught;
  end;

  raise notice 'ALL STEPS PASSED';
end $$;

rollback;
