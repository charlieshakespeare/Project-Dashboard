-- ============================================================
--  XBURO Program Review Dashboard — Supabase schema
--  Run top-to-bottom in the Supabase SQL editor.
--  Auth: assumes Supabase Auth (auth.users, auth.uid()).
-- ============================================================

-- ---------- 1. Enums ----------
create type health_status as enum ('green', 'amber', 'red');
create type trend_dir     as enum ('up', 'flat', 'down');
create type action_status as enum ('new', 'carried');          -- 'closed' is the `closed` boolean below
create type item_kind     as enum ('milestone', 'decision');
create type item_code     as enum ('P','C','IP','A','R','V','PA');  -- XBURO register status codes
create type member_role   as enum ('lead', 'pm');

-- ---------- 2. Tables ----------
create table programs (
  id            uuid primary key default gen_random_uuid(),
  name          text not null default 'WDRC Program of Works',
  week_ending   date,
  rev           int  not null default 1,
  -- store Supabase Storage public URLs in production (a `logos` bucket); data URLs work for a prototype
  logo_consultant_url text,
  logo_client_url     text,
  created_by    uuid references auth.users (id) default auth.uid(),
  created_at    timestamptz not null default now()
);

create table program_members (
  program_id uuid not null references programs (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       member_role not null default 'pm',
  primary key (program_id, user_id)
);

create table projects (
  id              uuid primary key default gen_random_uuid(),
  program_id      uuid not null references programs (id) on delete cascade,
  pm_id           uuid references auth.users (id),     -- the PM allowed to edit this project
  sort            int  not null default 0,
  name            text not null default 'Untitled',
  phase           text,
  health          health_status not null default 'green',
  trend           trend_dir     not null default 'flat',
  variance        text,           -- "On program" / "2 wks behind"
  next_milestone  text,
  next_date       text,
  contract_status text,
  budget_stage1   text,
  budget_stage2   text,
  commitments     text,
  payments        text,
  start_date      text,
  pc_date         text,
  top_risk        text,
  extra           jsonb not null default '{}'::jsonb,  -- exec-summary fields; keeps the format flexible
  updated_at      timestamptz not null default now()
);
create index on projects (program_id);

create table actions (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects (id) on delete cascade,
  body        text,
  owner       text,
  due         text,
  status      action_status not null default 'new',
  closed      boolean not null default false,
  created_at  timestamptz not null default now()
);
create index on actions (project_id);

create table register_items (   -- milestones + key decisions (XBURO top-5 lists)
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects (id) on delete cascade,
  kind        item_kind not null,
  name        text,
  date        text,
  code        item_code not null default 'P',
  sort        int not null default 0
);
create index on register_items (project_id);

create table priorities (
  id          uuid primary key default gen_random_uuid(),
  program_id  uuid not null references programs (id) on delete cascade,
  position    int not null,
  body        text,
  unique (program_id, position)
);

-- ---------- 3. Membership helper functions ----------
create or replace function is_program_member(p_program uuid)
returns boolean language sql security definer stable as $$
  select exists (
    select 1 from program_members m
    where m.program_id = p_program and m.user_id = auth.uid()
  );
$$;

create or replace function is_program_lead(p_program uuid)
returns boolean language sql security definer stable as $$
  select exists (
    select 1 from program_members m
    where m.program_id = p_program and m.user_id = auth.uid() and m.role = 'lead'
  );
$$;

-- can the current user edit this project? lead of the program, or the project's PM
create or replace function can_edit_project(p_project uuid)
returns boolean language sql security definer stable as $$
  select exists (
    select 1 from projects pr
    where pr.id = p_project
      and ( pr.pm_id = auth.uid() or is_program_lead(pr.program_id) )
  );
$$;

-- ---------- 4. Roll to next week (atomic) ----------
-- Carries open actions forward (new -> carried), drops closed ones, bumps the revision.
create or replace function roll_program_week(p_program uuid)
returns programs language plpgsql security definer as $$
declare result programs;
begin
  if not is_program_lead(p_program) then
    raise exception 'Only a program lead can roll the week';
  end if;

  delete from actions a using projects pr
   where a.project_id = pr.id and pr.program_id = p_program and a.closed = true;

  update actions a set status = 'carried'
    from projects pr
   where a.project_id = pr.id and pr.program_id = p_program and a.status = 'new';

  update programs
     set rev = rev + 1, week_ending = coalesce(week_ending, current_date) + 7
   where id = p_program
   returning * into result;

  return result;
end;
$$;

-- ---------- 5. Row Level Security ----------
alter table programs        enable row level security;
alter table program_members enable row level security;
alter table projects        enable row level security;
alter table actions         enable row level security;
alter table register_items  enable row level security;
alter table priorities      enable row level security;

-- programs: members read; leads update; creator inserts
create policy program_read   on programs for select using (is_program_member(id));
create policy program_update on programs for update using (is_program_lead(id));
create policy program_insert on programs for insert with check (created_by = auth.uid());

-- members: a member can see the roster; only leads change it
create policy members_read   on program_members for select using (is_program_member(program_id));
create policy members_write  on program_members for all
  using (is_program_lead(program_id)) with check (is_program_lead(program_id));

-- projects: members read the whole program; lead or the project's PM edits
create policy projects_read  on projects for select using (is_program_member(program_id));
create policy projects_write on projects for all
  using ( pm_id = auth.uid() or is_program_lead(program_id) )
  with check ( pm_id = auth.uid() or is_program_lead(program_id) );

-- actions / register_items / priorities: read if program member, write per project (or program for priorities)
create policy actions_read  on actions for select
  using ( exists (select 1 from projects pr where pr.id = project_id and is_program_member(pr.program_id)) );
create policy actions_write on actions for all
  using ( can_edit_project(project_id) ) with check ( can_edit_project(project_id) );

create policy items_read  on register_items for select
  using ( exists (select 1 from projects pr where pr.id = project_id and is_program_member(pr.program_id)) );
create policy items_write on register_items for all
  using ( can_edit_project(project_id) ) with check ( can_edit_project(project_id) );

create policy priorities_read  on priorities for select using (is_program_member(program_id));
create policy priorities_write on priorities for all
  using (is_program_lead(program_id)) with check (is_program_lead(program_id));

-- ---------- 6. Call the roll function from the client ----------
--   const { data, error } = await supabase.rpc('roll_program_week', { p_program: programId });
