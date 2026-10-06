-- ============================================================
--  Client PM: a per-project contact, distinct from projects.pm_id (the
--  internal PM). Modeled as a join table rather than a column on projects
--  so it can grow to other roles later without another schema change —
--  role is free text with a check constraint, not an enum, and is
--  deliberately seeded with only 'client_pm' for now (not inventing other
--  role values that weren't asked for).
--
--  RLS mirrors register_items/actions exactly (items_read/items_write,
--  actions_read/actions_write — see sql/schema_live_2026-10-06.sql): both
--  are child tables keyed on project_id with no row-level ownership
--  distinction, the same shape as this table.
--
--  contact_id is ON DELETE RESTRICT: a contact currently assigned as a
--  client PM can't be deleted out from under that assignment — the
--  assignment has to be removed (or reassigned) first.
--
--  Idempotent, single transaction. Run once in the Supabase SQL editor.
-- ============================================================

begin;

create table if not exists project_contacts (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  contact_id  uuid not null references contacts(id) on delete restrict,
  role        text not null check (role in ('client_pm')),
  created_at  timestamptz not null default now(),
  unique (project_id, role)
);

alter table project_contacts enable row level security;

drop policy if exists project_contacts_read on project_contacts;
create policy project_contacts_read on project_contacts for select
  using (can_view_project(project_id));

drop policy if exists project_contacts_write on project_contacts;
create policy project_contacts_write on project_contacts for all
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

commit;
