/**
 * Compares two versions of the same contractor schedule — current, a
 * schedule_snapshots row, or a schedule_baselines row (PB-6). Pure, no
 * React/DOM.
 *
 * Matched by task UID directly (not matching.js's algorithm) — uid is
 * already the stable cross-version identity this whole feature relies on
 * (baselines are keyed by it; a snapshot's own task rows carry it alongside
 * their own-version id). matching.js's heavier UID/path/similarity
 * reconciliation is for resolving a FRESH import against the live schedule,
 * a different problem — not needed to diff two already-stored versions.
 *
 * version = { kind: "full", tasks, links, computedById } (current or a
 *   snapshot's `data`) | { kind: "baseline", data } (schedule_baselines.data,
 *   {uid: {start, finish, duration_min}} only — no links/%/critical).
 * Comparing against a baseline computes only the fields a baseline actually
 * has; every other headline metric reports { unavailable: true, reason }
 * rather than a wrong or zero value.
 */
import { toMinutes } from "../time.js";
import { workingDaysBetween, computeVariance, computeDurationVariance } from "./variance.js";

const DAY_MIN = 24 * 60;
const HARD_CONSTRAINTS = new Set(["MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"]);

function normalizeFull(version) {
  const byUid = new Map();
  const idToUid = new Map();
  for (const task of Object.values(version.tasks)) {
    idToUid.set(task.id, task.uid);
    const computed = version.computedById?.[task.id];
    byUid.set(task.uid, {
      uid: task.uid, id: task.id, name: task.name,
      startMin: computed?.earlyStart ?? (task.early_start ? toMinutes(task.early_start) : null),
      finishMin: computed?.earlyFinish ?? (task.early_finish ? toMinutes(task.early_finish) : null),
      durationMin: task.duration_min ?? null,
      percentComplete: task.percent_complete ?? 0,
      isCritical: computed?.isCritical ?? task.is_critical ?? false,
      isMilestone: !!task.is_milestone,
      isKeyMilestone: !!task.is_key_milestone,
      constraintType: task.constraint_type ?? null,
      actualStart: task.actual_start ?? null,
      actualFinish: task.actual_finish ?? null,
    });
  }
  const links = (version.links ?? [])
    .map((l) => ({ predUid: idToUid.get(l.pred_id), succUid: idToUid.get(l.succ_id), type: l.type, lagMin: l.lag_min ?? 0 }))
    .filter((l) => l.predUid != null && l.succUid != null);
  return { byUid, links, richness: "full" };
}

function normalizeBaseline(version) {
  const byUid = new Map();
  for (const [uidStr, entry] of Object.entries(version.data ?? {})) {
    byUid.set(Number(uidStr), {
      uid: Number(uidStr), id: null, name: null,
      startMin: entry.start ? toMinutes(entry.start) : null,
      finishMin: entry.finish ? toMinutes(entry.finish) : null,
      durationMin: entry.duration_min ?? null,
      percentComplete: null, isCritical: null, isMilestone: null, isKeyMilestone: null,
      constraintType: null, actualStart: null, actualFinish: null,
    });
  }
  return { byUid, links: [], richness: "baseline" };
}

function normalize(version) {
  return version.kind === "baseline" ? normalizeBaseline(version) : normalizeFull(version);
}

function unavailable(reason) {
  return { unavailable: true, reason };
}

function linkKey(l) {
  return `${l.predUid}>${l.succUid}`;
}

export function compareVersions(a, b, { calendar } = {}) {
  const A = normalize(a);
  const B = normalize(b);
  const bothFull = A.richness === "full" && B.richness === "full";
  const baselineReason = "Not available when comparing against a baseline (it only stores start/finish/duration).";

  const allUids = new Set([...A.byUid.keys(), ...B.byUid.keys()]);
  const matchedUids = [...allUids].filter((u) => A.byUid.has(u) && B.byUid.has(u));
  const addedUids = [...allUids].filter((u) => !A.byUid.has(u) && B.byUid.has(u));
  const removedUids = [...allUids].filter((u) => A.byUid.has(u) && !B.byUid.has(u));

  // ---- detail rows (dates/duration always computable; %/critical/constraint only if both full) ----
  const details = [];
  for (const uid of matchedUids) {
    const oldT = A.byUid.get(uid), newT = B.byUid.get(uid);
    const changeTypes = [];
    if (oldT.startMin !== newT.startMin) changeTypes.push("start");
    if (oldT.finishMin !== newT.finishMin) changeTypes.push("finish");
    if (oldT.durationMin !== newT.durationMin) changeTypes.push("duration");
    if (bothFull) {
      if (oldT.isCritical !== newT.isCritical) changeTypes.push("critical");
      if (oldT.percentComplete !== newT.percentComplete) changeTypes.push("percent");
      if ((oldT.constraintType ?? null) !== (newT.constraintType ?? null)) changeTypes.push("constraint");
    }
    if (!changeTypes.length) continue;
    details.push({
      uid, name: newT.name ?? oldT.name ?? `(uid ${uid})`, changeTypes,
      old: { start: oldT.startMin, finish: oldT.finishMin, duration: oldT.durationMin, float: null, critical: oldT.isCritical, percent: oldT.percentComplete },
      new: { start: newT.startMin, finish: newT.finishMin, duration: newT.durationMin, float: null, critical: newT.isCritical, percent: newT.percentComplete },
    });
  }

  // ---- headline metrics ----
  const metrics = {};

  // completion / PC movement — the project's own finish is the latest finish among its tasks
  const projectFinish = (side) => {
    const finishes = [...side.byUid.values()].map((t) => t.finishMin).filter((v) => v != null);
    return finishes.length ? Math.max(...finishes) : null;
  };
  const oldFinish = projectFinish(A), newFinish = projectFinish(B);
  if (oldFinish != null && newFinish != null) {
    metrics.pcMovement = {
      workingDays: computeVariance(calendar, newFinish, oldFinish),
      calendarDays: Math.round((newFinish - oldFinish) / DAY_MIN),
    };
  } else {
    metrics.pcMovement = unavailable("No computable finish date on one of the two versions.");
  }

  metrics.tasksAdded = addedUids.length;
  metrics.tasksRemoved = removedUids.length;

  const slipped = [], pulledIn = [];
  for (const uid of matchedUids) {
    const oldT = A.byUid.get(uid), newT = B.byUid.get(uid);
    if (oldT.finishMin == null || newT.finishMin == null) continue;
    if (newT.finishMin > oldT.finishMin) slipped.push(uid);
    else if (newT.finishMin < oldT.finishMin) pulledIn.push(uid);
  }
  metrics.tasksSlipped = slipped.length;
  metrics.tasksPulledIn = pulledIn.length;

  const durationChanges = matchedUids.filter((uid) => A.byUid.get(uid).durationMin !== B.byUid.get(uid).durationMin);
  metrics.durationChanges = durationChanges.length;

  const keyMilestoneMoves = matchedUids
    .filter((uid) => (A.byUid.get(uid).isKeyMilestone || B.byUid.get(uid).isKeyMilestone) && A.byUid.get(uid).finishMin !== B.byUid.get(uid).finishMin)
    .map((uid) => ({
      uid, name: B.byUid.get(uid).name ?? A.byUid.get(uid).name,
      varianceDays: computeVariance(calendar, B.byUid.get(uid).finishMin, A.byUid.get(uid).finishMin),
    }));
  // dates are available from either richness level; isKeyMilestone just won't be known
  // from a baseline-side task, which only ever widens this list, never breaks it
  metrics.keyMilestoneMovements = keyMilestoneMoves;

  if (bothFull) {
    metrics.criticalPathEntered = matchedUids.filter((uid) => !A.byUid.get(uid).isCritical && B.byUid.get(uid).isCritical).length;
    metrics.criticalPathLeft = matchedUids.filter((uid) => A.byUid.get(uid).isCritical && !B.byUid.get(uid).isCritical).length;

    const aLinks = new Map(A.links.map((l) => [linkKey(l), l]));
    const bLinks = new Map(B.links.map((l) => [linkKey(l), l]));
    let linksAdded = 0, linksRemoved = 0, linksChanged = 0;
    for (const [key, l] of bLinks) {
      if (!aLinks.has(key)) linksAdded++;
      else { const old = aLinks.get(key); if (old.type !== l.type || old.lagMin !== l.lagMin) linksChanged++; }
    }
    for (const key of aLinks.keys()) if (!bLinks.has(key)) linksRemoved++;
    metrics.logicChanges = { added: linksAdded, removed: linksRemoved, changed: linksChanged };

    const newConstraints = matchedUids.filter((uid) => {
      const oldC = A.byUid.get(uid).constraintType, newC = B.byUid.get(uid).constraintType;
      return !HARD_CONSTRAINTS.has(oldC) && HARD_CONSTRAINTS.has(newC);
    });
    metrics.newConstraintsAdded = { count: newConstraints.length, uids: newConstraints };

    let percentClaimed = 0, newlyStarted = 0, newlyFinished = 0;
    for (const uid of matchedUids) {
      const oldT = A.byUid.get(uid), newT = B.byUid.get(uid);
      if (newT.percentComplete > oldT.percentComplete) percentClaimed += newT.percentComplete - oldT.percentComplete;
      if (oldT.actualStart == null && newT.actualStart != null) newlyStarted++;
      if (oldT.actualFinish == null && newT.actualFinish != null) newlyFinished++;
    }
    metrics.progressClaimed = { percentSum: percentClaimed, newlyStarted, newlyFinished };
  } else {
    metrics.criticalPathEntered = unavailable(baselineReason);
    metrics.criticalPathLeft = unavailable(baselineReason);
    metrics.logicChanges = unavailable(baselineReason);
    metrics.newConstraintsAdded = unavailable(baselineReason);
    metrics.progressClaimed = unavailable(baselineReason);
  }

  return { metrics, details, addedUids, removedUids };
}

/** Hand-rolled CSV, no new dependency — quotes any field containing a comma/quote/newline. */
export function detailsToCsv(details) {
  const header = ["Task", "Changes", "Old Start", "New Start", "Old Finish", "New Finish", "Old Duration", "New Duration", "Old %", "New %"];
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = details.map((d) => [
    d.name, d.changeTypes.join("|"), d.old.start, d.new.start, d.old.finish, d.new.finish,
    d.old.duration, d.new.duration, d.old.percent, d.new.percent,
  ]);
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\n");
}
