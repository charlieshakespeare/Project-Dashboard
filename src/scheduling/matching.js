/**
 * Old-vs-new task matching for a contractor program update (PB-6). Pure, no
 * React/DOM — oldTasks are current DB rows ({id, uid, name, parent_id}),
 * newTasks are freshly parsed MSPDI tasks ({uid, name, parentUid}, mspdi.js's
 * own shape). Three passes, strongest signal first; anything left over after
 * all three is genuinely added/removed.
 */

const DEFAULT_SIMILARITY_THRESHOLD = 0.65; // chosen, not given — flagged in the PB-6 plan

function buildPathResolver(tasks, idKey, parentKey) {
  const byId = new Map(tasks.map((t) => [t[idKey], t]));
  const cache = new Map();
  function pathOf(id, guard = 0) {
    if (cache.has(id)) return cache.get(id);
    if (guard > 1000) return []; // defensive against a malformed cyclic parent chain
    const task = byId.get(id);
    const parentId = task ? task[parentKey] : null;
    const path = parentId != null && byId.has(parentId) ? [...pathOf(parentId, guard + 1), byId.get(parentId).name] : [];
    cache.set(id, path);
    return path;
  }
  return pathOf;
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[m][n];
}

/** 1 = identical, 0 = completely different. Two empty strings are treated as identical. */
export function nameSimilarity(a, b) {
  const sa = a ?? "", sb = b ?? "";
  const maxLen = Math.max(sa.length, sb.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(sa, sb) / maxLen;
}

/**
 * matchTasks(oldTasks, newTasks) -> { matched, ambiguous, newOnly, removedOnly }
 *   matched: [{ oldId, newUid, method: "uid"|"path" }] — applied automatically
 *   ambiguous: [{ oldId, newUid, similarity }] — proposed, NEVER auto-applied;
 *     the caller shows these for explicit confirm/reject
 *   newOnly: [newUid] — genuinely new tasks (added in the contractor's file)
 *   removedOnly: [oldId] — genuinely removed tasks
 */
export function matchTasks(oldTasks, newTasks, { threshold = DEFAULT_SIMILARITY_THRESHOLD } = {}) {
  const oldPathOf = buildPathResolver(oldTasks, "id", "parent_id");
  const newPathOf = buildPathResolver(newTasks, "uid", "parentUid");

  const remainingOld = new Map(oldTasks.map((t) => [t.id, t]));
  const remainingNew = new Map(newTasks.map((t) => [t.uid, t]));
  const matched = [];

  // 1: by uid — exact, no ambiguity
  for (const old of oldTasks) {
    if (!remainingOld.has(old.id)) continue;
    const newT = remainingNew.get(old.uid);
    if (newT) {
      matched.push({ oldId: old.id, newUid: newT.uid, method: "uid" });
      remainingOld.delete(old.id);
      remainingNew.delete(newT.uid);
    }
  }

  // 2: exact name + identical ancestor-name path, over what's left — catches
  // whole-file UID renumbering as long as names/outline didn't change
  for (const old of [...remainingOld.values()]) {
    if (!remainingOld.has(old.id)) continue;
    const oldPath = oldPathOf(old.id);
    for (const newT of remainingNew.values()) {
      if (newT.name === old.name && arraysEqual(oldPath, newPathOf(newT.uid))) {
        matched.push({ oldId: old.id, newUid: newT.uid, method: "path" });
        remainingOld.delete(old.id);
        remainingNew.delete(newT.uid);
        break;
      }
    }
  }

  // 3: name similarity over whatever's still left, greedy strongest-pair-first —
  // every result here is "ambiguous", proposed only, never auto-applied
  const candidates = [];
  for (const old of remainingOld.values()) {
    for (const newT of remainingNew.values()) {
      const similarity = nameSimilarity(old.name, newT.name);
      if (similarity >= threshold) candidates.push({ oldId: old.id, newUid: newT.uid, similarity });
    }
  }
  candidates.sort((a, b) => b.similarity - a.similarity);
  const ambiguous = [];
  for (const c of candidates) {
    if (!remainingOld.has(c.oldId) || !remainingNew.has(c.newUid)) continue; // one side already claimed by a stronger pair
    ambiguous.push(c);
    remainingOld.delete(c.oldId);
    remainingNew.delete(c.newUid);
  }

  return {
    matched,
    ambiguous,
    newOnly: [...remainingNew.keys()],
    removedOnly: [...remainingOld.keys()],
  };
}

export { DEFAULT_SIMILARITY_THRESHOLD };
