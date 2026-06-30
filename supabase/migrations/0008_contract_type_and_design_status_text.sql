-- ============================================================
--  1. Adds projects.contract_type (plain text — the client's
--     CONTRACT_STAGES config is the single source of truth for valid
--     values and the design-stage sequence each one implies).
--  2. Moves design_status off the design_stage enum to plain text, so
--     stage sets are entirely client-driven and don't need a migration
--     every time a contract type's stage list changes. Existing values
--     are mapped forward (SD -> DD, TE -> T) to match the rename already
--     done in 0005_design_stage_rename.sql.
--  Run once in the Supabase SQL editor (after the prior migrations).
--
--  The design_stage enum type is left in place, just unused — dropping
--  it isn't necessary.
-- ============================================================

alter table projects add column if not exists contract_type text;

do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='projects'
               and column_name='design_status' and udt_name='design_stage') then
    alter table projects alter column design_status type text using design_status::text;
    update projects set design_status='DD' where design_status='SD';
    update projects set design_status='T'  where design_status='TE';
  end if;
end $$;

notify pgrst, 'reload schema';
