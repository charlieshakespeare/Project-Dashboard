import { supabase } from "./supabaseClient";

/* All Supabase reads/writes live here. Components stay in camelCase;
   the snake_case <-> camelCase mapping is local to this module. */

export class PermissionError extends Error {}

const PROJECT_FIELDS = {
  name: "name",
  phase: "phase",
  health: "health",
  trend: "trend",
  variance: "variance",
  nextMilestone: "next_milestone",
  nextDate: "next_date",
  contractStatus: "contract_status",
  budgetStage1: "budget_stage1",
  budgetStage2: "budget_stage2",
  commitments: "commitments",
  payments: "payments",
  startDate: "start_date",
  pcDate: "pc_date",
  topRisk: "top_risk",
  designStatus: "design_status",
  contractType: "contract_type",
  budgetAmount: "budget_amount",
  budgetHealth: "budget_health",
  riskHealth: "risk_health",
};

// Approvals used to be a fixed { da, ba, plumbing } object; it's now a free-form
// array so projects can add/remove/rename approval items. Old rows still have the
// object shape on read — convert them once here so the rest of the app only ever
// sees an array.
const OLD_APPROVAL_LABELS = { da: "DA", ba: "BA", plumbing: "Plumbing" };
function migrateApprovals(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    return Object.entries(raw).map(([key, val]) => ({
      id: crypto.randomUUID(),
      name: OLD_APPROVAL_LABELS[key] ?? key,
      status: val?.status ?? "not_started",
      date: val?.date ?? "",
    }));
  }
  return [];
}

// Phases used to be a fixed { design, tender, construction, operationalisation }
// object; they're now a free-form, orderable array so a project isn't locked to
// those four. Old rows with real dates carry forward as named phases (in the old
// fixed order); ones that were never given a date are dropped rather than
// migrated in as empty/meaningless rows. Already-array values pass through as-is.
const OLD_PHASE_LABELS = { design: "Design", tender: "Tender", construction: "Construction", operationalisation: "Operationalisation" };
function migratePhases(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    return Object.entries(raw)
      .filter(([, seg]) => seg && (seg.start || seg.end))
      .map(([key, seg]) => ({ id: crypto.randomUUID(), name: OLD_PHASE_LABELS[key] ?? key, start: seg.start ?? "", end: seg.end ?? "" }));
  }
  return [];
}

function toSnakeRow(patch, fieldMap) {
  const row = {};
  for (const [camel, val] of Object.entries(patch)) {
    const col = fieldMap[camel];
    if (col) row[col] = val;
  }
  return row;
}

// key_risks went through two shapes before settling on a structured register:
// a single top_risk string, then a list of plain strings. Carry either forward
// into { id, item, owner, treatment, decision_needed } so nothing already
// written is lost — entries that are already objects pass through as-is.
function migrateKeyRisks(row) {
  const extraRisks = Array.isArray(row.extra?.key_risks) ? row.extra.key_risks : [];
  const source = extraRisks.length > 0 ? extraRisks : (row.top_risk ? [row.top_risk] : []);
  return source.map((r) => (typeof r === "string"
    ? { id: crypto.randomUUID(), item: r, owner: "", treatment: "", decision_needed: "" }
    : {
        id: r.id ?? crypto.randomUUID(),
        item: r.item ?? "",
        owner: r.owner ?? "",
        treatment: r.treatment ?? "",
        decision_needed: r.decision_needed ?? "",
      }
  ));
}

function projectFromRow(row) {
  const keyRisks = migrateKeyRisks(row);
  return {
    id: row.id,
    pmId: row.pm_id ?? null,
    name: row.name ?? "",
    phase: row.phase ?? "",
    health: row.health ?? "green",
    trend: row.trend ?? "flat",
    variance: row.variance ?? "",
    nextMilestone: row.next_milestone ?? "",
    nextDate: row.next_date ?? "",
    contractStatus: row.contract_status ?? "",
    budgetStage1: row.budget_stage1 ?? "",
    budgetStage2: row.budget_stage2 ?? "",
    commitments: row.commitments ?? "",
    payments: row.payments ?? "",
    startDate: row.start_date ?? "",
    pcDate: row.pc_date ?? "",
    topRisk: row.top_risk ?? "",
    keyRisks,
    designStatus: row.design_status ?? null,
    contractType: row.contract_type ?? null,
    budgetAmount: row.budget_amount ?? null,
    budgetHealth: row.budget_health ?? "green",
    riskHealth: row.risk_health ?? "green",
    approvals: migrateApprovals(row.extra?.approvals),
    phases: migratePhases(row.extra?.phases),
    lat: row.extra?.lat ?? null,
    lng: row.extra?.lng ?? null,
    address: row.extra?.address ?? null,
    budgetTbc: row.extra?.budget_tbc ?? false,
    actions: [],
    milestones: [],
    decisions: [],
  };
}

function actionFromRow(row) {
  return {
    id: row.id, text: row.body ?? "", owner: row.owner ?? "", due: row.due ?? "", status: row.status, closed: row.closed,
    assigneeId: row.assignee_id ?? null, dueDate: row.due_date ?? null, externalNote: row.external_note ?? "",
  };
}

const CONTACT_FIELDS = { name: "name", email: "email", organisation: "organisation", isExternal: "is_external", receivesReminders: "receives_reminders" };
function contactFromRow(row) {
  return {
    id: row.id, name: row.name ?? "", email: row.email ?? "", organisation: row.organisation ?? "",
    isExternal: row.is_external, receivesReminders: row.receives_reminders,
  };
}

function registerItemFromRow(row) {
  return { id: row.id, name: row.name ?? "", date: row.date ?? "", code: row.code ?? "IP" };
}

/** Update calls succeed-but-return-zero-rows when RLS filters the row out (no thrown error).
    Every write goes through here so a blocked edit surfaces as a clear, catchable error. */
async function assertWritten(promise, what) {
  const { data, error } = await promise;
  if (error) throw new PermissionError(`Couldn't save ${what} — you may not have permission to edit this.`);
  if (Array.isArray(data) && data.length === 0) {
    throw new PermissionError(`That change to ${what} was blocked — you don't have permission to edit this.`);
  }
  return data;
}

export async function loadProgramIdsForUser(userId) {
  const { data, error } = await supabase
    .from("program_members")
    .select("program_id, role, programs(name)")
    .eq("user_id", userId);
  if (error) throw error;
  return (data ?? []).map((r) => ({ id: r.program_id, name: r.programs?.name ?? "Program", role: r.role }));
}

/** Hub screen data: no membership filter here on purpose — programs_read RLS
    (is_program_member) already limits the select to this user's programs. */
export async function loadHubPrograms() {
  const { data: programs, error: pErr } = await supabase
    .from("programs")
    .select("id, name, week_ending, rev, logo_consultant_url, logo_client_url")
    .order("name");
  if (pErr) throw pErr;

  const programIds = (programs ?? []).map((p) => p.id);
  let projectRows = [];
  if (programIds.length) {
    const { data, error } = await supabase.from("projects").select("program_id, health").in("program_id", programIds);
    if (error) throw error;
    projectRows = data ?? [];
  }

  const healthByProgram = new Map();
  for (const row of projectRows) {
    const counts = healthByProgram.get(row.program_id) ?? { green: 0, amber: 0, red: 0 };
    if (row.health in counts) counts[row.health] += 1;
    healthByProgram.set(row.program_id, counts);
  }

  return (programs ?? []).map((p) => ({
    id: p.id,
    name: p.name ?? "",
    weekEnding: p.week_ending ?? "",
    rev: p.rev ?? 1,
    logos: { consultant: p.logo_consultant_url ?? "", client: p.logo_client_url ?? "" },
    health: healthByProgram.get(p.id) ?? { green: 0, amber: 0, red: 0 },
  }));
}

export async function loadProgramData(programId) {
  const [{ data: program, error: pErr }, { data: projectRows, error: prErr }, { data: priorityRows, error: prioErr }, { data: contactRows, error: cErr }] =
    await Promise.all([
      supabase.from("programs").select("*").eq("id", programId).single(),
      supabase.from("projects").select("*").eq("program_id", programId).order("sort"),
      supabase.from("priorities").select("*").eq("program_id", programId).order("position"),
      // contacts is a single shared table, not scoped per-program — same list everywhere.
      supabase.from("contacts").select("*").order("name"),
    ]);
  if (pErr) throw pErr;
  if (prErr) throw prErr;
  if (prioErr) throw prioErr;
  if (cErr) throw cErr;

  const projectIds = (projectRows ?? []).map((p) => p.id);
  let actionRows = [];
  let itemRows = [];
  if (projectIds.length) {
    const [{ data: a, error: aErr }, { data: it, error: itErr }] = await Promise.all([
      supabase.from("actions").select("*").in("project_id", projectIds).order("created_at"),
      supabase.from("register_items").select("*").in("project_id", projectIds).order("sort"),
    ]);
    if (aErr) throw aErr;
    if (itErr) throw itErr;
    actionRows = a ?? [];
    itemRows = it ?? [];
  }

  const projects = (projectRows ?? []).map(projectFromRow);
  const byId = new Map(projects.map((p) => [p.id, p]));
  for (const row of actionRows) byId.get(row.project_id)?.actions.push(actionFromRow(row));
  for (const row of itemRows) {
    const list = row.kind === "milestone" ? "milestones" : "decisions";
    byId.get(row.project_id)?.[list].push(registerItemFromRow(row));
  }

  const priorities = ["", "", "", "", ""];
  for (const row of priorityRows ?? []) {
    if (row.position >= 0 && row.position < 5) priorities[row.position] = row.body ?? "";
  }

  return {
    program: {
      id: program.id,
      name: program.name ?? "",
      weekEnding: program.week_ending ?? "",
      rev: program.rev ?? 1,
      logos: { consultant: program.logo_consultant_url ?? "", client: program.logo_client_url ?? "" },
      shareEnabled: program.share_enabled ?? false,
      shareToken: program.share_token ?? null,
      allowTbcValue: program.allow_tbc_value ?? false,
    },
    sinceLastWeek: { met: program.since_met ?? "", slipped: program.since_slipped ?? "", risks: program.since_risks ?? "" },
    priorities,
    projects,
    contacts: (contactRows ?? []).map(contactFromRow),
  };
}

export async function upsertProgram(id, patch) {
  const row = {};
  if ("name" in patch) row.name = patch.name;
  if ("weekEnding" in patch) row.week_ending = patch.weekEnding || null;
  if ("rev" in patch) row.rev = patch.rev;
  if (Object.keys(row).length === 0) return;
  await assertWritten(supabase.from("programs").update(row).eq("id", id).select("id"), "the program");
}

export async function upsertSinceLastWeek(id, patch) {
  const row = {};
  if ("met" in patch) row.since_met = patch.met;
  if ("slipped" in patch) row.since_slipped = patch.slipped;
  if ("risks" in patch) row.since_risks = patch.risks;
  if (Object.keys(row).length === 0) return;
  await assertWritten(supabase.from("programs").update(row).eq("id", id).select("id"), "this week's notes");
}

export async function upsertPriority(programId, position, body) {
  const { error } = await supabase
    .from("priorities")
    .upsert({ program_id: programId, position, body }, { onConflict: "program_id,position" });
  if (error) throw new PermissionError("Couldn't save that priority — you don't have permission to edit this program.");
}

// These columns reject "" with a 400 (enum/numeric types, not text) — coerce
// empty string to null before sending, regardless of what the caller passed.
const NULLABLE_TYPED_COLUMNS = ["design_status", "budget_health", "risk_health", "budget_amount"];

export async function upsertProject(id, patch) {
  const row = toSnakeRow(patch, PROJECT_FIELDS);
  for (const col of NULLABLE_TYPED_COLUMNS) {
    if (row[col] === "") row[col] = null;
  }
  const extraPatch = {};
  if ("keyRisks" in patch) extraPatch.key_risks = patch.keyRisks;
  if ("approvals" in patch) extraPatch.approvals = patch.approvals;
  if ("phases" in patch) extraPatch.phases = patch.phases;
  if ("lat" in patch) extraPatch.lat = patch.lat;
  if ("lng" in patch) extraPatch.lng = patch.lng;
  if ("address" in patch) extraPatch.address = patch.address;
  if ("budgetTbc" in patch) {
    extraPatch.budget_tbc = patch.budgetTbc;
    if (patch.budgetTbc) row.budget_amount = null;
  }
  if (Object.keys(extraPatch).length > 0) {
    // `extra` is a single jsonb column shared by key_risks/approvals/phases, so a plain
    // column write would clobber whichever of those wasn't part of this patch — read the
    // current value and merge instead of overwriting it wholesale.
    const { data: cur, error: curErr } = await supabase.from("projects").select("extra").eq("id", id).single();
    if (curErr) throw new PermissionError("Couldn't save the project — you may not have permission to edit this.");
    row.extra = { ...(cur.extra ?? {}), ...extraPatch };
  }
  if (Object.keys(row).length === 0) return;
  await assertWritten(supabase.from("projects").update(row).eq("id", id).select("id"), "the project");
}

export async function insertAction(projectId) {
  const { data, error } = await supabase
    .from("actions")
    .insert({ project_id: projectId, body: "", owner: "", due: "", status: "new", closed: false })
    .select()
    .single();
  if (error) throw new PermissionError("Couldn't add an action — you don't have permission to edit this project.");
  return actionFromRow(data);
}

export async function updateAction(id, patch) {
  const row = {};
  if ("text" in patch) row.body = patch.text;
  if ("owner" in patch) row.owner = patch.owner;
  if ("due" in patch) row.due = patch.due;
  if ("status" in patch) row.status = patch.status;
  if ("closed" in patch) row.closed = patch.closed;
  if ("assigneeId" in patch) row.assignee_id = patch.assigneeId;
  if ("dueDate" in patch) row.due_date = patch.dueDate || null;
  if ("externalNote" in patch) row.external_note = patch.externalNote;
  if (Object.keys(row).length === 0) return;
  await assertWritten(supabase.from("actions").update(row).eq("id", id).select("id"), "that action");
}

export async function deleteAction(id) {
  const { error } = await supabase.from("actions").delete().eq("id", id);
  if (error) throw new PermissionError("Couldn't remove that action.");
}

// contacts.email has a unique index on lower(email) where not null — surface that
// specific conflict as a plain, actionable message rather than a generic failure.
function contactWriteError(error, fallback) {
  if (error?.code === "23505") return new PermissionError("A contact with that email already exists.");
  return new PermissionError(fallback);
}

export async function insertContact(fields) {
  const row = toSnakeRow(fields, CONTACT_FIELDS);
  const { data, error } = await supabase.from("contacts").insert(row).select().single();
  if (error) throw contactWriteError(error, "Couldn't add that contact.");
  return contactFromRow(data);
}

export async function updateContact(id, patch) {
  const row = toSnakeRow(patch, CONTACT_FIELDS);
  if (Object.keys(row).length === 0) return;
  const { data, error } = await supabase.from("contacts").update(row).eq("id", id).select("id");
  if (error) throw contactWriteError(error, "Couldn't save that contact.");
  if (Array.isArray(data) && data.length === 0) throw new PermissionError("That contact could not be found.");
}

export async function deleteContact(id) {
  const { error } = await supabase.from("contacts").delete().eq("id", id);
  if (error) throw new PermissionError("Couldn't remove that contact.");
}

export async function insertRegisterItem(projectId, kind, nextSort) {
  const { data, error } = await supabase
    .from("register_items")
    .insert({ project_id: projectId, kind, name: "", date: "", code: kind === "decision" ? "P" : "IP", sort: nextSort })
    .select()
    .single();
  if (error) throw new PermissionError(`Couldn't add a ${kind} — you don't have permission to edit this project.`);
  return registerItemFromRow(data);
}

export async function updateRegisterItem(id, patch) {
  const row = {};
  if ("name" in patch) row.name = patch.name;
  if ("date" in patch) row.date = patch.date;
  if ("code" in patch) row.code = patch.code;
  if ("sort" in patch) row.sort = patch.sort;
  if (Object.keys(row).length === 0) return;
  await assertWritten(supabase.from("register_items").update(row).eq("id", id).select("id"), "that item");
}

export async function deleteRegisterItem(id) {
  const { error } = await supabase.from("register_items").delete().eq("id", id);
  if (error) throw new PermissionError("Couldn't remove that item.");
}

export async function rollProgramWeek(programId) {
  const { error } = await supabase.rpc("roll_program_week", { p_program: programId });
  if (error) throw new PermissionError("Couldn't roll the week — only a program lead can do this.");
}

export async function uploadLogo(programId, which, file) {
  const ext = file.name.split(".").pop() || "png";
  const path = `${programId}/${which}-${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage.from("logos").upload(path, file, { upsert: true });
  if (upErr) throw new PermissionError("Couldn't upload that logo.");
  const { data } = supabase.storage.from("logos").getPublicUrl(path);
  const column = which === "consultant" ? "logo_consultant_url" : "logo_client_url";
  await assertWritten(
    supabase.from("programs").update({ [column]: data.publicUrl }).eq("id", programId).select("id"),
    "the logo"
  );
  return data.publicUrl;
}

export async function clearLogo(programId, which) {
  const column = which === "consultant" ? "logo_consultant_url" : "logo_client_url";
  await assertWritten(
    supabase.from("programs").update({ [column]: null }).eq("id", programId).select("id"),
    "the logo"
  );
}

export async function listProgramMembers(programId) {
  const { data, error } = await supabase.rpc("list_program_members", { p_program: programId });
  if (error) throw new PermissionError(error.message);
  return data ?? [];
}

export async function addProgramMember(programId, email, role) {
  const { data, error } = await supabase.rpc("add_program_member", { p_program: programId, p_email: email, p_role: role });
  if (error) throw new PermissionError(error.message);
  return data?.[0] ?? null;
}

export async function removeProgramMember(programId, userId) {
  const { error } = await supabase.rpc("remove_program_member", { p_program: programId, p_user: userId });
  if (error) throw new PermissionError(error.message);
}

export async function listProjectEditors(projectId) {
  const { data, error } = await supabase.rpc("list_project_editors", { p_project: projectId });
  if (error) throw new PermissionError(error.message);
  return data ?? [];
}

export async function addProjectEditor(projectId, email) {
  const { data, error } = await supabase.rpc("add_project_editor", { p_project: projectId, p_email: email });
  if (error) throw new PermissionError(error.message);
  return data?.[0] ?? null;
}

export async function removeProjectEditor(projectId, userId) {
  const { error } = await supabase.rpc("remove_project_editor", { p_project: projectId, p_user: userId });
  if (error) throw new PermissionError(error.message);
}

export async function setProgramShare(programId, enabled) {
  const { data, error } = await supabase.rpc("set_program_share", { p_program: programId, p_enabled: enabled });
  if (error) throw new PermissionError(error.message);
  const row = data?.[0];
  return row ? { shareEnabled: row.share_enabled, shareToken: row.share_token } : null;
}

export async function rotateProgramShareToken(programId) {
  const { data, error } = await supabase.rpc("rotate_program_share_token", { p_program: programId });
  if (error) throw new PermissionError(error.message);
  return data;
}

/** Public, no-auth read of a shared program by token — used by the /share/:token
    route. Returns null (not an error) when the token is wrong or sharing is off. */
export async function getSharedProgram(token) {
  const { data, error } = await supabase.rpc("get_shared_program", { p_token: token });
  if (error) throw new Error(error.message);
  if (!data) return null;
  const program = data.program ?? {};
  const projects = Array.isArray(data.projects) ? data.projects : [];
  return {
    program: {
      name: program.name ?? "",
      weekEnding: program.week_ending ?? "",
      rev: program.rev ?? 1,
      logos: { consultant: program.logo_consultant_url ?? "", client: program.logo_client_url ?? "" },
    },
    projects: projects.map((p, i) => ({
      id: `shared-${i}`,
      name: p.name ?? "",
      phase: p.phase ?? "",
      designStatus: p.design_status ?? null,
      health: p.program_health ?? "green",
      budgetHealth: p.budget_health ?? "green",
      riskHealth: p.risk_health ?? "green",
      nextMilestone: p.next_milestone ?? "",
      nextDate: p.next_date ?? "",
      phases: migratePhases(p.phases),
    })),
  };
}

/** Debounced per-row writes: patches to the same key within the window are merged into
    one call instead of overwriting each other (so two fast edits to different fields on
    the same row don't drop the earlier one). */
export function createPatchDebouncer(delay = 400) {
  const pending = new Map();
  const timers = new Map();
  function schedule(key, patch, save) {
    const merged = { ...(pending.get(key) || {}), ...patch };
    pending.set(key, merged);
    clearTimeout(timers.get(key));
    const t = setTimeout(() => {
      pending.delete(key);
      timers.delete(key);
      save(merged);
    }, delay);
    timers.set(key, t);
  }
  // Drop any pending write for `key` — call before deleting a row so a stale
  // debounced update can't fire against a row that no longer exists.
  schedule.cancel = (key) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    pending.delete(key);
  };
  return schedule;
}
