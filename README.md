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
4. `npm run dev`, open the app, and sign in once with "Sign in with Microsoft
   365" using the account you intend to use as the program lead. Sign-in is
   Microsoft 365 (Entra ID) OAuth — any user in your organisation's tenant can
   authenticate, since access to actual program data is controlled separately
   (see below), not at the login step. This first sign-in creates your
   `auth.users` row.
5. If your Supabase project has no data yet: edit the `v_email` placeholder in
   `supabase/bootstrap.sql` to match the email you just signed in with, then
   run that script once in the SQL editor. It creates one program, makes you
   its lead, and seeds 4 starter projects. Reload the app afterwards.
6. Upload the two logos (`xbro_logo.jpg`, `Western_Downs_Regional_COuncil.jpg`
   at the repo root) through the app's own logo slots in the header — they're
   not wired in automatically.

## Onboarding a colleague

Anyone in the organisation's Microsoft 365 tenant can sign in, but that alone
gets them nothing — they won't see any program until they're explicitly added:

1. Have them sign in once with "Sign in with Microsoft 365" (creates their
   `auth.users` row).
2. Insert a `program_members` row for them:
   ```sql
   insert into program_members (program_id, user_id, role)
   values ('<program-id>', '<their-user-id>', 'pm');  -- or 'lead'
   ```
3. If they're a PM who should only edit specific project(s), set
   `projects.pm_id` to their user id for those rows. Program leads can edit
   every project in the program regardless of `pm_id`.
4. Tenant membership is enforced by the Microsoft/Entra app registration, not
   by Supabase — anyone in the tenant can log in, but `program_members` (and
   `projects.pm_id`) is what actually controls who can see or edit data, so
   step 2 is the real gate, not the sign-in step.

## AI-assisted Word template import

The AI endpoint runs on the local Vite server and deploys with the dashboard on Vercel. It uses the existing Supabase URL and publishable key to verify the dashboard user and project edit access. No separate Supabase deployment is needed.

In **Reports → Import**, choose a `.docx`, select OpenAI, Claude, or Gemini, enter the provider's API key, and select **Import with AI**. Review the suggested monthly settings in the template builder before saving. Project editors can use AI for up to 60 editable sections per document. **Import without AI** uses the local Word importer.

The dashboard server uses the key for the selected request without saving it. AI requests include the headings, column labels, and available monthly settings. Word files, images, and report body text stay out of the provider request.

## Deploy (Vercel)

1. Push this repo to GitHub.
2. Import it into Vercel as a Vite project (default build command/output
   apply — `vite build` / `dist`).
3. Set the environment variables `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUBLISHABLE_KEY` in the Vercel project settings, then deploy.
4. In Supabase Auth settings, the **Site URL** and **Redirect URLs** should
   already include the Vercel domain (and the Azure app registration's
   redirect URI already points at Supabase) — no further config needed for
   the Microsoft 365 sign-in to resolve correctly after deploy.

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
