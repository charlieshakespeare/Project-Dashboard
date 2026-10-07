-- ============================================================
--  Adds projects.project_number — a free-text project/job number shown on
--  the project page and in the sidebar. Purely informational: nullable, no
--  default, no new RLS policy (governed by the table's existing
--  projects_read/projects_write policies — both are row-level predicates,
--  not column-enumerating, so a new column is covered automatically).
--  Idempotent — safe to run more than once.
--
--  Run once in the Supabase SQL editor.
-- ============================================================

begin;

alter table projects add column if not exists project_number text;

commit;
