-- ============================================================
--  Point-in-time dump of LIVE Supabase schema state, captured 2026-10-06.
--
--  Taken because the following migrations were run directly against the
--  Supabase SQL editor and were NEVER committed to this repo:
--    - box-sync-migration.sql
--    - access_approval_migration.sql
--    - invite_email_migration.sql
--    - external_password_access_migration.sql
--  As a result, schema.sql + program_home_migration.sql + everything under
--  supabase/migrations/ no longer fully describes the live database. This
--  file is a snapshot of actual live state (query output, not hand-written
--  DDL) so the gap is visible and diffable, rather than silently guessed at.
--
--  THIS CAPTURE IS PARTIAL. Two of the four source queries were cut short
--  by a paste-size limit when transcribing results into this file:
--
--  1. Columns (information_schema.columns): cuts off partway through
--     `register_items`. Missing entirely: the rest of register_items,
--     sample_builder_imports, sample_discrepancies, sample_items,
--     sample_lead_times, sample_settings, user_invites. (These tables are
--     known to exist — see their constraints in section 3 below — but
--     their full column lists are not captured here.)
--
--  4. Function definitions (pg_proc / pg_get_functiondef): only 9 of an
--     estimated 20-30 public functions were captured (whichever were
--     fetched before hitting the limit, plus a few fetched afterward by
--     name on request). The rest — e.g. approve_user, reject_user,
--     upsert_invite, list_invites, create/reset password-account helpers,
--     roll_program_week, get_shared_program, set_program_share,
--     rotate_program_share_token, set_app_admin, and others — are not
--     captured here at all.
--
--  Sections 2 (RLS policies) and 3 (constraints) appear complete — both
--  ended on a natural last-alphabetical row rather than a mid-token cut.
--
--  To fill the gaps, re-run in the Supabase SQL editor:
--    select table_name, column_name, data_type, is_nullable, column_default
--    from information_schema.columns where table_schema='public'
--      and table_name >= 'register_items'
--    order by table_name, ordinal_position;
--
--    select p.proname, pg_get_functiondef(p.oid)
--    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' order by p.proname;
-- ============================================================


-- ============================================================
-- 1. COLUMNS — information_schema.columns, table_schema='public'
--    PARTIAL — see note above. Faithful transcription of query output below,
--    not hand-written.
-- ============================================================
--
-- table_name            | column_name          | data_type                 | is_nullable | column_default
-- ----------------------+-----------------------+---------------------------+-------------+--------------------------------
-- action_notifications  | id                    | uuid                      | NO          | gen_random_uuid()
-- action_notifications  | action_id             | uuid                      | NO          | null
-- action_notifications  | user_id               | uuid                      | YES         | null
-- action_notifications  | threshold             | integer                   | NO          | null
-- action_notifications  | due_date              | date                      | NO          | null
-- action_notifications  | sent_at               | timestamp with time zone  | NO          | now()
-- action_notifications  | recipient_kind        | text                      | NO          | 'user'::text
-- action_notifications  | recipient_id          | uuid                      | NO          | null
-- actions               | id                    | uuid                      | NO          | gen_random_uuid()
-- actions               | project_id            | uuid                      | NO          | null
-- actions               | body                  | text                      | YES         | null
-- actions               | owner                 | text                      | YES         | null
-- actions               | due                   | text                      | YES         | null
-- actions               | status                | USER-DEFINED              | NO          | 'new'::action_status
-- actions               | closed                | boolean                   | NO          | false
-- actions               | created_at            | timestamp with time zone  | NO          | now()
-- actions               | due_date              | date                      | YES         | null
-- actions               | assignee_id           | uuid                      | YES         | null
-- actions               | external_note         | text                      | YES         | null
-- app_users             | user_id               | uuid                      | NO          | null
-- app_users             | email                 | text                      | YES         | null
-- app_users             | status                | text                      | NO          | 'pending'::text
-- app_users             | is_admin              | boolean                   | NO          | false
-- app_users             | approval_source       | text                      | YES         | null
-- app_users             | requested_at          | timestamp with time zone  | NO          | now()
-- app_users             | decided_by            | uuid                      | YES         | null
-- app_users             | decided_at            | timestamp with time zone  | YES         | null
-- app_users             | decision_note         | text                      | YES         | null
-- app_users             | must_change_password  | boolean                   | NO          | false
-- auto_approve_domains  | domain                | text                      | NO          | null
-- auto_approve_domains  | created_by            | uuid                      | YES         | null
-- auto_approve_domains  | created_at            | timestamp with time zone  | NO          | now()
-- contacts              | id                    | uuid                      | NO          | gen_random_uuid()
-- contacts              | name                  | text                      | NO          | null
-- contacts              | email                 | text                      | YES         | null
-- contacts              | organisation          | text                      | YES         | null
-- contacts              | is_external           | boolean                   | NO          | true
-- contacts              | receives_reminders    | boolean                   | NO          | false
-- contacts              | user_id               | uuid                      | YES         | null
-- contacts              | created_at            | timestamp with time zone  | NO          | now()
-- priorities            | id                    | uuid                      | NO          | gen_random_uuid()
-- priorities            | program_id            | uuid                      | NO          | null
-- priorities            | position              | integer                   | NO          | null
-- priorities            | body                  | text                      | YES         | null
-- program_members       | program_id            | uuid                      | NO          | null
-- program_members       | user_id               | uuid                      | NO          | null
-- program_members       | role                  | USER-DEFINED              | NO          | 'pm'::member_role
-- programs              | id                    | uuid                      | NO          | gen_random_uuid()
-- programs              | name                  | text                      | NO          | 'WDRC Program of Works'::text
-- programs              | week_ending           | date                      | YES         | null
-- programs              | rev                   | integer                   | NO          | 1
-- programs              | logo_consultant_url   | text                      | YES         | null
-- programs              | logo_client_url       | text                      | YES         | null
-- programs              | created_by            | uuid                      | YES         | auth.uid()
-- programs              | created_at            | timestamp with time zone  | NO          | now()
-- programs              | since_met             | text                      | YES         | null
-- programs              | since_slipped         | text                      | YES         | null
-- programs              | since_risks           | text                      | YES         | null
-- programs              | share_token           | text                      | YES         | null
-- programs              | share_enabled         | boolean                   | NO          | false
-- programs              | show_resourcing       | boolean                   | NO          | false
-- programs              | allow_tbc_value       | boolean                   | NO          | false
-- programs              | open_to_org           | boolean                   | NO          | false
-- programs              | sync_type             | text                      | YES         | null
-- project_editors       | project_id            | uuid                      | NO          | null
-- project_editors       | user_id               | uuid                      | NO          | null
-- project_editors       | discipline            | text                      | YES         | null
-- project_editors       | allocation_pct        | numeric                   | YES         | null
-- projects              | id                    | uuid                      | NO          | gen_random_uuid()
-- projects              | program_id            | uuid                      | NO          | null
-- projects              | pm_id                 | uuid                      | YES         | null
-- projects              | sort                  | integer                   | NO          | 0
-- projects              | name                  | text                      | NO          | 'Untitled'::text
-- projects              | phase                 | text                      | YES         | null
-- projects              | health                | USER-DEFINED              | NO          | 'green'::health_status
-- projects              | trend                 | USER-DEFINED              | NO          | 'flat'::trend_dir
-- projects              | variance              | text                      | YES         | null
-- projects              | next_milestone        | text                      | YES         | null
-- projects              | next_date             | text                      | YES         | null
-- projects              | contract_status       | text                      | YES         | null
-- projects              | budget_stage1         | text                      | YES         | null
-- projects              | budget_stage2         | text                      | YES         | null
-- projects              | commitments           | text                      | YES         | null
-- projects              | payments              | text                      | YES         | null
-- projects              | start_date            | text                      | YES         | null
-- projects              | pc_date               | text                      | YES         | null
-- projects              | top_risk              | text                      | YES         | null
-- projects              | extra                 | jsonb                     | NO          | '{}'::jsonb
-- projects              | updated_at            | timestamp with time zone  | NO          | now()
-- projects              | design_status         | text                      | YES         | null
-- projects              | budget_amount         | numeric                   | YES         | null
-- projects              | budget_health         | USER-DEFINED              | NO          | 'green'::health_status
-- projects              | risk_health           | USER-DEFINED              | NO          | 'green'::health_status
-- projects              | contract_type         | text                      | YES         | null
-- projects              | project_type          | text                      | YES         | null
-- projects              | active                | boolean                   | NO          | true
-- projects              | box_folder_id         | text                      | YES         | null
-- register_items        | id                    | uuid                      | NO          | gen_random_uuid()
-- register_items        | project_id            | uuid                      | NO          | null
-- register_items        | kind                  | USER-DEFINED              | NO          | null
-- -- CAPTURE CUT OFF HERE. register_items also has (per schema.sql): name,
-- -- date, code, sort — not reconfirmed live. sample_builder_imports,
-- -- sample_discrepancies, sample_items, sample_lead_times, sample_settings,
-- -- user_invites columns are NOT captured at all (tables confirmed to exist
-- -- only via section 3's constraints below).


-- ============================================================
-- 2. RLS POLICIES — pg_policies, schemaname='public'
--    Appears complete (ended on a natural last-alphabetical row).
-- ============================================================
--
-- tablename              | policyname                 | cmd    | permissive | roles           | qual                                                                                  | with_check
-- -----------------------+-----------------------------+--------+------------+-----------------+----------------------------------------------------------------------------------------+-----------------------------------------------------------------------------------------
-- actions                | actions_read               | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
-- actions                | actions_write              | ALL    | PERMISSIVE | {public}        | can_edit_project(project_id)                                                          | can_edit_project(project_id)
-- contacts               | contacts_read              | SELECT | PERMISSIVE | {authenticated} | true                                                                                  | null
-- contacts               | contacts_write             | ALL    | PERMISSIVE | {authenticated} | true                                                                                  | true
-- priorities             | priorities_read            | SELECT | PERMISSIVE | {public}        | is_program_member(program_id)                                                         | null
-- priorities             | priorities_write           | ALL    | PERMISSIVE | {public}        | is_program_lead(program_id)                                                           | is_program_lead(program_id)
-- program_members        | members_read               | SELECT | PERMISSIVE | {public}        | is_program_member(program_id)                                                         | null
-- program_members        | members_write              | ALL    | PERMISSIVE | {public}        | is_program_lead(program_id)                                                           | is_program_lead(program_id)
-- programs               | program_insert             | INSERT | PERMISSIVE | {public}        | null                                                                                  | (created_by = auth.uid())
-- programs               | program_read               | SELECT | PERMISSIVE | {public}        | (is_program_member(id) OR open_to_org)                                               | null
-- programs               | program_update             | UPDATE | PERMISSIVE | {public}        | is_program_lead(id)                                                                   | null
-- project_editors        | editors_read               | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
-- project_editors        | editors_write              | ALL    | PERMISSIVE | {public}        | can_edit_project(project_id)                                                          | can_edit_project(project_id)
-- projects               | projects_read              | SELECT | PERMISSIVE | {public}        | can_view_project(id)                                                                  | null
-- projects               | projects_write             | ALL    | PERMISSIVE | {public}        | ((pm_id = auth.uid()) OR is_program_lead(program_id))                                | ((pm_id = auth.uid()) OR is_program_lead(program_id))
-- register_items         | items_read                 | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
-- register_items         | items_write                | ALL    | PERMISSIVE | {public}        | can_edit_project(project_id)                                                          | can_edit_project(project_id)
-- sample_builder_imports | sample_imports_read        | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
-- sample_discrepancies   | sample_discrepancies_read  | SELECT | PERMISSIVE | {public}        | (EXISTS (SELECT 1 FROM sample_items i WHERE ((i.id = sample_discrepancies.item_id) AND can_view_project(i.project_id)))) | null
-- sample_discrepancies   | sample_discrepancies_write | ALL    | PERMISSIVE | {public}        | (EXISTS (SELECT 1 FROM sample_items i WHERE ((i.id = sample_discrepancies.item_id) AND can_view_project(i.project_id)))) | (EXISTS (SELECT 1 FROM sample_items i WHERE ((i.id = sample_discrepancies.item_id) AND can_view_project(i.project_id))))
-- sample_items           | sample_items_read          | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
-- sample_items           | sample_items_write         | ALL    | PERMISSIVE | {public}        | (EXISTS (SELECT 1 FROM project_editors e WHERE ((e.project_id = sample_items.project_id) AND (e.user_id = auth.uid())))) | (EXISTS (SELECT 1 FROM project_editors e WHERE ((e.project_id = sample_items.project_id) AND (e.user_id = auth.uid()))))
-- sample_lead_times      | sample_lead_times_read     | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
-- sample_settings        | sample_settings_read       | SELECT | PERMISSIVE | {public}        | can_view_project(project_id)                                                          | null
--
-- Note: no policies at all appear for action_notifications, app_users,
-- auto_approve_domains, or user_invites — either RLS is disabled on those
-- tables, access is service-role/RPC-only, or policies exist but weren't
-- captured. Not independently confirmed which.


-- ============================================================
-- 3. CONSTRAINTS — pg_constraint, connamespace='public'
--    Appears complete (ended on a natural last-alphabetical row).
-- ============================================================
--
-- table_name             | conname                                | definition
-- -----------------------+-----------------------------------------+------------------------------------------------------------------------------
-- action_notifications   | action_notifications_action_id_fkey    | FOREIGN KEY (action_id) REFERENCES actions(id) ON DELETE CASCADE
-- action_notifications   | action_notifications_pkey              | PRIMARY KEY (id)
-- action_notifications   | action_notifications_user_id_fkey      | FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
-- actions                | actions_assignee_id_fkey               | FOREIGN KEY (assignee_id) REFERENCES contacts(id) ON DELETE SET NULL
-- actions                | actions_pkey                           | PRIMARY KEY (id)
-- actions                | actions_project_id_fkey                | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- app_users               | app_users_approval_source_check        | CHECK ((approval_source = ANY (ARRAY['backfill'::text, 'invite'::text, 'domain'::text, 'manual'::text])))
-- app_users               | app_users_decided_by_fkey              | FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL
-- app_users               | app_users_pkey                         | PRIMARY KEY (user_id)
-- app_users               | app_users_status_check                 | CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
-- app_users               | app_users_user_id_fkey                 | FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
-- auto_approve_domains    | auto_approve_domains_created_by_fkey   | FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
-- auto_approve_domains    | auto_approve_domains_domain_check      | CHECK (((domain = lower(TRIM(BOTH FROM domain))) AND (domain !~~ '@%'::text) AND (domain ~~ '%.%'::text)))
-- auto_approve_domains    | auto_approve_domains_pkey              | PRIMARY KEY (domain)
-- contacts                | contacts_pkey                          | PRIMARY KEY (id)
-- contacts                | contacts_user_id_fkey                  | FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL
-- priorities              | priorities_pkey                        | PRIMARY KEY (id)
-- priorities              | priorities_program_id_fkey             | FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
-- priorities              | priorities_program_id_position_key     | UNIQUE (program_id, "position")
-- program_members         | program_members_pkey                   | PRIMARY KEY (program_id, user_id)
-- program_members         | program_members_program_id_fkey        | FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
-- program_members         | program_members_user_id_fkey           | FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
-- programs                | programs_created_by_fkey               | FOREIGN KEY (created_by) REFERENCES auth.users(id)
-- programs                | programs_pkey                          | PRIMARY KEY (id)
-- programs                | programs_share_token_key               | UNIQUE (share_token)
-- programs                | programs_sync_type_chk                 | CHECK (((sync_type IS NULL) OR (sync_type = ANY (ARRAY['MEP'::text, 'PM'::text, 'Super'::text, 'Expert'::text]))))
-- project_editors         | project_editors_alloc_chk              | CHECK (((allocation_pct IS NULL) OR ((allocation_pct >= (0)::numeric) AND (allocation_pct <= (100)::numeric))))
-- project_editors         | project_editors_pkey                   | PRIMARY KEY (project_id, user_id)
-- project_editors         | project_editors_project_id_fkey        | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- project_editors         | project_editors_user_id_fkey           | FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
-- projects                | projects_pkey                          | PRIMARY KEY (id)
-- projects                | projects_pm_id_fkey                    | FOREIGN KEY (pm_id) REFERENCES auth.users(id)
-- projects                | projects_program_id_fkey               | FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
-- projects                | projects_project_type_chk              | CHECK (((project_type IS NULL) OR (project_type = ANY (ARRAY['MEP'::text, 'PM'::text, 'Super'::text, 'Expert'::text]))))
-- register_items          | register_items_pkey                    | PRIMARY KEY (id)
-- register_items          | register_items_project_id_fkey         | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- sample_builder_imports  | sample_builder_imports_pkey            | PRIMARY KEY (id)
-- sample_builder_imports  | sample_builder_imports_project_id_fkey | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- sample_discrepancies    | sample_disc_status_chk                 | CHECK ((status = ANY (ARRAY['open'::text, 'raised'::text, 'accepted'::text, 'resolved'::text])))
-- sample_discrepancies    | sample_discrepancies_item_id_fkey      | FOREIGN KEY (item_id) REFERENCES sample_items(id) ON DELETE CASCADE
-- sample_discrepancies    | sample_discrepancies_item_id_kind_key  | UNIQUE (item_id, kind)
-- sample_discrepancies    | sample_discrepancies_pkey              | PRIMARY KEY (id)
-- sample_items            | sample_items_last_import_fkey          | FOREIGN KEY (last_builder_import) REFERENCES sample_builder_imports(id) ON DELETE SET NULL
-- sample_items            | sample_items_pkey                      | PRIMARY KEY (id)
-- sample_items            | sample_items_project_id_fkey            | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- sample_items            | sample_items_project_id_ref_key        | UNIQUE (project_id, ref)
-- sample_items            | sample_items_status_chk                | CHECK ((status = ANY (ARRAY['not_submitted'::text, 'submitted'::text, 'approved'::text, 'rejected'::text])))
-- sample_lead_times       | sample_lead_times_pkey                 | PRIMARY KEY (project_id, category)
-- sample_lead_times       | sample_lead_times_project_id_fkey      | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- sample_settings         | sample_settings_pkey                   | PRIMARY KEY (project_id)
-- sample_settings         | sample_settings_project_id_fkey        | FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
-- user_invites            | user_invites_consumed_by_fkey          | FOREIGN KEY (consumed_by) REFERENCES auth.users(id) ON DELETE SET NULL
-- user_invites            | user_invites_created_by_fkey           | FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
-- user_invites            | user_invites_email_check               | CHECK ((email = lower(TRIM(BOTH FROM email))))
-- user_invites            | user_invites_pkey                      | PRIMARY KEY (email)


-- ============================================================
-- 4. FUNCTION DEFINITIONS — pg_proc / pg_get_functiondef, schema='public'
--    PARTIAL — only 9 functions captured (of an estimated 20-30). These are
--    given as real, directly re-runnable SQL (verbatim pg_get_functiondef
--    output), not comments, since that's both faithful and useful as a
--    reference/rollback copy.
-- ============================================================

CREATE OR REPLACE FUNCTION public.add_auto_approve_domain(p_domain text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_app_admin() then raise exception 'Admins only'; end if;
  insert into public.auto_approve_domains (domain, created_by)
  values (lower(trim(both '@ ' from p_domain)), auth.uid())
  on conflict (domain) do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.add_program_member(p_program uuid, p_email text, p_role member_role DEFAULT 'pm'::member_role)
 RETURNS TABLE(user_id uuid, email text, role member_role)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare v_uid uuid;
begin
  if not public.is_program_lead(p_program) then
    raise exception 'Only a program lead can add members';
  end if;

  select u.id into v_uid
  from auth.users u
  where lower(u.email) = lower(trim(p_email))
  limit 1;

  if v_uid is null then
    raise exception 'No account for % yet. Ask them to sign in once with Microsoft, then add them.', p_email;
  end if;

  insert into public.program_members (program_id, user_id, role)
  values (p_program, v_uid, p_role)
  on conflict (program_id, user_id) do update set role = excluded.role;

  return query
    select pm.user_id,
           (select u.email::text from auth.users u where u.id = pm.user_id),
           pm.role
    from public.program_members pm
    where pm.program_id = p_program and pm.user_id = v_uid;
end; $function$;

CREATE OR REPLACE FUNCTION public.add_project_editor(p_project uuid, p_email text, p_discipline text DEFAULT NULL::text, p_allocation_pct numeric DEFAULT NULL::numeric)
 RETURNS TABLE(user_id uuid, email text, discipline text, allocation_pct numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end; $function$;

CREATE OR REPLACE FUNCTION public.admin_list_programs_projects()
 RETURNS TABLE(program_id uuid, program_name text, project_id uuid, project_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if not public.is_app_admin() then raise exception 'Admins only'; end if;
  return query
    select pg.id, pg.name, pr.id, pr.name::text
      from public.programs pg
      left join public.projects pr on pr.program_id = pg.id and pr.active
     order by pg.name, pr.sort, pr.name;
end $function$;

CREATE OR REPLACE FUNCTION public.can_edit_project(p_project uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.projects pr
                 where pr.id = p_project and public.is_program_lead(pr.program_id))
      or exists (select 1 from public.project_editors e
                 where e.project_id = p_project and e.user_id = auth.uid());
$function$;

-- NOTE: unlike every other security-definer function captured here, this one
-- is `SET search_path TO 'public'` rather than `''`. Its body already
-- fully-qualifies nothing (bare table names: projects, project_editors,
-- programs) so it relies on that search_path to resolve them — an
-- inconsistency worth tightening later, not something changed in this
-- read-only capture.
CREATE OR REPLACE FUNCTION public.can_view_project(p_project uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.is_approved_user() and exists (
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
$function$;

CREATE OR REPLACE FUNCTION public.is_program_lead(p_program uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.program_members m
                 where m.program_id = p_program and m.user_id = auth.uid() and m.role = 'lead');
$function$;

CREATE OR REPLACE FUNCTION public.is_program_member(p_program uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.program_members m
                 where m.program_id = p_program and m.user_id = auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.is_approved_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.app_users a
                 where a.user_id = auth.uid() and a.status = 'approved');
$function$;

-- NOT CAPTURED (known to exist from this project's own earlier work, but no
-- live pg_get_functiondef output on file for any of these):
--   approve_user, reject_user, my_access_status, list_access_requests,
--   upsert_invite, list_invites, delete_invite, list_auto_approve_domains,
--   remove_auto_approve_domain, set_app_admin, clear_my_password_flag,
--   list_password_accounts, roll_program_week, get_shared_program,
--   set_program_share, rotate_program_share_token, list_program_members,
--   remove_program_member, remove_project_editor, list_project_editors,
--   set_project_pm, is_app_admin, sample_seed_defaults, and others under
--   the samples module (sample_* RPCs).
