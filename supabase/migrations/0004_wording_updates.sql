-- ============================================================
--  Wording updates: "WDRC Program of Works" default, "On program" instead
--  of "On plan". Run once in the Supabase SQL editor.
--
--  This does NOT rename your existing program row — type the new name into
--  the banner in the app (it saves) and confirm it there.
-- ============================================================

alter table programs alter column name set default 'WDRC Program of Works';

update projects set variance = 'On program' where variance = 'On plan';
