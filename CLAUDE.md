# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository overview

This repo has no package.json, build tooling, or test runner — it's two standalone files:

- [ProgramReviewDashboard.jsx](ProgramReviewDashboard.jsx) — a single self-contained React component (the entire app: state, UI, and print view in one file).
- [schema.sql](schema.sql) — a Supabase (Postgres) schema for a *future* multi-user backend. It is not wired up to the component; the component currently runs entirely client-side.

There is no build/lint/test command because there is no project scaffold. `ProgramReviewDashboard.jsx` is meant to be dropped into a host environment that already provides React, Tailwind CSS, and `lucide-react` (e.g. a Claude.ai-style artifact runner) — it imports those but does not declare or bundle them itself. When making changes, verify by reasoning through the JSX/state logic directly rather than assuming a dev server exists.

## Architecture

### Single component, single state tree

`ProgramReviewDashboard` (default export) owns one `state` object with this shape:

```
state = {
  program: { name, weekEnding, rev, logos: { consultant, client } },
  sinceLastWeek: { met, slipped, risks },
  priorities: [string x5],
  projects: [ { id, name, phase, health, trend, variance, nextMilestone, nextDate,
                contractStatus, budgetStage1/2, commitments, payments,
                startDate, pcDate, topRisk,
                actions: [{ id, text, owner, due, status, closed }],
                milestones: [{ id, name, date, code }],
                decisions: [{ id, name, date, code }] } ]
}
```

All mutations go through `setState` via small helper closures defined in the top-level component (`setProgram`, `setLogo`, `setProject`) or passed down (`setAction`, `setRow`, etc. in `ProjectView`). There is no reducer/store — every screen receives `state`/`setState` (or a narrower setter) as props and mutates with the `{...s, field: ...}` spread pattern.

### Persistence

- Storage key: `STORE_KEY = "xburo-program-review-v2"`.
- Reads/writes go through `window.storage.get`/`window.storage.set` (host-provided API, not browser `localStorage`), guarded by optional chaining so the component still works (falling back to `seedState()`) if that API isn't present.
- Writes are debounced 400ms after any state change (see the second `useEffect`).
- Bumping `STORE_KEY` is the way to invalidate old saved sessions if the state shape changes incompatibly.

### Views

- `view` state is either `"overview"` or a project `id`. The left nav (in the main component) switches between `Overview` and `ProjectView`.
- `Overview` — program-level summary: "since last week" notes, the project roll-up table (health/trend/variance/next milestone, all inline-editable), and the 5 agreed priorities.
- `ProjectView` — per-project detail: status cards, contract/budget rows, top risk, the actions & decisions table (grouped into New / Carried over / Closed), and two `CodeList` tables for milestones/decisions (status codes from `CODES`, e.g. `P`/`C`/`IP`/`A`/`R`/`V`/`PA`).
- `PrintReport` is a parallel, always-rendered tree gated by Tailwind's `print:hidden` / `print:block` classes — it re-derives a condensed view of the same `state` for the "Snapshot" (`window.print()`) button rather than reusing the on-screen components. Any field added to a project/program likely needs to be added here too if it should appear in the printed report.

### Domain conventions worth knowing before editing

- RAG health (`RAG` / `RAG_ORDER`: green/amber/red) and trend (`TREND` / `TREND_ORDER`: up/flat/down) are both click-to-cycle chips (see `Overview` and `ProjectView` — clicking advances `RAG_ORDER.indexOf(...) + 1 % 3`).
- "Schedule vs plan" (`variance`) is a free-text field, deliberately not a % complete — projects sit at different phases so % complete isn't comparable across them.
- Action `status` is `"new" | "carried"`, independent of the `closed` boolean — closed actions can be new or carried, and are filtered separately in the grouped table.
- "Roll to next week" (`rollWeek`) is a destructive, confirmed (`window.confirm`) action: closed actions are dropped, open actions become `status: "carried"`, `program.rev` increments, and `sinceLastWeek` resets. `schema.sql`'s `roll_program_week()` RPC mirrors this exact logic server-side (delete closed, flip new→carried, bump `rev`/`week_ending`) for the eventual backend.
- Brand colour is `ACCENT = "#92D050"`; RAG intentionally keeps amber/red as the only non-brand colours since the colour itself is the signal (see the comment above the `RAG` const).

### Relationship between the JSX and schema.sql

`schema.sql` models the same domain relationally for a multi-user Supabase backend (`programs` → `projects` → `actions`/`register_items`, plus `program_members`/`priorities`), with RLS policies keyed off `is_program_member`/`is_program_lead`/`can_edit_project` and a `roll_program_week()` RPC. None of this is consumed by the JSX yet — there is no Supabase client code in the component. If wiring them together, the natural seams are: replace `window.storage` calls with Supabase reads/writes, and replace local `rollWeek()` with the `roll_program_week` RPC call documented at the bottom of `schema.sql`.
