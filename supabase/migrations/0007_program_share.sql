-- ============================================================
--  Public, no-login, read-only share link for a program.
--  Run once in the Supabase SQL editor (after the prior migrations).
--
--  Security model: existing RLS is untouched — anon still gets zero rows
--  from any table directly. The token in the URL is the only secret, and
--  the only public surface is get_shared_program(), a curated
--  security-definer function returning a deliberately limited field set
--  (no budget_amount, actions, key_risks, approvals, owner names,
--  commitments/payments). Treat that field list as the contract.
-- ============================================================

alter table programs
  add column if not exists share_token   text unique,
  add column if not exists share_enabled boolean not null default false;

-- lead-only: enable/disable sharing (mints a token on first enable)
create or replace function set_program_share(p_program uuid, p_enabled boolean)
returns table (share_enabled boolean, share_token text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_program_lead(p_program) then
    raise exception 'Only a program lead can manage sharing'; end if;
  update public.programs
     set share_enabled = p_enabled,
         share_token   = coalesce(share_token, gen_random_uuid()::text)
   where id = p_program;
  return query select p.share_enabled, p.share_token
               from public.programs p where p.id = p_program;
end; $$;

-- lead-only: rotate the token (revokes existing links)
create or replace function rotate_program_share_token(p_program uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_token text;
begin
  if not public.is_program_lead(p_program) then
    raise exception 'Only a program lead can manage sharing'; end if;
  update public.programs set share_token = gen_random_uuid()::text
   where id = p_program returning share_token into v_token;
  return v_token;
end; $$;

-- PUBLIC: curated read-only data for a valid, enabled token. Returns null if the
-- token is wrong or sharing is off. This is the ONLY thing anon can call.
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
       from public.projects pr where pr.program_id = v.id), '[]'::jsonb)
  ) into result;
  return result;
end; $$;

grant execute on function set_program_share(uuid, boolean)      to authenticated;
grant execute on function rotate_program_share_token(uuid)      to authenticated;
grant execute on function get_shared_program(text)              to anon, authenticated;
notify pgrst, 'reload schema';
