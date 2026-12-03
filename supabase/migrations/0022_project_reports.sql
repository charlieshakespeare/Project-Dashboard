-- ============================================================
--  Standard project reports (Reports tab): one row per project, report
--  type and reporting period — e.g. the November 2026 Project Status
--  Report (PSR) for Wandoan Aquatic Centre. `content` holds the report's
--  text/table data as JSON; images live in the private `report-images`
--  storage bucket and `content` only stores their paths.
--
--  Adds 1 table (project_reports), 1 storage bucket (report-images) and
--  RLS on both. Reuses can_view_project()/can_edit_project(), the same
--  helpers project_contacts (0013) and action comments (0020) use.
--
--  Idempotent. Run once in the Supabase SQL editor, after
--  0021_action_urgency.sql.
-- ============================================================

begin;

create table if not exists project_reports (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  report_type text not null default 'psr',
  -- First day of the reporting month, e.g. 2026-11-01 for "November 2026".
  period      date not null,
  status      text not null default 'draft' check (status in ('draft', 'issued')),
  content     jsonb not null default '{}'::jsonb,
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  issued_at   timestamptz,
  constraint project_reports_unique_period unique (project_id, report_type, period)
);
create index if not exists project_reports_project_idx on project_reports(project_id, report_type, period desc);

create or replace function project_reports_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_project_reports_touch on project_reports;
create trigger trg_project_reports_touch before update on project_reports
  for each row execute function project_reports_touch();

alter table project_reports enable row level security;

drop policy if exists project_reports_read on project_reports;
create policy project_reports_read on project_reports for select
  using (can_view_project(project_id));

drop policy if exists project_reports_write on project_reports;
create policy project_reports_write on project_reports for all
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

-- ---------- report-images bucket ----------
-- Private: site photos are project data, not public assets. Objects are
-- stored as <project_id>/<uuid>.jpg so the first path segment drives RLS.
insert into storage.buckets (id, name, public)
values ('report-images', 'report-images', false)
on conflict (id) do nothing;

drop policy if exists report_images_read on storage.objects;
create policy report_images_read on storage.objects for select to authenticated
  using (bucket_id = 'report-images' and can_view_project(((storage.foldername(name))[1])::uuid));

drop policy if exists report_images_insert on storage.objects;
create policy report_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-images' and can_edit_project(((storage.foldername(name))[1])::uuid));

drop policy if exists report_images_delete on storage.objects;
create policy report_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'report-images' and can_edit_project(((storage.foldername(name))[1])::uuid));

commit;
