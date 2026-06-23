-- ============================================================
--  Adds storage for the "Since last week" overview fields.
--  Run once in the Supabase SQL editor (after schema.sql).
-- ============================================================

alter table programs
  add column since_met     text,
  add column since_slipped text,
  add column since_risks   text;
