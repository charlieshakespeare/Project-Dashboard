-- ============================================================
--  Team admin RPCs — let a program lead manage program_members and
--  projects.pm_id from inside the app, by email, instead of hand-editing
--  tables in the Supabase dashboard.
--  Run once in the Supabase SQL editor (after schema.sql).
-- ============================================================

-- Add (or change the role of) a member by email. Requires the person to have
-- already signed in at least once — that's what creates their auth.users row.
create or replace function add_program_member(p_program uuid, p_email text, p_role member_role)
returns table (user_id uuid, email text, role member_role)
language plpgsql security definer as $$
declare
  v_user_id uuid;
begin
  if not is_program_lead(p_program) then
    raise exception 'Only a program lead can add members';
  end if;

  select id into v_user_id from auth.users where lower(auth.users.email) = lower(p_email);
  if v_user_id is null then
    raise exception 'No account for that email yet — ask them to sign in once with Microsoft, then add them.';
  end if;

  insert into program_members (program_id, user_id, role)
  values (p_program, v_user_id, p_role)
  on conflict (program_id, user_id) do update set role = excluded.role;

  return query select v_user_id, p_email, p_role;
end;
$$;

-- Any program member can see the roster (read-only for non-leads — the UI
-- decides who gets the add/remove/assign controls, not this function).
create or replace function list_program_members(p_program uuid)
returns table (user_id uuid, email text, role member_role)
language plpgsql security definer stable as $$
begin
  if not is_program_member(p_program) then
    raise exception 'Not a member of this program';
  end if;

  return query
    select m.user_id, u.email, m.role
    from program_members m
    join auth.users u on u.id = m.user_id
    where m.program_id = p_program
    order by m.role, u.email;
end;
$$;

-- Removing the last lead would lock everyone else out of admin actions, so block it.
create or replace function remove_program_member(p_program uuid, p_user uuid)
returns void
language plpgsql security definer as $$
declare
  v_lead_count int;
begin
  if not is_program_lead(p_program) then
    raise exception 'Only a program lead can remove members';
  end if;

  select count(*) into v_lead_count from program_members where program_id = p_program and role = 'lead';
  if v_lead_count <= 1 and exists (
    select 1 from program_members where program_id = p_program and user_id = p_user and role = 'lead'
  ) then
    raise exception 'Can''t remove the last remaining lead';
  end if;

  delete from program_members where program_id = p_program and user_id = p_user;
end;
$$;

-- Sets (or, with p_user = null, clears) the PM for a project. This is what
-- actually grants edit access to that project — program_members only grants visibility.
create or replace function set_project_pm(p_project uuid, p_user uuid)
returns void
language plpgsql security definer as $$
declare
  v_program uuid;
begin
  select program_id into v_program from projects where id = p_project;
  if v_program is null then
    raise exception 'Project not found';
  end if;
  if not is_program_lead(v_program) then
    raise exception 'Only a program lead can assign a project PM';
  end if;
  if p_user is not null and not exists (
    select 1 from program_members where program_id = v_program and user_id = p_user
  ) then
    raise exception 'That user is not a member of this program yet';
  end if;

  update projects set pm_id = p_user where id = p_project;
end;
$$;
