// Lightweight, safe Excel formula evaluator focused on text functions
// (no eval / new Function). Supports cell refs (A1), ranges (A1:B5),
// string concatenation (&), basic comparisons, and common Excel text functions.

function letterToColIndex(letters) {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

const CELL_REF_RE = /^\$?([A-Za-z]+)\$?(\d+)$/;
const RANGE_REF_RE = /^\$?([A-Za-z]+)\$?(\d+):\$?([A-Za-z]+)\$?(\d+)$/;

function tokenize(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') {
      let str = "";
      i++;
      while (i < expr.length) {
        if (expr[i] === '"' && expr[i + 1] === '"') {
          str += '"';
          i += 2;
        } else if (expr[i] === '"') {
          i++;
          break;
        } else {
          str += expr[i++];
        }
      }
      tokens.push({ type: "string", value: str });
      continue;
    }
    if (/[0-9.]/.test(ch) && (ch !== "." || /[0-9]/.test(expr[i + 1] ?? ""))) {
      let num = "";
      while (i < expr.length && /[0-9.]/.test(expr[i])) num += expr[i++];
      tokens.push({ type: "number", value: Number(num) });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if ("(),&+-*/=<>".includes(ch)) {
      tokens.push({ type: ch === "(" || ch === ")" || ch === "," ? ch : "op", value: ch });
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let ident = "";
      while (i < expr.length && /[A-Za-z0-9_$:]/.test(expr[i])) ident += expr[i++];
      tokens.push({ type: "ident", value: ident });
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  return tokens;
}

function toStr(val) {
  if (Array.isArray(val)) return val.map(toStr).join("");
  if (val === null || val === undefined) return "";
  if (typeof val === "boolean") return val ? "TRUE" : "FALSE";
  return String(val);
}

function toNum(val) {
  if (typeof val === "number") return val;
  if (typeof val === "boolean") return val ? 1 : 0;
  const n = Number(String(val ?? "").trim());
  return Number.isNaN(n) ? 0 : n;
}

function flattenArgs(args) {
  const out = [];
  for (const a of args) {
    if (Array.isArray(a)) out.push(...a);
    else out.push(a);
  }
  return out;
}

const FUNCTIONS = {
  CONCAT: (args) => flattenArgs(args).map(toStr).join(""),
  CONCATENATE: (args) => flattenArgs(args).map(toStr).join(""),
  TEXTJOIN: (args) => {
    const delim = toStr(args[0] ?? "");
    const ignoreEmpty = Boolean(args[1]);
    const items = flattenArgs(args.slice(2)).map(toStr);
    return (ignoreEmpty ? items.filter((s) => s !== "") : items).join(delim);
  },
  LEFT: (args) => {
    const s = toStr(args[0] ?? "");
    const n = args.length > 1 ? Math.max(0, Math.floor(toNum(args[1]))) : 1;
    return s.slice(0, n);
  },
  RIGHT: (args) => {
    const s = toStr(args[0] ?? "");
    const n = args.length > 1 ? Math.max(0, Math.floor(toNum(args[1]))) : 1;
    return n === 0 ? "" : s.slice(-n);
  },
  MID: (args) => {
    const s = toStr(args[0] ?? "");
    const start = Math.max(1, Math.floor(toNum(args[1] ?? 1))) - 1;
    const count = Math.max(0, Math.floor(toNum(args[2] ?? 0)));
    return s.slice(start, start + count);
  },
  LEN: (args) => toStr(args[0] ?? "").length,
  UPPER: (args) => toStr(args[0] ?? "").toUpperCase(),
  LOWER: (args) => toStr(args[0] ?? "").toLowerCase(),
  PROPER: (args) =>
    toStr(args[0] ?? "").replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()),
  TRIM: (args) => toStr(args[0] ?? "").trim().replace(/\s+/g, " "),
  SUBSTITUTE: (args) => {
    const text = toStr(args[0] ?? "");
    const oldText = toStr(args[1] ?? "");
    const newText = toStr(args[2] ?? "");
    if (!oldText) return text;
    if (args.length >= 4) {
      const target = Math.floor(toNum(args[3]));
      let count = 0;
      let idx = 0;
      while ((idx = text.indexOf(oldText, idx)) !== -1) {
        count++;
        if (count === target) {
          return text.slice(0, idx) + newText + text.slice(idx + oldText.length);
        }
        idx += oldText.length;
      }
      return text;
    }
    return text.split(oldText).join(newText);
  },
  REPLACE: (args) => {
    const text = toStr(args[0] ?? "");
    const start = Math.max(1, Math.floor(toNum(args[1] ?? 1))) - 1;
    const count = Math.max(0, Math.floor(toNum(args[2] ?? 0)));
    const replacement = toStr(args[3] ?? "");
    return text.slice(0, start) + replacement + text.slice(start + count);
  },
  FIND: (args) => {
    const needle = toStr(args[0] ?? "");
    const haystack = toStr(args[1] ?? "");
    const start = Math.max(1, Math.floor(toNum(args[2] ?? 1))) - 1;
    const pos = haystack.indexOf(needle, start);
    if (pos === -1) return "#VALUE!";
    return pos + 1;
  },
  SEARCH: (args) => {
    const needle = toStr(args[0] ?? "").toLowerCase();
    const haystack = toStr(args[1] ?? "").toLowerCase();
    const start = Math.max(1, Math.floor(toNum(args[2] ?? 1))) - 1;
    const pos = haystack.indexOf(needle, start);
    if (pos === -1) return "#VALUE!";
    return pos + 1;
  },
  IF: (args) => {
    const cond = args[0];
    const truthy = typeof cond === "string"
      ? cond.toUpperCase() === "TRUE"
      : Boolean(cond);
    return truthy ? (args[1] ?? "") : (args[2] ?? "");
  },
  COUNTA: (args) => flattenArgs(args).filter((v) => toStr(v) !== "").length,
  COUNTIF: (args) => {
    const items = Array.isArray(args[0]) ? args[0] : [args[0]];
    const criteria = toStr(args[1] ?? "").toLowerCase();
    return items.filter((v) => toStr(v).toLowerCase() === criteria).length;
  },
  SUM: (args) => flattenArgs(args).reduce((acc, v) => acc + toNum(v), 0),
};

/**
 * Evaluate a cell value in the context of `rows` (2D array of strings).
 * Plain text passes through unchanged. Formulas starting with `=` are evaluated.
 */
export function evaluateCell(raw, rows, visited = new Set()) {
  if (typeof raw !== "string" || !raw.startsWith("=")) return raw ?? "";
  const expr = raw.slice(1).trim();
  if (!expr) return "";

  try {
    const tokens = tokenize(expr);
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    const resolveRef = (r, c) => {
      const key = `${r},${c}`;
      if (visited.has(key)) throw new Error("#REF!");
      const cellRaw = rows[r]?.[c] ?? "";
      if (typeof cellRaw === "string" && cellRaw.startsWith("=")) {
        const nextVisited = new Set(visited);
        nextVisited.add(key);
        return evaluateCell(cellRaw, rows, nextVisited);
      }
      return cellRaw;
    };

    const parseComparison = () => {
      let left = parseConcat();
      while (peek()?.type === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(peek().value)) {
        const op = consume().value;
        const right = parseConcat();
        const lStr = toStr(left).toLowerCase();
        const rStr = toStr(right).toLowerCase();
        const bothNum = left !== "" && right !== "" && !Number.isNaN(Number(left)) && !Number.isNaN(Number(right));
        const a = bothNum ? Number(left) : lStr;
        const b = bothNum ? Number(right) : rStr;
        if (op === "=") left = a === b;
        else if (op === "<>") left = a !== b;
        else if (op === "<") left = a < b;
        else if (op === ">") left = a > b;
        else if (op === "<=") left = a <= b;
        else if (op === ">=") left = a >= b;
      }
      return left;
    };

    const parseConcat = () => {
      let left = parseAddSub();
      while (peek()?.type === "op" && peek().value === "&") {
        consume();
        const right = parseAddSub();
        left = toStr(left) + toStr(right);
      }
      return left;
    };

    const parseAddSub = () => {
      let left = parseMulDiv();
      while (peek()?.type === "op" && (peek().value === "+" || peek().value === "-")) {
        const op = consume().value;
        const right = parseMulDiv();
        left = op === "+" ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
      }
      return left;
    };

    const parseMulDiv = () => {
      let left = parseUnary();
      while (peek()?.type === "op" && (peek().value === "*" || peek().value === "/")) {
        const op = consume().value;
        const right = parseUnary();
        if (op === "*") left = toNum(left) * toNum(right);
        else left = toNum(right) === 0 ? "#DIV/0!" : toNum(left) / toNum(right);
      }
      return left;
    };

    const parseUnary = () => {
      if (peek()?.type === "op" && peek().value === "-") {
        consume();
        return -toNum(parseUnary());
      }
      if (peek()?.type === "op" && peek().value === "+") {
        consume();
        return toNum(parseUnary());
      }
      return parsePrimary();
    };

    const parsePrimary = () => {
      const tok = peek();
      if (!tok) return "";
      if (tok.type === "string" || tok.type === "number") {
        consume();
        return tok.value;
      }
      if (tok.type === "(") {
        consume();
        const val = parseComparison();
        if (peek()?.type === ")") consume();
        return val;
      }
      if (tok.type === "ident") {
        consume();
        const upper = tok.value.toUpperCase();
        if (peek()?.type === "(") {
          consume();
          const args = [];
          if (peek()?.type !== ")") {
            args.push(parseComparison());
            while (peek()?.type === ",") {
              consume();
              args.push(parseComparison());
            }
          }
          if (peek()?.type === ")") consume();
          const fn = FUNCTIONS[upper];
          if (!fn) return "#NAME?";
          return fn(args);
        }
        if (upper === "TRUE") return true;
        if (upper === "FALSE") return false;
        const rangeMatch = tok.value.match(RANGE_REF_RE);
        if (rangeMatch) {
          const c1 = letterToColIndex(rangeMatch[1].toUpperCase());
          const r1 = parseInt(rangeMatch[2], 10) - 1;
          const c2 = letterToColIndex(rangeMatch[3].toUpperCase());
          const r2 = parseInt(rangeMatch[4], 10) - 1;
          const vals = [];
          for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
            for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
              vals.push(resolveRef(r, c));
            }
          }
          return vals;
        }
        const cellMatch = tok.value.match(CELL_REF_RE);
        if (cellMatch) {
          const c = letterToColIndex(cellMatch[1].toUpperCase());
          const r = parseInt(cellMatch[2], 10) - 1;
          return resolveRef(r, c);
        }
        return "#NAME?";
      }
      return "#ERROR!";
    };

    const result = parseComparison();
    return toStr(result);
  } catch (e) {
    return e.message === "#REF!" ? "#REF!" : "#ERROR!";
  }
}

export const SUPPORTED_FORMULA_NAMES = Object.keys(FUNCTIONS);
