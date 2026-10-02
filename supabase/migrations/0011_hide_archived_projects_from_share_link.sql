-- ============================================================
--  Exclude archived projects (projects.active = false) from the public
--  share-link RPC. Part of the project-archiving task: PrintReport already
--  gets this for free (it reads the client's already-filtered state.projects),
--  but get_shared_program() runs its own independent query and doesn't expose
--  `active` in its JSON at all, so there is no client-side fix available —
--  the filter has to live here.
--
--  Single-line change from 0007_program_share.sql: adds "and pr.active = true"
--  to the projects subquery. Everything else (returned field list, security
--  definer settings, grants) is byte-identical to the original — re-pasted in
--  full only because `create or replace function` requires the whole body.
--
--  Run once in the Supabase SQL editor (after 0007_program_share.sql).
-- ============================================================

create or replace function get_shared_program(p_token text)
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare v public.programs; result jsonb;
begin
  select * into v from public.programs
   where share_token = p_token and share_enabled = true;
  if v.id is null then return null; end if;

  select jsonb_build_object(
    'program', jsonb_build_object(
       'name', v.name, 'week_ending', v.week_ending, 'rev', v.rev,
       'logo_consultant_url', v.logo_consultant_url,
       'logo_client_url', v.logo_client_url),
    'projects', coalesce((
       select jsonb_agg(jsonb_build_object(
         'name', pr.name, 'phase', pr.phase, 'design_status', pr.design_status,
         'program_health', pr.health, 'budget_health', pr.budget_health,
         'risk_health', pr.risk_health,
         'next_milestone', pr.next_milestone, 'next_date', pr.next_date,
         'phases', pr.extra->'phases')
         order by pr.sort, pr.name)
       from public.projects pr where pr.program_id = v.id and pr.active = true), '[]'::jsonb)
  ) into result;
  return result;
end; $$;

grant execute on function get_shared_program(text) to anon, authenticated;
notify pgrst, 'reload schema';
