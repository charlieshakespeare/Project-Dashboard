-- ============================================================
--  Smoke test for 0014_scheduling_tables.sql's edit lock + optimistic-
--  concurrency logic (acquire_schedule_lock / save_schedule_changes).
--  Wrapped in BEGIN...ROLLBACK — nothing it does is kept, even on success.
--
--  Before running, replace the two placeholders below:
--    v_project_id — a real projects.id you can edit right now
--                    (can_edit_project(v_project_id) must be true for v_user_id)
--    v_user_id    — your own auth.users.id (the account you're testing as —
--                    must be an approved app_users row, per is_approved_user())
--
--  The Supabase SQL editor normally runs as the `postgres` superuser, which
--  bypasses RLS entirely — this script explicitly switches to the
--  `authenticated` role and fakes a JWT `sub` claim for the rest of the
--  transaction, so RLS (and auth.uid()) behave exactly as they would for a
--  real signed-in request. Run once in the Supabase SQL editor, after
--  0014_scheduling_tables.sql.
-- ============================================================

begin;

do $$
declare
  v_project_id  uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_user_id     uuid := '00000000-0000-0000-0000-000000000000'; -- REPLACE
  v_schedule_id uuid;
  v_lock_result jsonb;
  v_new_version int;
  v_caught      text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_id)::text, true);
  set local role authenticated;

  raise notice 'STEP 1: create a schedule for project %', v_project_id;
  select create_schedule_from_import(v_project_id, jsonb_build_object(
    'schedule', jsonb_build_object(
      'id', gen_random_uuid(), 'name', 'Smoke test schedule', 'kind', 'xburo',
      'start_date', '2026-01-05T08:00:00', 'source', 'manual'
    ),
    'calendars', '[]'::jsonb, 'exceptions', '[]'::jsonb,
    'tasks', '[]'::jsonb, 'links', '[]'::jsonb, 'baselines', '[]'::jsonb
  )) into v_schedule_id;
  raise notice '  -> created schedule %', v_schedule_id;

  raise notice 'STEP 2: acquire the lock';
  v_lock_result := acquire_schedule_lock(v_schedule_id);
  raise notice '  -> %', v_lock_result;
  if not (v_lock_result->>'ok')::boolean then
    raise exception 'expected to acquire the lock, got %', v_lock_result;
  end if;

  raise notice 'STEP 3: save a change (rename the schedule) — expect version 1 -> 2';
  v_new_version := save_schedule_changes(v_schedule_id, 1, jsonb_build_object(
    'schedule_patch', jsonb_build_object('name', 'Smoke test schedule (renamed)')
  ));
  raise notice '  -> new version %', v_new_version;
  if v_new_version <> 2 then
    raise exception 'expected version 2, got %', v_new_version;
  end if;

  raise notice 'STEP 4: save again with a STALE expected_version (should fail: version_conflict)';
  begin
    perform save_schedule_changes(v_schedule_id, 1, jsonb_build_object(
      'schedule_patch', jsonb_build_object('name', 'should not land')
    ));
    raise exception 'expected version_conflict, but the stale save succeeded';
  exception when others then
    v_caught := sqlerrm;
    raise notice '  -> caught: %', v_caught;
    if v_caught <> 'version_conflict' then
      raise exception 'expected the exact message "version_conflict", got %', v_caught;
    end if;
  end;

  raise notice 'STEP 5: release the lock, then save without holding it (should fail: lock_not_held)';
  perform release_schedule_lock(v_schedule_id);
  begin
    perform save_schedule_changes(v_schedule_id, v_new_version, jsonb_build_object(
      'schedule_patch', jsonb_build_object('name', 'should not land either')
    ));
    raise exception 'expected lock_not_held, but the unlocked save succeeded';
  exception when others then
    v_caught := sqlerrm;
    raise notice '  -> caught: %', v_caught;
    if v_caught <> 'lock_not_held' then
      raise exception 'expected the exact message "lock_not_held", got %', v_caught;
    end if;
  end;

  raise notice 'ALL STEPS PASSED';
end $$;

rollback;
