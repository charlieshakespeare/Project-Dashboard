// Flexible, format-agnostic risk register detection and high-risk extraction.
// Handles multi-sheet workbooks, banner/title rows above headers, and varying
// column names across different project Excel templates.

import { evaluateCell } from "./sheetFormulas.js";

function norm(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Ordered from most specific to most general; earlier patterns get higher scores.
const COLUMN_PATTERNS = {
  level: [
    { re: /\bcurrent\s+risk\s+(level|rating|score|status)\b/, score: 100 },
    { re: /\bcurrent\s+(level|rating)\b/, score: 90 },
    { re: /\brisk\s+(level|rating|severity)\b/, score: 80 },
    { re: /\bresidual\s+risk\s*(level|rating)?\b/, score: 70 },
    { re: /\binherent\s+risk\s*(level|rating)?\b/, score: 60 },
    { re: /\b(post\s*treatment|treated)\s*(risk)?\s*(level|rating)\b/, score: 45 },
    { re: /\b(severity|rating|level)\b/, score: 35 },
  ],
  item: [
    { re: /\brisk\s+(description|event|detail|details|statement|item|title|name)\b/, score: 100 },
    { re: /\b(description|exposure)\b/, score: 75 },
    { re: /^risk$/, score: 70 },
    { re: /\b(issue|item|title)\b/, score: 40 },
  ],
  owner: [
    { re: /\brisk\s+owner\b/, score: 100 },
    { re: /^owner$/, score: 85 },
    { re: /\b(action\s+owner|responsible|lead|assigned\s+to)\b/, score: 65 },
  ],
  treatment: [
    { re: /\b(further\s+tasks|mitigation|treatment|action\s+plan|further\s+actions|mitigation\s+strategy)\b/, score: 100 },
    { re: /\b(existing\s+controls|controls|response|actions)\b/, score: 70 },
  ],
  decision: [
    { re: /\bdecision\s*(needed|required)?\b/, score: 100 },
    { re: /\bescalation\b/, score: 65 },
  ],
};

const HIGH_LEVEL_RE = /\b(high|very\s*high|extreme|critical|severe)\b/i;

function scoreHeaderCell(text, field) {
  const n = norm(text);
  if (!n) return 0;
  for (const { re, score } of COLUMN_PATTERNS[field]) {
    if (re.test(n)) return score;
  }
  return 0;
}

/**
 * Find the most likely header row within the top rows of a sheet and map columns.
 * Returns { headerRow, columns: { level, item, owner, treatment, decision }, score }.
 */
export function detectHeaderAndColumns(rows) {
  const maxScan = Math.min(rows?.length ?? 0, 15);
  let best = {
    headerRow: 0,
    columns: { level: -1, item: -1, owner: -1, treatment: -1, decision: -1 },
    score: -1,
  };

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r] ?? [];
    const mapped = { level: -1, item: -1, owner: -1, treatment: -1, decision: -1 };
    const fieldScores = { level: 0, item: 0, owner: 0, treatment: 0, decision: 0 };

    for (let c = 0; c < row.length; c++) {
      const cellText = row[c];
      if (!cellText || String(cellText).trim().length > 60) continue;
      for (const field of Object.keys(COLUMN_PATTERNS)) {
        const s = scoreHeaderCell(cellText, field);
        if (s > fieldScores[field]) {
          fieldScores[field] = s;
          mapped[field] = c;
        }
      }
    }

    // A valid risk header row should at least have a level or item column.
    // Bonus when both level AND item are found on the same row.
    let total = fieldScores.level + fieldScores.item + fieldScores.owner * 0.5 + fieldScores.treatment * 0.5 + fieldScores.decision * 0.25;
    if (mapped.level !== -1 && mapped.item !== -1 && mapped.level !== mapped.item) {
      total += 120;
    }

    if (total > best.score) {
      best = { headerRow: r, columns: mapped, score: total };
    }
  }

  return best;
}

/**
 * Pick the sheet in a multi-sheet register that most likely holds the Risk Register.
 * Returns { sheetIndex, headerRow, columns, score }.
 */
export function detectRiskSheet(register) {
  const sheets = register?.sheets ?? [];
  let best = {
    sheetIndex: 0,
    headerRow: 0,
    columns: { level: -1, item: -1, owner: -1, treatment: -1, decision: -1 },
    score: -1,
  };

  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    const det = detectHeaderAndColumns(sheet.rows ?? []);
    const nameNorm = norm(sheet.name);
    let score = det.score;
    if (nameNorm.includes("risk")) score += 80;
    if (nameNorm.includes("register") && nameNorm.includes("risk")) score += 40;
    // Also check top 2 banner rows for "risk register"
    const topText = norm((sheet.rows?.slice(0, 2) ?? []).flat().join(" "));
    if (topText.includes("risk register")) score += 50;

    if (score > best.score) {
      best = { sheetIndex: i, headerRow: det.headerRow, columns: det.columns, score };
    }
  }

  return best;
}

/**
 * Inspect distinct risk-level values in the chosen level column below `headerRow`.
 * Returns array of { label, count, isHighDefault } sorted with High-like values first.
 */
export function getDistinctLevels(rows, headerRow, levelCol) {
  if (levelCol < 0 || !Array.isArray(rows)) return [];
  const counts = new Map();
  for (let r = headerRow + 1; r < rows.length; r++) {
    const raw = evaluateCell(rows[r]?.[levelCol] ?? "", rows).trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    const existing = counts.get(key);
    if (existing) existing.count++;
    else counts.set(key, { key, label: raw, count: 1, isHighDefault: HIGH_LEVEL_RE.test(raw) });
  }
  return Array.from(counts.values()).sort((a, b) => {
    if (a.isHighDefault !== b.isHighDefault) return a.isHighDefault ? -1 : 1;
    return b.count - a.count;
  });
}

/**
 * Extract risk entries matching `selectedLevels` (Set of lowercase level strings)
 * and flag any that already exist in `existingKeyRisks`.
 */
export function extractMatchingRisks(rows, { headerRow, columns, selectedLevels, existingKeyRisks = [] }) {
  if (!Array.isArray(rows) || columns.level < 0 || columns.item < 0) return [];
  const existingSet = new Set(
    existingKeyRisks.map((r) => norm(r.item)).filter(Boolean)
  );
  const seenInBatch = new Set();
  const out = [];

  for (let r = headerRow + 1; r < rows.length; r++) {
    const levelVal = evaluateCell(rows[r]?.[columns.level] ?? "", rows).trim();
    if (!levelVal || !selectedLevels.has(levelVal.toLowerCase())) continue;

    const item = evaluateCell(rows[r]?.[columns.item] ?? "", rows).trim();
    if (!item) continue;

    const owner = columns.owner >= 0 ? evaluateCell(rows[r]?.[columns.owner] ?? "", rows).trim() : "";
    const treatment = columns.treatment >= 0 ? evaluateCell(rows[r]?.[columns.treatment] ?? "", rows).trim() : "";
    const decision_needed = columns.decision >= 0 ? evaluateCell(rows[r]?.[columns.decision] ?? "", rows).trim() : "";

    const normItem = norm(item);
    const alreadyExists = existingSet.has(normItem) || seenInBatch.has(normItem);
    seenInBatch.add(normItem);

    out.push({
      rowIndex: r,
      level: levelVal,
      item,
      owner,
      treatment,
      decision_needed,
      alreadyExists,
    });
  }

  return out;
}
