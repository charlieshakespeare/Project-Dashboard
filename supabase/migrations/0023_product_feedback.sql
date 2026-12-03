-- ============================================================
--  Product Feedback tab (/program/:id/feedback): product-wide board
--  shared across all programs so users can submit ideas, bug reports,
--  improvements, and questions, attach screenshots, upvote, comment, and
--  track roadmap status.
--
--  Adds 3 tables (feedback_items, feedback_votes, feedback_comments),
--  1 storage bucket (feedback-images), 2 functions (can_triage_feedback,
--  feedback_items_touch), and RLS on all tables & storage objects.
--
--  Idempotent, single transaction. Run once in the Supabase SQL editor,
--  after 0022_project_reports.sql.
-- ============================================================

begin;

-- ---------- 1. Triage permission helper ----------
-- App admins and any program lead can triage statuses and post official responses.
create or replace function can_triage_feedback()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_app_admin()
      or exists (
        select 1 from public.program_members m
        where m.user_id = auth.uid() and m.role = 'lead'
      );
$$;

grant execute on function can_triage_feedback() to authenticated;

-- ---------- 2. feedback_items ----------
create table if not exists feedback_items (
  id                     uuid primary key default gen_random_uuid(),
  title                  text not null check (length(trim(title)) > 0),
  description            text not null default '',
  category               text not null default 'feature' check (category in ('feature', 'improvement', 'bug', 'question')),
  area                   text not null default 'general' check (area in ('general', 'overview', 'actions', 'schedule', 'risks', 'registers', 'reports', 'calendar', 'team_contacts')),
  status                 text not null default 'new' check (status in ('new', 'under_review', 'planned', 'in_progress', 'shipped', 'declined')),
  status_note            text not null default '',
  status_updated_by      uuid references auth.users(id) on delete set null,
  status_updated_by_name text,
  status_updated_at      timestamptz,
  screenshot_path        text,
  source_program_id      uuid references programs(id) on delete set null,
  source_program_name    text,
  author_id              uuid not null references auth.users(id) on delete cascade default auth.uid(),
  author_name            text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists feedback_items_status_created_idx
  on feedback_items(status, created_at desc);

create or replace function feedback_items_touch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.author_id is distinct from old.author_id then
    raise exception 'cannot_change_author';
  end if;

  if not public.can_triage_feedback() and (
    new.status is distinct from old.status
    or new.status_note is distinct from old.status_note
    or new.status_updated_by is distinct from old.status_updated_by
    or new.status_updated_by_name is distinct from old.status_updated_by_name
    or new.status_updated_at is distinct from old.status_updated_at
  ) then
    raise exception 'not_permitted';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_feedback_items_touch on feedback_items;
create trigger trg_feedback_items_touch
  before update on feedback_items
  for each row execute function feedback_items_touch();

-- ---------- 3. feedback_votes ----------
create table if not exists feedback_votes (
  item_id    uuid not null references feedback_items(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (item_id, user_id)
);

create index if not exists feedback_votes_user_idx
  on feedback_votes(user_id);

-- ---------- 4. feedback_comments ----------
create table if not exists feedback_comments (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references feedback_items(id) on delete cascade,
  body        text not null check (length(trim(body)) > 0),
  is_official boolean not null default false,
  author_id   uuid not null references auth.users(id) on delete cascade default auth.uid(),
  author_name text,
  created_at  timestamptz not null default now()
);

create index if not exists feedback_comments_item_created_idx
  on feedback_comments(item_id, created_at asc);

-- ---------- 5. RLS policies ----------
alter table feedback_items    enable row level security;
alter table feedback_votes    enable row level security;
alter table feedback_comments enable row level security;

drop policy if exists feedback_items_read   on feedback_items;
drop policy if exists feedback_items_insert on feedback_items;
drop policy if exists feedback_items_update on feedback_items;
drop policy if exists feedback_items_delete on feedback_items;

create policy feedback_items_read on feedback_items for select
  using (is_approved_user());

create policy feedback_items_insert on feedback_items for insert
  with check (
    is_approved_user()
    and author_id = auth.uid()
    and (
      can_triage_feedback()
      or (status = 'new' and status_note = '' and status_updated_by is null)
    )
  );

create policy feedback_items_update on feedback_items for update
  using (is_approved_user() and (author_id = auth.uid() or can_triage_feedback()))
  with check (is_approved_user() and (author_id = auth.uid() or can_triage_feedback()));

create policy feedback_items_delete on feedback_items for delete
  using (is_approved_user() and (author_id = auth.uid() or can_triage_feedback()));

drop policy if exists feedback_votes_read   on feedback_votes;
drop policy if exists feedback_votes_insert on feedback_votes;
drop policy if exists feedback_votes_delete on feedback_votes;

create policy feedback_votes_read on feedback_votes for select
  using (is_approved_user());

create policy feedback_votes_insert on feedback_votes for insert
  with check (is_approved_user() and user_id = auth.uid());

create policy feedback_votes_delete on feedback_votes for delete
  using (is_approved_user() and user_id = auth.uid());

drop policy if exists feedback_comments_read   on feedback_comments;
drop policy if exists feedback_comments_insert on feedback_comments;
drop policy if exists feedback_comments_delete on feedback_comments;

create policy feedback_comments_read on feedback_comments for select
  using (is_approved_user());

create policy feedback_comments_insert on feedback_comments for insert
  with check (
    is_approved_user()
    and author_id = auth.uid()
    and (not is_official or can_triage_feedback())
  );

create policy feedback_comments_delete on feedback_comments for delete
  using (is_approved_user() and (author_id = auth.uid() or can_triage_feedback()));

-- ---------- 6. feedback-images bucket ----------
-- Private bucket; files stored as <user_id>/<uuid>.jpg.
insert into storage.buckets (id, name, public)
values ('feedback-images', 'feedback-images', false)
on conflict (id) do nothing;

drop policy if exists feedback_images_read   on storage.objects;
drop policy if exists feedback_images_insert on storage.objects;
drop policy if exists feedback_images_delete on storage.objects;

create policy feedback_images_read on storage.objects for select to authenticated
  using (bucket_id = 'feedback-images' and public.is_approved_user());

create policy feedback_images_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'feedback-images'
    and public.is_approved_user()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy feedback_images_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'feedback-images'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_triage_feedback()
    )
  );

commit;
