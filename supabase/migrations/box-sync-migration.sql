-- ============================================================
--  Box folder sync — Stage 1 migration  (corrected)
--  Additive + idempotent. Run top-to-bottom in the Supabase SQL editor.
--
--  Adds:
--    projects.project_type   (MEP | PM | Super | Expert, nullable)
--    projects.active         (soft-delete flag; archived folders flip this)
--    projects.box_folder_id  (stable Box folder ID — the sync key)
--    programs.open_to_org    (read visible to every signed-in user)
--    programs.sync_type      (which Box type this program collects)
--  Opens read access for open_to_org programs (leaves client programs gated).
--  Seeds the four internal type-programs with you as lead.
--  Does NOT change any write gate.
-- ============================================================

-- ---------- 1. New columns ----------
alter table public.projects
  add column if not exists project_type  text,
  add column if not exists active        boolean not null default true,
  add column if not exists box_folder_id text;

alter table public.projects drop constraint if exists projects_project_type_chk;
alter table public.projects
  add constraint projects_project_type_chk
  check (project_type is null or project_type in ('MEP','PM','Super','Expert'));

-- One project per Box folder; manual projects (null) are exempt from the constraint
create unique index if not exists projects_box_folder_id_key
  on public.projects (box_folder_id)
  where box_folder_id is not null;

alter table public.programs
  add column if not exists open_to_org boolean not null default false,
  add column if not exists sync_type   text;

alter table public.programs drop constraint if exists programs_sync_type_chk;
alter table public.programs
  add constraint programs_sync_type_chk
  check (sync_type is null or sync_type in ('MEP','PM','Super','Expert'));

-- ---------- 2. Extend read access to honour open_to_org ----------
-- can_view_project gains an "or the program is open to the org" branch.
-- Preserves the lead / pm / editor gates for everything else (WDRC, MNH).
create or replace function public.can_view_project(p_project uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from projects pr
    where pr.id = p_project
      and ( pr.pm_id = auth.uid()
            or is_program_lead(pr.program_id)
            or exists ( select 1 from project_editors pe
                        where pe.project_id = pr.id
                          and pe.user_id = auth.uid() )
            or exists ( select 1 from programs pg
                        where pg.id = pr.program_id
                          and pg.open_to_org ) )
  );
$$;

-- The programs SELECT policy must also let a non-member read an open program's
-- shell. Its NAME is not assumed here — we find the SELECT policy on programs,
-- keep its existing USING clause exactly, and OR open_to_org onto it. Targets
-- only the SELECT policy, so no write gate is touched. Skips itself if already
-- applied. (Share-link path is get_shared_program and is unaffected.)
do $$
declare
  v_pol  text;
  v_qual text;
begin
  select policyname, qual
    into v_pol, v_qual
  from   pg_policies
  where  schemaname = 'public'
    and  tablename  = 'programs'
    and  cmd        = 'SELECT'
  limit  1;

  if v_pol is null then
    raise exception
      'No SELECT policy found on public.programs — paste its policies so the right one can be amended.';
  end if;

  if position('open_to_org' in coalesce(v_qual, '')) = 0 then
    execute format(
      'alter policy %I on public.programs using ((%s) or open_to_org)',
      v_pol, v_qual);
    raise notice 'Amended programs SELECT policy "%" to include open_to_org.', v_pol;
  else
    raise notice 'programs SELECT policy "%" already includes open_to_org — skipped.', v_pol;
  end if;
end $$;

-- projects_read / actions_read / items_read / editors_read already route
-- through can_view_project, so they inherit the open branch automatically.

-- ---------- 3. Seed the four internal type-programs ----------
do $$
declare
  v_uid uuid;
  t     record;
  v_pid uuid;
begin
  select id into v_uid
  from   auth.users
  where  lower(email) = lower('lachlan.isles@xburo.com')
  limit  1;

  if v_uid is null then
    raise exception 'No account for lachlan.isles@xburo.com yet — sign in once, then re-run.';
  end if;

  for t in
    select * from (values
      ('MEP',    'MEP Projects'),
      ('PM',     'PM Projects'),
      ('Super',  'Superintendent Projects'),
      ('Expert', 'Expert Witness Projects')
    ) as x(sync_type, name)
  loop
    select id into v_pid from public.programs where sync_type = t.sync_type limit 1;

    if v_pid is null then
      insert into public.programs (name, rev, open_to_org, sync_type, created_by)
      values (t.name, 1, true, t.sync_type, v_uid)
      returning id into v_pid;
    end if;

    insert into public.program_members (program_id, user_id, role)
    values (v_pid, v_uid, 'lead')
    on conflict do nothing;
  end loop;

  raise notice 'Four type-programs ensured, open_to_org = true, you seated as lead.';
end $$;