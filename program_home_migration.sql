-- ============================================================
--  Home page + project depth: budget/design/risk tracking.
--  Run once in the Supabase SQL editor (after schema.sql and the
--  files in supabase/migrations/).
-- ============================================================

create type design_stage as enum ('CD', 'SD', 'TE', 'IFT', 'IFC');

alter table projects
  add column design_status design_stage,
  add column budget_amount numeric,
  add column budget_health health_status not null default 'green',
  add column risk_health   health_status not null default 'green';

comment on column projects.design_status is
  'Design stage: CD (concept design) -> SD (scheme design) -> TE (tender) -> '
  'IFT (issued for tender) -> IFC (issued for construction). Null = not started.';
comment on column projects.budget_amount is
  'Total project budget in dollars (numeric, no currency formatting stored).';
comment on column projects.budget_health is
  'Traffic light for budget status, independent of projects.health (program) and risk_health.';
comment on column projects.risk_health is
  'Traffic light for risk status, independent of projects.health (program) and budget_health.';

-- `projects.extra` (jsonb, already exists) gains two more documented shapes
-- alongside the existing `key_risks` (see db.js `projectFromRow`):
--
--   extra.approvals = {
--     da:       { status: "not_started" | "in_progress" | "approved", date: "YYYY-MM-DD" | "" },
--     ba:       { status: ..., date: ... },
--     plumbing: { status: ..., date: ... }
--   }
--
--   extra.phases = {
--     design:               { start: "YYYY-MM-DD" | "", end: "YYYY-MM-DD" | "" },
--     tender:                { start: ..., end: ... },
--     construction:          { start: ..., end: ... },
--     operationalisation:    { start: ..., end: ... }
--   }
--
-- Both are read/written entirely client-side via the existing `extra` jsonb
-- column — no schema change needed for them beyond what already exists.
