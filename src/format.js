/** Shared money display/parsing — the only place these rules should live. */

// >=1m: up to 2 decimals, trailing zeros trimmed ($3.95m, $10.2m, $17.2m).
// >=1k: no decimals ($840k). <1k: plain number ($560). null/blank: "—".
export function formatMoney(value) {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (Number.isNaN(num)) return "—";
  const abs = Math.abs(num);
  if (abs >= 1_000_000) return `$${(num / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}m`;
  if (abs >= 1_000) return `$${Math.round(num / 1_000)}k`;
  return `$${Math.round(num)}`;
}

// Accepts plain numbers or shorthand like "3.95m" / "840k" (with an optional
// leading "$") and returns the full raw number, or null if unparseable/empty.
export function parseMoneyInput(input) {
  if (input === null || input === undefined) return null;
  const trimmed = String(input).trim();
  if (trimmed === "") return null;
  const match = trimmed.match(/^\$?(-?[\d.]+)\s*([km])?$/i);
  if (!match) return null;
  const num = Number(match[1]);
  if (Number.isNaN(num)) return null;
  const suffix = match[2]?.toLowerCase();
  if (suffix === "k") return num * 1_000;
  if (suffix === "m") return num * 1_000_000;
  return num;
}
