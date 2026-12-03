-- ============================================================
--  Save single keys of projects.extra in the database, instead of the
--  browser downloading the whole extra blob, changing one key and
--  uploading it all back.
--
--  Fixes two problems with the old read-modify-write:
--   - Two people saving different keys of the same project at nearly the
--     same time could silently undo each other (last write wins).
--   - Every save re-sent the whole blob (several MB on some projects).
--
--  `extra || p_patch` replaces only the top-level keys in p_patch.
--  SECURITY INVOKER: the existing projects UPDATE policy
--  (can_edit_project) still applies; a blocked update returns null,
--  which the client reports as a permission error.
--
--  The client falls back to the old behaviour until this exists.
--  Idempotent. Run once in the Supabase SQL editor.
-- ============================================================

begin;

create or replace function public.patch_project_extra(p_project uuid, p_patch jsonb)
returns uuid
language sql
security invoker
set search_path = public
as $$
  update projects
     set extra = coalesce(extra, '{}'::jsonb) || coalesce(p_patch, '{}'::jsonb)
   where id = p_project
  returning id;
$$;

revoke all on function public.patch_project_extra(uuid, jsonb) from public, anon;
grant execute on function public.patch_project_extra(uuid, jsonb) to authenticated;

commit;
