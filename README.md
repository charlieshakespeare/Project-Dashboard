# Program review dashboard

A weekly program/project review tool for XBURO. React (Vite) + Tailwind on the
front end, Supabase (Postgres + Auth + Storage) on the back end — no server of
its own.

## Setup

1. `npm install`
2. Copy `.env.local.example` to `.env.local` and fill in your Supabase project's
   URL and publishable key (Supabase dashboard → Project Settings → API). A
   `.env.local` with real values is already present if you're picking this repo
   up as-is.
3. In the Supabase SQL editor, run (in order, if you haven't already):
   - `schema.sql` (base schema — tables, enums, RLS, `roll_program_week`)
   - `supabase/migrations/0002_since_last_week.sql`
   - `supabase/migrations/0003_logos_bucket.sql`
4. `npm run dev`, open the app, and sign in once via the magic-link login
   screen with the email you intend to use as the program lead. This creates
   your `auth.users` row.
5. If your Supabase project has no data yet: edit the `v_email` placeholder in
   `supabase/bootstrap.sql` to match the email you just signed in with, then
   run that script once in the SQL editor. It creates one program, makes you
   its lead, and seeds 4 starter projects. Reload the app afterwards.
6. Upload the two logos (`xbro_logo.jpg`, `Western_Downs_Regional_COuncil.jpg`
   at the repo root) through the app's own logo slots in the header — they're
   not wired in automatically.

## Onboarding a colleague

1. Have them sign in once via the magic-link screen (creates their
   `auth.users` row) — or create the user directly in Supabase Auth.
2. Insert a `program_members` row for them:
   ```sql
   insert into program_members (program_id, user_id, role)
   values ('<program-id>', '<their-user-id>', 'pm');  -- or 'lead'
   ```
3. If they're a PM who should only edit specific project(s), set
   `projects.pm_id` to their user id for those rows. Program leads can edit
   every project in the program regardless of `pm_id`.
4. In Supabase Auth settings, turn off public sign-ups (or restrict allowed
   sign-up email domains) so only people you've invited can create an account.

## Deploy (Vercel)

1. Push this repo to GitHub.
2. Import it into Vercel as a Vite project (default build command/output
   apply — `vite build` / `dist`).
3. Set the environment variables `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUBLISHABLE_KEY` in the Vercel project settings, then deploy.
4. In Supabase Auth settings, set the **Site URL** and add the Vercel domain to
   **Redirect URLs**, so magic links sent after deploy resolve to the deployed
   app instead of `localhost`.

## Notes

- Authorization is enforced entirely by Postgres RLS (`schema.sql`) — the
  client never decides who can see or edit what, it just reflects what the
  database allows. A blocked edit (e.g. a PM editing a project that isn't
  theirs) shows as an inline banner and the UI resyncs to the real data.
- Adding or removing whole projects isn't exposed in the UI — do it directly
  in Supabase (SQL editor or Table editor). Per-project fields, actions,
  milestones/decisions, and priorities are all editable from the app.
- "Roll to next week" calls the `roll_program_week` Postgres function (only a
  program lead can run it) rather than doing the carry-forward logic client-side.
