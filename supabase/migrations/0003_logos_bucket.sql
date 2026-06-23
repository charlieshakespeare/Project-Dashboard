-- ============================================================
--  Public storage bucket for the program/client logo uploads.
--  Run once in the Supabase SQL editor.
-- ============================================================

insert into storage.buckets (id, name, public)
values ('logos', 'logos', true)
on conflict (id) do nothing;

-- Logos are shown unauthenticated in the print snapshot, so reads are public.
create policy "logos_public_read" on storage.objects
  for select using (bucket_id = 'logos');

-- Any signed-in member can upload/replace a logo; fine-grained program-level
-- restriction isn't worth it here since logos are cosmetic, not program data.
create policy "logos_auth_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'logos');

create policy "logos_auth_update" on storage.objects
  for update to authenticated using (bucket_id = 'logos');
