-- ============================================================
--  Seed six named phases (blank dates) onto all projects that
--  belong to 'MNH PM Multi Projects Services' and have no
--  phases yet. Safe to re-run — projects that already have
--  phases are left untouched.
--
--  Run once in the Supabase SQL editor after the prior migrations.
-- ============================================================

do $$
declare
  v_program uuid;
  v_phases  jsonb;
begin
  select id into v_program
  from   public.programs
  where  name = 'MNH PM Multi Projects Services'
  limit  1;

  if v_program is null then
    raise exception 'Program ''MNH PM Multi Projects Services'' not found.';
  end if;

  v_phases := jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid()::text, 'name', 'Pre-Design (Concept)',     'start','', 'end',''),
    jsonb_build_object('id', gen_random_uuid()::text, 'name', 'Schematic Design',         'start','', 'end',''),
    jsonb_build_object('id', gen_random_uuid()::text, 'name', 'Detailed Design',          'start','', 'end',''),
    jsonb_build_object('id', gen_random_uuid()::text, 'name', 'Contractor Documentation', 'start','', 'end',''),
    jsonb_build_object('id', gen_random_uuid()::text, 'name', 'Tender Phase',             'start','', 'end',''),
    jsonb_build_object('id', gen_random_uuid()::text, 'name', 'Construction',             'start','', 'end','')
  );

  -- only seed projects that don't already have phases, so re-running is safe
  -- and never overwrites dates entered in-app
  update public.projects
  set    extra = coalesce(extra, '{}'::jsonb) || jsonb_build_object('phases', v_phases)
  where  program_id = v_program
    and  coalesce(jsonb_array_length(extra->'phases'), 0) = 0;

  raise notice 'Phases seeded onto % of 11 projects.',
    (select count(*) from public.projects
     where program_id = v_program
       and coalesce(jsonb_array_length(extra->'phases'), 0) = 6);
end $$;
