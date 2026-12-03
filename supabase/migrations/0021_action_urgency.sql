-- ============================================================
--  Action urgency: a 4-level urgency on every action, used by the program
--  Calendar tab to sort the "what to work on first" sidebar.
--
--  Adds 1 column (actions.urgency). Existing rows default to 'medium'.
--  actions_archive needs no change: archive_action_before_delete() already
--  snapshots the whole row via to_jsonb(old), so urgency rides along.
--
--  Idempotent. Run once in the Supabase SQL editor, after
--  0020_action_comments.sql.
-- ============================================================

begin;

alter table actions add column if not exists urgency text not null default 'medium';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'actions_urgency_check'
  ) then
    alter table actions add constraint actions_urgency_check
      check (urgency in ('low', 'medium', 'high', 'critical'));
  end if;
end $$;

commit;
