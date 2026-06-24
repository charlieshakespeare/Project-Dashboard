-- ============================================================
--  One-time bootstrap: creates a program, makes you its lead, and
--  seeds 4 starter projects (mirroring the prototype's seedState()).
--
--  Order of operations:
--    1. Run migrations/0002 and 0003 first.
--    2. npm run dev, sign in once via magic link with YOUR_EMAIL below
--       (this is what creates your auth.users row — this script can't
--       create it for you).
--    3. Edit v_email below to your real email, then run this whole
--       script once in the Supabase SQL editor.
--    4. Reload the app — you should see "WDRC Program of Works" with 4
--       seed projects, and you're its lead.
-- ============================================================

do $$
declare
  v_user_id    uuid;
  v_program_id uuid;
  v_project_id uuid;
  v_email      text := 'lachlan.isles@xburo.com';  -- <-- edit this
  v_names      text[] := array['Project 1', 'Project 2', 'Project 3', 'Project 4'];
  v_phases     text[] := array['Construction', 'Procurement', 'Detailed design', 'Commissioning'];
  v_healths    health_status[] := array['green', 'amber', 'red', 'green']::health_status[];
  v_trends     trend_dir[] := array['up', 'flat', 'down', 'up']::trend_dir[];
  v_variances  text[] := array['On program', '2 wks behind', '5 wks behind', 'On program'];
  i            int;
begin
  select id into v_user_id from auth.users where email = v_email;
  if v_user_id is null then
    raise exception 'No auth.users row for % — sign in via the app''s magic link first, then re-run this script.', v_email;
  end if;

  insert into programs (name, rev) values ('WDRC Program of Works', 1)
  returning id into v_program_id;

  insert into program_members (program_id, user_id, role) values (v_program_id, v_user_id, 'lead');

  for i in 1..4 loop
    insert into projects (program_id, pm_id, sort, name, phase, health, trend, variance)
    values (v_program_id, v_user_id, i - 1, v_names[i], v_phases[i], v_healths[i], v_trends[i], v_variances[i])
    returning id into v_project_id;

    insert into actions (project_id, body, status, closed) values (v_project_id, '', 'new', false);
    insert into register_items (project_id, kind, code, sort) values (v_project_id, 'milestone', 'IP', 0);
    insert into register_items (project_id, kind, code, sort) values (v_project_id, 'decision', 'P', 0);
  end loop;

  insert into priorities (program_id, position, body)
  select v_program_id, p, '' from generate_series(0, 4) as p;
end $$;
