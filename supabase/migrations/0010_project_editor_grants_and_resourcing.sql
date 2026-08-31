-- ============================================================
--  Two changes for project-scoped edit-permission management from the Team
--  tab, per the "manage edit permissions from the Team tab" task:
--
--  1. add_project_editor/remove_project_editor currently only let a
--     *program lead* grant/revoke — that's hardcoded inside the functions,
--     not just RLS. This widens the check to can_edit_project(p_project),
--     which already means "program lead OR an existing editor of this
--     project" (defined in 0006_project_editors.sql). Also brings the RLS
--     policy in line, since it currently still says program-lead-only,
--     which the RPCs (being security definer) don't actually enforce
--     against direct table access anyway.
--
--  2. project_editors gets discipline/allocation_pct columns (it had
--     neither), threaded through add/list. allocation_pct is nullable
--     with no default, per "leave it null rather than defaulting to a
--     number" — the 0-100 check constraint is my addition, not something
--     explicitly requested; drop it if you don't want it enforced.
--
--  Also adds the last-editor guard remove_project_editor was missing
--  (remove_program_member already has the equivalent for leads). Worth
--  flagging: this wasn't strictly a safety gap before, since
--  can_edit_project is an OR — a project with zero editors was always
--  still editable by any program lead. It's still a reasonable guard
--  against an easy mistake now that non-lead editors can remove editors.
--
--  Run once in the Supabase SQL editor (after 0006_project_editors.sql).
-- ============================================================

alter table project_editors add column if not exists discipline text;
alter table project_editors add column if not exists allocation_pct numeric
  check (allocation_pct is null or (allocation_pct >= 0 and allocation_pct <= 100));

drop policy if exists editors_write on project_editors;
create policy editors_write on project_editors for all
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop function if exists add_project_editor(uuid, text);
drop function if exists add_project_editor(uuid, text, text, numeric);
create function add_project_editor(p_project uuid, p_email text, p_discipline text default null, p_allocation_pct numeric default null)
returns table (user_id uuid, email text, discipline text, allocation_pct numeric)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_uid uuid; v_program uuid;
begin
  select program_id into v_program from public.projects where id = p_project;
  if not public.can_edit_project(p_project) then
    raise exception 'You need to be an editor on this project to change permissions'; end if;
  select u.id into v_uid from auth.users u
    where lower(u.email) = lower(trim(p_email)) limit 1;
  if v_uid is null then
    raise exception 'No account for % yet. Ask them to sign in once first.', p_email; end if;
  if not exists (select 1 from public.program_members
                 where program_id = v_program and user_id = v_uid) then
    raise exception 'That user must be a program member first'; end if;
  insert into public.project_editors (project_id, user_id, discipline, allocation_pct)
    values (p_project, v_uid, p_discipline, p_allocation_pct)
    on conflict (project_id, user_id) do nothing;
  return query select e.user_id,
                      (select u.email::text from auth.users u where u.id = e.user_id),
                      e.discipline, e.allocation_pct
               from public.project_editors e
               where e.project_id = p_project and e.user_id = v_uid;
end; $$;

drop function if exists remove_project_editor(uuid, uuid);
create function remove_project_editor(p_project uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_editor_count int;
begin
  if not public.can_edit_project(p_project) then
    raise exception 'You need to be an editor on this project to change permissions'; end if;

  select count(*) into v_editor_count from public.project_editors where project_id = p_project;
  if v_editor_count <= 1 and exists (
    select 1 from public.project_editors where project_id = p_project and user_id = p_user
  ) then
    raise exception 'Can''t remove the last editor on this project'; end if;

  delete from public.project_editors where project_id = p_project and user_id = p_user;
end; $$;

drop function if exists list_project_editors(uuid);
create function list_project_editors(p_project uuid)
returns table (user_id uuid, email text, discipline text, allocation_pct numeric)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_program_member((select program_id from public.projects where id = p_project)) then
    raise exception 'Not a member of this program'; end if;
  return query select e.user_id, u.email::text, e.discipline, e.allocation_pct
               from public.project_editors e join auth.users u on u.id = e.user_id
               where e.project_id = p_project order by u.email;
end; $$;

grant execute on function add_project_editor(uuid, text, text, numeric) to authenticated;
grant execute on function remove_project_editor(uuid, uuid)             to authenticated;
grant execute on function list_project_editors(uuid)                    to authenticated;
notify pgrst, 'reload schema';
