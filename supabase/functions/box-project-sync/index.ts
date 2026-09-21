// box-project-sync
//
// One-way sync: Box folders -> Supabase projects/programs. Reads Box, writes
// Supabase, NEVER writes back to Box.
//
// Lists the immediate subfolders of BOX_PROJECTS_FOLDER_ID ("06 Projects"),
// matches each folder name against "<name> (TYPE)" where TYPE is one of
// MEP/PM/Super/Expert, and upserts/soft-deletes projects keyed by the stable
// box_folder_id (never by name — a folder can be renamed without losing its
// link). A folder no longer listed (e.g. moved to "07 Archive") soft-deletes
// its project by flipping active=false; nothing is ever hard-deleted.
//
// Auth: requires an `x-sync-secret` header matching the SYNC_SECRET secret.
// This function must be deployed with verify_jwt disabled (--no-verify-jwt),
// since it's called by a trusted cron/manual caller holding SYNC_SECRET, not
// an end-user session — the shared secret is the actual gate.
//
// DRY_RUN=true computes every intended insert/update/deactivate and returns
// the same summary shape, but performs zero writes to projects.
//
// Schema this depends on (supabase/migrations/box-sync-migration.sql):
//   projects.project_type   text, check in ('MEP','PM','Super','Expert') or null
//   projects.active         boolean not null default true
//   projects.box_folder_id  text, unique where not null
//   programs.sync_type      text, check in ('MEP','PM','Super','Expert') or null

import { createClient } from "npm:@supabase/supabase-js@2";

const BOX_TOKEN_URL = "https://api.box.com/oauth2/token";
const BOX_API_BASE = "https://api.box.com/2.0";

type SyncType = "MEP" | "PM" | "Super" | "Expert";

// Case-insensitive here (folder owners won't all type "(MEP)" identically), but
// projects.project_type/programs.sync_type's check constraint is case-sensitive —
// TYPE_CANON is what maps whatever case was typed in Box back to the exact stored
// literal.
const FOLDER_NAME_RE = /^(.*?)\s*\(\s*(MEP|PM|Super|Expert)\s*\)\s*$/i;
const TYPE_CANON: Record<string, SyncType> = {
  mep: "MEP",
  pm: "PM",
  super: "Super",
  expert: "Expert",
};

interface BoxItem {
  id: string;
  name: string;
  type: string;
}

interface ParsedFolder {
  boxFolderId: string;
  name: string;
  type: SyncType;
}

interface ExistingProjectRow {
  id: string;
  box_folder_id: string | null;
  name: string;
  project_type: string | null;
  program_id: string;
  active: boolean;
}

function requireEnv(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing required secret: ${name}`);
  return v;
}

// Fetches one CCG (app-only) token for this invocation. No refresh_token is issued
// for this grant type — a fresh token is requested every run rather than cached
// across invocations, since Edge Function isolate lifetime isn't something to build
// token-expiry logic around.
async function getBoxToken(): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: requireEnv("BOX_CLIENT_ID"),
    client_secret: requireEnv("BOX_CLIENT_SECRET"),
    box_subject_type: "enterprise",
    box_subject_id: requireEnv("BOX_ENTERPRISE_ID"),
  });
  const res = await fetch(BOX_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`Box token request failed (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  if (!data.access_token) throw new Error("Box token response had no access_token");
  return data.access_token as string;
}

// Offset-based pagination (confirmed current/valid against developer.box.com;
// Box's own items array field is `entries`, not `items`). Filters to
// type === "folder" only — files sitting directly in "06 Projects" are ignored.
async function listAllSubfolders(token: string, folderId: string): Promise<BoxItem[]> {
  const limit = 1000; // Box's actual ceiling for this endpoint, not an arbitrary guess
  let offset = 0;
  let total = Infinity;
  const items: BoxItem[] = [];

  while (offset < total) {
    const url = `${BOX_API_BASE}/folders/${folderId}/items` +
      `?fields=id,name,type&limit=${limit}&offset=${offset}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      throw new Error(`Box list-items failed (${res.status}) at offset ${offset}: ${await res.text()}`);
    }
    const page = await res.json();
    const entries: BoxItem[] = page.entries ?? [];
    items.push(...entries);
    total = typeof page.total_count === "number" ? page.total_count : items.length;
    if (entries.length === 0) break; // guard against an infinite loop if total_count is ever wrong
    offset += entries.length;
  }

  return items.filter((it) => it.type === "folder");
}

// Folders that don't match FOLDER_NAME_RE are skipped and counted (skipped_unmatched)
// rather than guessed at — never invent a type for an unlabelled folder.
function parseFolders(items: BoxItem[]): { parsed: ParsedFolder[]; unmatchedCount: number } {
  const parsed: ParsedFolder[] = [];
  let unmatchedCount = 0;
  for (const it of items) {
    const m = FOLDER_NAME_RE.exec(it.name);
    if (!m) {
      unmatchedCount++;
      continue;
    }
    parsed.push({ boxFolderId: it.id, name: m[1].trim(), type: TYPE_CANON[m[2].toLowerCase()] });
  }
  return { parsed, unmatchedCount };
}

Deno.serve(async (req: Request) => {
  try {
    const syncSecret = Deno.env.get("SYNC_SECRET");
    if (!syncSecret || req.headers.get("x-sync-secret") !== syncSecret) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const dryRun = Deno.env.get("DRY_RUN") === "true";
    const projectsFolderId = requireEnv("BOX_PROJECTS_FOLDER_ID");

    const supabase = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false },
    });

    // 1-2. Box auth + list this run's folders (read-only — nothing here ever
    // writes back to Box).
    const token = await getBoxToken();
    const boxItems = await listAllSubfolders(token, projectsFolderId);

    // 3. Parse names. Unmatched folders are counted, never guessed at.
    const { parsed, unmatchedCount } = parseFolders(boxItems);

    // 4. Resolve target programs — one query covering all four sync programs,
    // not one query per folder.
    const { data: syncPrograms, error: programsErr } = await supabase
      .from("programs")
      .select("id, sync_type")
      .not("sync_type", "is", null);
    if (programsErr) throw new Error(`Loading sync programs failed: ${programsErr.message}`);

    const programIdByType = new Map<string, string>();
    const syncProgramIds = new Set<string>();
    for (const p of syncPrograms ?? []) {
      if (p.sync_type) programIdByType.set(p.sync_type, p.id);
      syncProgramIds.add(p.id);
    }

    const unresolvedTypes = new Set<string>();
    const resolved = parsed.filter((f) => {
      if (programIdByType.has(f.type)) return true;
      unresolvedTypes.add(f.type); // shouldn't happen post-migration — logged, not counted in the summary
      return false;
    });
    if (unresolvedTypes.size > 0) {
      console.log(`No program found for sync_type(s): ${[...unresolvedTypes].join(", ")} — those folders were skipped this run.`);
    }

    // Existing projects already tied to a Box folder, keyed for O(1) lookup rather
    // than one query per folder.
    const { data: existingRows, error: existingErr } = await supabase
      .from("projects")
      .select("id, box_folder_id, name, project_type, program_id, active")
      .not("box_folder_id", "is", null);
    if (existingErr) throw new Error(`Loading existing synced projects failed: ${existingErr.message}`);

    const existingByBoxId = new Map<string, ExistingProjectRow>();
    for (const row of (existingRows ?? []) as ExistingProjectRow[]) {
      if (row.box_folder_id) existingByBoxId.set(row.box_folder_id, row);
    }

    // 5. Upsert by box_folder_id (never by name).
    const seen = new Set<string>();
    let created = 0;
    let updated = 0;

    for (const f of resolved) {
      seen.add(f.boxFolderId);
      const programId = programIdByType.get(f.type)!;
      const existing = existingByBoxId.get(f.boxFolderId);

      if (!existing) {
        created++;
        if (dryRun) {
          console.log(`[dry run] INSERT name=${JSON.stringify(f.name)} type=${f.type} box_folder_id=${f.boxFolderId} program_id=${programId}`);
        } else {
          // Only program_id/name/project_type/box_folder_id/active are set —
          // everything else (health, trend, etc.) is left to its column default.
          const { error } = await supabase.from("projects").insert({
            program_id: programId,
            name: f.name,
            project_type: f.type,
            box_folder_id: f.boxFolderId,
            active: true,
          });
          if (error) throw new Error(`Insert failed for box_folder_id ${f.boxFolderId}: ${error.message}`);
        }
        continue;
      }

      // Covers a rename, a type change, AND reviving a project whose folder was
      // previously archived (active was false) and has now reappeared.
      const needsUpdate = existing.name !== f.name || existing.project_type !== f.type || existing.active !== true;
      if (needsUpdate) {
        updated++;
        if (dryRun) {
          console.log(
            `[dry run] UPDATE id=${existing.id} box_folder_id=${f.boxFolderId} ` +
              `name=${JSON.stringify(existing.name)}->${JSON.stringify(f.name)} ` +
              `type=${existing.project_type}->${f.type} active=${existing.active}->true`,
          );
        } else {
          const { error } = await supabase.from("projects")
            .update({ name: f.name, project_type: f.type, active: true })
            .eq("id", existing.id);
          if (error) throw new Error(`Update failed for project ${existing.id}: ${error.message}`);
        }
      }
    }

    // 6. Soft-delete: active, box-linked projects under one of the four sync
    // programs whose folder didn't appear (parsed+resolved) in this run. Projects
    // with a null box_folder_id (created manually) are never touched — the
    // `.not("box_folder_id", "is", null)` filter above already excludes them from
    // existingRows entirely. Scoping to syncProgramIds is a second, explicit guard
    // against ever touching a project outside these four programs even if some
    // future manual edit ever gave one a box_folder_id outside this sync.
    let deactivated = 0;
    for (const row of (existingRows ?? []) as ExistingProjectRow[]) {
      if (!row.box_folder_id) continue;
      if (!syncProgramIds.has(row.program_id)) continue;
      if (!row.active) continue;
      if (seen.has(row.box_folder_id)) continue;

      deactivated++;
      if (dryRun) {
        console.log(`[dry run] DEACTIVATE id=${row.id} name=${JSON.stringify(row.name)} box_folder_id=${row.box_folder_id}`);
      } else {
        const { error } = await supabase.from("projects").update({ active: false }).eq("id", row.id);
        if (error) throw new Error(`Deactivate failed for project ${row.id}: ${error.message}`);
      }
    }

    const summary = { created, updated, deactivated, skipped_unmatched: unmatchedCount, dry_run: dryRun };
    console.log("box-project-sync summary:", summary);

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("box-project-sync failed:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
