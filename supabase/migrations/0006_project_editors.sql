-- ============================================================
--  Multiple editors per project: replaces the single projects.pm_id
--  edit-rights check with a project_editors join table.
--  Run once in the Supabase SQL editor (after schema.sql and the prior
--  migrations). Does not change any other policy.
--
--  projects.pm_id is left in place (not dropped) but is no longer read
--  by can_edit_project() — the client also stops calling set_project_pm.
-- ============================================================

create table if not exists project_editors (
  project_id uuid not null references projects(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  primary key (project_id, user_id)
);
alter table project_editors enable row level security;

drop policy if exists editors_read  on project_editors;
drop policy if exists editors_write on project_editors;
create policy editors_read on project_editors for select using (
  exists (select 1 from projects pr where pr.id = project_id and is_program_member(pr.program_id)));
create policy editors_write on project_editors for all using (
  exists (select 1 from projects pr where pr.id = project_id and is_program_lead(pr.program_id)))
  with check (
  exists (select 1 from projects pr where pr.id = project_id and is_program_lead(pr.program_id)));

-- carry over existing single-PM assignments
insert into project_editors (project_id, user_id)
  select id, pm_id from projects where pm_id is not null
  on conflict do nothing;

-- edit rights = a program lead OR anyone in the editors list
create or replace function can_edit_project(p_project uuid)
returns boolean language sql security definer stable set search_path = '' as $$
  select exists (select 1 from public.projects pr
                 where pr.id = p_project and public.is_program_lead(pr.program_id))
      or exists (select 1 from public.project_editors e
                 where e.project_id = p_project and e.user_id = auth.uid());
$$;

-- add an editor by email (lead-gated). must already be a program member.
drop function if exists add_project_editor(uuid, text);
create function add_project_editor(p_project uuid, p_email text)
returns table (user_id uuid, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_uid uuid; v_program uuid;
begin
  select program_id into v_program from public.projects where id = p_project;
  if not public.is_program_lead(v_program) then
    raise exception 'Only a program lead can assign editors'; end if;
  select u.id into v_uid from auth.users u
    where lower(u.email) = lower(trim(p_email)) limit 1;
  if v_uid is null then
    raise exception 'No account for % yet. Ask them to sign in once first.', p_email; end if;
  if not exists (select 1 from public.program_members
                 where program_id = v_program and user_id = v_uid) then
    raise exception 'That user must be a program member first'; end if;
  insert into public.project_editors (project_id, user_id)
    values (p_project, v_uid) on conflict do nothing;
  return query select e.user_id,
                      (select u.email::text from auth.users u where u.id = e.user_id)
               from public.project_editors e
               where e.project_id = p_project and e.user_id = v_uid;
end; $$;

drop function if exists remove_project_editor(uuid, uuid);
create function remove_project_editor(p_project uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_program uuid;
begin
  select program_id into v_program from public.projects where id = p_project;
  if not public.is_program_lead(v_program) then
    raise exception 'Only a program lead can remove editors'; end if;
  delete from public.project_editors where project_id = p_project and user_id = p_user;
end; $$;

drop function if exists list_project_editors(uuid);
create function list_project_editors(p_project uuid)
returns table (user_id uuid, email text) language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_program_member((select program_id from public.projects where id = p_project)) then
    raise exception 'Not a member of this program'; end if;
  return query select e.user_id, u.email::text
               from public.project_editors e join auth.users u on u.id = e.user_id
               where e.project_id = p_project order by u.email;
end; $$;

grant execute on function add_project_editor(uuid, text)    to authenticated;
grant execute on function remove_project_editor(uuid, uuid) to authenticated;
grant execute on function list_project_editors(uuid)        to authenticated;
notify pgrst, 'reload schema';
