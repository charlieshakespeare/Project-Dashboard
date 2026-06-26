-- ============================================================
--  Renames two design_stage enum values:
--    SD (Scheme Design)  -> DD (Detailed Design)
--    TE (Tender)         -> T  (Tender)
--  Run once in the Supabase SQL editor (after program_home_migration.sql).
--
--  This is a rename, not a new value — any project rows already set to
--  'SD' or 'TE' automatically read as 'DD' / 'T' afterwards, no data
--  migration needed.
-- ============================================================

alter type design_stage rename value 'SD' to 'DD';
alter type design_stage rename value 'TE' to 'T';
