# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm install` — install deps.
- `npm run dev` — Vite dev server.
- `npm run build` / `npm run preview` — production build / preview it locally.
- No lint or test command exists in this repo.
- Requires `.env.local` with `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_MAPBOX_TOKEN` (copy from `.env.local.example`) — `src/supabaseClient.js` throws at import time if the Supabase vars are missing.
- Full local setup (Supabase SQL to run, seeding a program via `supabase/bootstrap.sql`, onboarding other users) is documented in [README.md](README.md) — read it before assuming a fresh Supabase project is ready to use.

## Architecture

This is a Vite + React + Tailwind v4 app (`@tailwindcss/vite` plugin, no `tailwind.config.js`) backed by Supabase (Postgres + Auth + Storage). There is no server — the client talks to Supabase directly, and all authorization is enforced by Postgres RLS, not in the UI.

### Module layout

- [src/main.jsx](src/main.jsx) — entry point, mounts `App`.
- [src/App.jsx](src/App.jsx) — auth gate. Resolves `/share/:token` before any session check (so the share route is always public). Otherwise tracks the Supabase session and renders `LoginScreen` (Microsoft 365 / Entra ID OAuth) → `ProgramHub` (route `/`) → `ProgramReviewDashboard` (route `/program/:id`).
- [src/router.js](src/router.js) — minimal pathname router (`useRoute` hook + `navigate()`) built on `history.pushState` + `popstate`. No library. Routes: `/`, `/program/:id`, `/share/:token`.
- [src/supabaseClient.js](src/supabaseClient.js) — single `supabase` client built from the two `VITE_*` env vars.
- [src/format.js](src/format.js) — `formatMoney` / `parseMoneyInput` — the only place money display and shorthand parsing (`3.95m`, `840k`) live.
- [src/db.js](src/db.js) — **all** Supabase reads/writes live here. Components only ever call functions from this module; it owns the camelCase (component) ↔ snake_case (Postgres column) mapping and never lets that leak out. Also owns `createPatchDebouncer`, used to coalesce rapid field edits into one write per row per 400ms.
- [src/ProgramReviewDashboard.jsx](src/ProgramReviewDashboard.jsx) — the actual app: `ProgramHub` (landing), `ShareView` (public read-only), top bar, left nav, `Overview`, `ProjectView`, `TeamView`, `ProjectMap`/`LocationField` (Mapbox), and the print-only `PrintReport`, all in one file.
- [src/exportPdf.js](src/exportPdf.js) — lazy-imported by `handleExport` in `ProgramReviewDashboard.jsx` only when the Export button is clicked. `paginateReport()` first re-paginates the live DOM against real measured heights (see below), then rasterizes each resulting `.pdf-page` via `html2canvas` and assembles them into an A4 PDF with `jsPDF`. `EXPORT_PRESETS` (`compact`/`standard`/`hires`) control render scale and JPEG quality; `compact` additionally steps quality down until the blob fits under `emailTarget` bytes. `preResolveColors()` walks the DOM and inlines any `oklch()`/`color()` values as resolved `rgb()` first, since html2canvas can't parse the color functions Tailwind v4 emits.
  - **Pagination**: native CSS `break-before`/`break-inside` (used for the browser's own print dialog) is invisible to html2canvas, which just rasterizes whatever DOM height a `.pdf-page` section happens to have — so `paginateReport()` re-lays-out each section against `CONTENT_H_PX` before rasterizing. Direct children need a `data-pdf-block` attribute to participate: `"atomic"` moves as a whole onto a fresh page if it doesn't fit; `"group"` (a labelled table, marked with `data-pdf-group-label` on the label and `data-pdf-row` on each `<tbody>` row) may split row-by-row across pages instead, repeating `<thead>` (and, on the last page, `<tfoot>`) on each continuation via `splitGroup()`. A page created mid-section clones the `[data-pdf-header-template]` node (declared once near the top of `PrintReport`) onto itself first. `sliceCanvas()` is the last-resort fallback for a single block still taller than one page after pagination (e.g. an oversized image). Any new content added to `PrintReport` needs one of the two `data-pdf-block` values or it won't paginate — it'll just get cut off at the page edge.
- [src/reports/](src/reports/) — Reports tab (`ReportsHub` landing → per-type screens, URL `…/project/:pid/reports/<sub>`). The Project Status Report (PSR) is the first standard report type: `psrModel.js` (pure content model, dashboard prefills, month-to-month `rollPsr`; tested in `src/__tests__/psrModel.test.js`), `PsrEditor.jsx`, `PsrDocument.jsx` (paginatable markup + `wdrcFrame` letterhead page frame, shared by preview and PDF), `psrDocx.js` (Word export via `docx`), `psrExport.js` (fetch/crop images, then Word or PDF). Reports are rows in `project_reports` (one per project/type/month); images live in the private `report-images` bucket and `content` stores only their paths. WDRC stationery images are in `src/assets/wdrc/`. The older free-form template studio (`MasterReportStudio`) is reachable as "Custom report templates".
  - **Reports UI kit** lives in `src/reports/editorParts.jsx`: `EditorShell` (section outline │ form │ live preview, used by both monthly editors), `MonthStrip` (last 12 months, issued/draft/not started), `ExportMenu`, `PrimaryBtn`/`SmallBtn`/`LinkBtn`, `OptionalText`, `RowsTable`. Conventions: one green primary action per screen, sentence case, no uppercase micro-labels. Button text colours need Tailwind's `!` suffix (e.g. `text-gray-500!`) because the app's `.xb-root button { color: inherit }` reset otherwise wins.
  - **Client Word templates** (`…/reports/import`, `…/reports/t-<templateId>[-YYYY-MM|-edit]`): `docxTemplateImport.js` reads an uploaded .docx into a template (title pattern, cover, sections of kind `bullets|text|table|photos|image|heading|page_break`, each with a `source` — dashboard prefill — and `carry` flag guessed from its heading), XML "exemplars" of its paragraph/table formatting, approximate CSS, letterhead placement, and its own content as `seed`. It also produces a **base .docx** (the client file with its body emptied to a `<!--BODY-->` marker) which `templateDocx.js` fills on export, so Word output keeps the client's styles, numbering, header/footer and page setup. `templateModel.js` is the generic content model (`createTemplateContent`, `rollTemplateContent`, `startTemplateReport`; tested in `src/__tests__/templateModel.test.js`, import/export round-trip in `docxTemplate.test.js`); `templateLayout.js` holds shared page/image-slot geometry; `TemplateDocument.jsx` + `templateFrame` are the preview/PDF renderer; `TemplateBuilder.jsx` reviews sections after import; `TemplateReportEditor.jsx` is the monthly editor. Reports use `report_type = "tpl:<templateId>"`. Templates need no migration: they live in `projects.extra.doc_templates` on the project they were imported on and are listed program-wide (`db.listReportTemplates`); the base .docx goes in `report-images` or inline as a data URL.
- [src/ActionsCalendar.jsx](src/ActionsCalendar.jsx) — program Calendar tab (`/program/:id/calendar`): month view of action due dates plus an urgency-sorted "Work on first" list. Actions have an `urgency` (`low|medium|high|critical`).
- [schema.sql](schema.sql) — base Postgres schema (tables, enums, RLS, `roll_program_week()`). Run first in a new Supabase project.
- [supabase/migrations/](supabase/migrations/) — sequential follow-on SQL pasted into the Supabase SQL editor in order after `schema.sql`. There is no migration tool.
  - `0002_since_last_week.sql` — `since_*` overview columns
  - `0003_logos_bucket.sql` — `logos` storage bucket
  - `0004_wording_updates.sql` — wording defaults
  - `0005_design_stage_rename.sql` — design stage rename
  - `0006_project_editors.sql` — project-level editor permissions
  - `0007_program_share.sql` — public share-link feature (`share_token`, `share_enabled`, `get_shared_program()`)
  - `0008_contract_type_and_design_status_text.sql` — contract type + design status text fields
  - `0009_seed_mnh_phases.sql` — one-off data seed (not schema): backfills default `phases` onto existing projects for a specific program that predates the phases feature. Idempotent (only touches projects with zero phases); not something a new project needs to run.
  - `0021_action_urgency.sql` — `actions.urgency`
  - `0022_project_reports.sql` — `project_reports` table + private `report-images` storage bucket (PSRs)
  - `0024_patch_project_extra.sql` — `patch_project_extra(project, patch)` RPC: merges keys into `projects.extra` server-side. `db.js` (`patchProjectExtra`) uses it for every `extra` write and falls back to read-modify-write of the whole blob until it's run.
  - **Gap:** `db.js` reads/writes `programs.allow_tbc_value` (the TBC budget toggle, see below) but no migration in this folder — and no definition in `schema.sql` — creates that column. It must have been added by hand in the live Supabase project. A fresh project needs `alter table programs add column allow_tbc_value boolean not null default false;` before that feature will work.
- [supabase/members_admin.sql](supabase/members_admin.sql) — RPCs (`add_program_member`, `list_program_members`, `remove_program_member`, `set_project_pm`) backing the Team view.
- [supabase/bootstrap.sql](supabase/bootstrap.sql) — one-time script to seed a program + 4 starter projects and make a given email its lead.

### Data model and ownership

Multi-tenant: a `programs` row has many `program_members` (`role`: `lead` | `pm`) and many `projects`; each `project` optionally has a `pm_id`. A user can edit a project if they're a program `lead` (any project) or the project's assigned `pm_id` (`can_edit_project()` in schema.sql) — being a `program_members` row alone only grants read access, not edit access. This gate is enforced by RLS, so a blocked write doesn't throw an error from Postgres — it succeeds but returns zero rows; `db.js`'s `assertWritten()` is what turns that silent no-op into a thrown `PermissionError`, which components catch and surface as the dismissible banner (`notice` state in `ProgramReviewDashboard`).

In-memory shape (what `db.loadProgramData()` returns and what `ProgramReviewDashboard`'s `state` holds):

```
state = {
  program: { id, name, weekEnding, rev, logos: { consultant, client },
             shareEnabled, shareToken, allowTbcValue },
  sinceLastWeek: { met, slipped, risks },
  priorities: [string x5],
  projects: [ { id, pmId, name, phase, health, trend, variance, nextMilestone, nextDate,
                contractStatus, contractType, budgetStage1/2, budgetAmount, budgetHealth, budgetTbc,
                commitments, payments, designStatus, riskHealth,
                startDate, pcDate, topRisk, keyRisks: [{ id, item, owner, treatment, decision_needed }],
                approvals: [{ id, name, status, date }],
                phases: [{ id, name, start, end }],
                lat, lng, address,
                actions: [{ id, text, owner, due, status, closed }],
                milestones: [{ id, name, date, code }],
                decisions: [{ id, name, date, code }] } ]
}
```

Fields without their own column (`keyRisks`, `approvals`, `phases`, `lat`, `lng`, `address`, `budgetTbc`) are stored in the `extra` JSONB column on `projects`. **`loadProgramData()` never selects the whole `extra`** — it can hold several MB of inline report images. It selects explicit columns (`PROJECT_LIST_SELECT`) plus only `LIGHT_EXTRA_KEYS` via `x_<key>:extra-><key>` aliases. The heavy keys (`riskRegister`, `monthlyReport`, `reportTemplates`, `reportDrafts`) arrive with `extrasLoaded: false` and are fetched by `db.loadProjectExtras()` inside `ProjectExtrasGate`, which any screen using them must be wrapped in. A new small `extra` key needs adding to `LIGHT_EXTRA_KEYS`; a new column the dashboard reads needs adding to `PROJECT_FIELDS` (or `PROJECT_LIST_SELECT`). Other `extra` reads should likewise select only their key (`alias:extra->key`). Any new field that doesn't justify a column goes there; anything that needs to be queried/indexed gets its own column.

`keyRisks`, `approvals`, and `phases` have each gone through shape changes — old rows are lazily migrated on read by `migrateKeyRisks`, `migrateApprovals`, and `migratePhases` in `db.js` rather than rewritten in place. The migrators are the source of truth for backward compat.

Any new project/program field needs to be threaded through three places: the `PROJECT_FIELDS` map + `projectFromRow()` in `db.js`, the relevant screen in `ProgramReviewDashboard.jsx`, and `PrintReport` if it should appear in the printed snapshot — `PrintReport` re-derives its own condensed view of `state` rather than reusing the on-screen components.

### Write path

There's no reducer — every mutation in `ProgramReviewDashboard.jsx` follows the same pattern: update local `state` optimistically, then call `schedule(key, patch, saveFn)` (from `db.createPatchDebouncer`) to merge-and-debounce the corresponding `db.js` write 400ms later. `schedule.cancel(key)` is called before deleting a row so a stale debounced write can't land on a row that no longer exists. If a debounced write fails (typically a `PermissionError`), the failure handler shows the notice banner and calls `reload()` to resync `state` from Postgres, since the optimistic update may now be wrong.

### Views and conventions

- `view` state in `ProgramReviewDashboard` is `"overview"`, `"team"`, or a project id, switched via the left nav.
- `ProgramHub` — landing screen after sign-in. Lists all programs the user belongs to (with RAG health breakdown). Navigates to `/program/:id` on selection.
- `ShareView` — public, no-login, read-only view rendered at `/share/:token`. Resolved in `App.jsx` before the auth check so it's never behind the login gate. The Postgres `get_shared_program()` security-definer function is the only surface anon can call; it deliberately excludes budget amounts, actions, key risks, approvals, owner names, and commitments/payments.
- `Overview` — program-level roll-up: "since last week" notes, the inline-editable project table, and the 5 agreed priorities.
- `ProjectView` — per-project detail: status cards (program/budget/risk health lights), the `ConstructionTimeline` (plots overlapping `phases` between `startDate`/`pcDate`), key risks register, approvals list, the grouped actions/decisions table (New / Carried over / Closed), and two `CodeList` tables for milestones/decisions using `CODES` (`P`/`C`/`IP`/`A`/`R`/`V`/`PA`). Risks, approvals, and phases are all reorderable via up/down buttons (`moveItem` helper, `ReorderButtons` component). Wrapped in `ProjectErrorBoundary` (class component) in `App`'s render so a crash on one project's data doesn't blank the whole dashboard — it catches and shows an inline error instead.
- `TeamView` — program membership (add/remove by email, lead-only) and per-project PM assignment.
- `ProjectMap` (Overview) and `LocationField` (per-project address search) both depend on `VITE_MAPBOX_TOKEN` and degrade to a text hint when it's unset. `ProjectMap` plots all located projects (`lat`/`lng`) as RAG-coloured markers, fanning out markers that share a spot; `LocationField` debounce-queries the Mapbox Geocoding API biased to Australia (`AU_CENTER`) and writes `{ lat, lng, address }` back through `onChange`. The print report uses `buildStaticMapUrl()` (Mapbox Static Images API) instead of a live map, since it renders to an `<img>`.
- Export (top bar) renders `PrintReport` to a PDF client-side via the lazy-loaded [src/exportPdf.js](src/exportPdf.js) — see Module layout above. The chosen preset is persisted to `localStorage` (`xb-export-preset`).
- Snapshot (green button, top-right of the top bar, via `AppShell`'s `topBarActions` slot) runs the same `exportPdf` with `{ returnBlob: true }` at the `standard` preset and shows the resulting blob in `SnapshotPreview` (iframe modal with Download/close) instead of downloading it.
- Contract type (`construct_only` | `design_construct`) drives which design stages appear in the stepper via `CONTRACT_STAGES` / `stagesFor()` — add a new contract type there and both the dropdown and stepper update automatically.
- RAG health (`RAG`/`RAG_ORDER`: green/amber/red) and trend (`TREND`/`TREND_ORDER`: up/flat/down) are click-to-cycle chips everywhere they appear. Budget health and risk health reuse the same RAG cycling (`LightDot` component).
- `variance` ("schedule vs plan") is deliberately free text, not a % — projects sit at different phases so % comparable across them.
- Budget amount can be marked "TBC" instead of a number (`BudgetInput` component) when `program.allowTbcValue` is on; the toggle only shows when the field is empty, since a number and TBC are mutually exclusive — setting one clears the other (`budgetTbc` and `budgetAmount` in the same patch).
- Action `status` (`"new" | "carried"`) is independent of the `closed` boolean.
- "Roll to next week" (`rollWeek` → `db.rollProgramWeek` → the `roll_program_week` RPC, lead-only) is destructive and confirmed client-side: closed actions are deleted, open actions flip to `carried`, and `rev`/`week_ending` bump — all done atomically in Postgres, not by separate client writes.
- Brand colour is `ACCENT = "#92D050"`; RAG intentionally keeps amber/red as the only non-brand colours since the colour itself is the signal.
- Font: `Segoe UI Light` (body via `.xb-root`) / `Segoe UI Semibold` (headings via `.xb-head`) — injected as a `<style>` tag in `ProgramReviewDashboard.jsx`, not via Tailwind.
