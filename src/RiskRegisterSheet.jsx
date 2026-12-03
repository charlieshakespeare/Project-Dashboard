import { useState, useRef, useEffect, useMemo } from "react";
import {
  FileSpreadsheet, Upload, Download, Plus, Trash2, X, Search,
  Columns3, Rows3, Snowflake, Bold, Italic, Underline,
  AlignLeft, AlignCenter, AlignRight, WrapText,
  PaintBucket, Type, Undo2, Redo2, ArrowUpAZ, ArrowDownZA,
  Replace, Eraser, AlertTriangle,
} from "lucide-react";
import { evaluateCell, SUPPORTED_FORMULA_NAMES } from "./sheetFormulas.js";
import { importExcelFile, downloadRegisterAsXlsx } from "./excelCodec.js";
import { detectRiskSheet, getDistinctLevels, extractMatchingRisks } from "./riskExtraction.js";
import SyncHighRisksModal from "./SyncHighRisksModal.jsx";

const ACCENT = "#92D050";

const FILL_SWATCHES = [
  { label: "None", value: "" },
  { label: "Green (Low)", value: "#EAF6DA" },
  { label: "Amber (Medium)", value: "#FEF3C7" },
  { label: "Red (High)", value: "#FEE2E2" },
  { label: "Blue (Info)", value: "#DBEAFE" },
  { label: "Gray (Header)", value: "#F3F4F6" },
];

const TEXT_SWATCHES = [
  { label: "Default", value: "" },
  { label: "Green", value: "#166534" },
  { label: "Amber", value: "#92400E" },
  { label: "Red", value: "#B91C1C" },
  { label: "Blue", value: "#1D4ED8" },
  { label: "Muted", value: "#6B7280" },
];

/** Convert 0-based column index to Excel column letters (0 -> A, 25 -> Z, 26 -> AA). */
export function colIndexToLetter(index) {
  let n = index;
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

/** Normalize a 2D array into a rectangular grid of strings with at least 1x1 dimensions. */
export function normalizeRows(rawRows) {
  const rows = Array.isArray(rawRows) && rawRows.length > 0 ? rawRows : [[""]];
  const maxCols = Math.max(
    1,
    rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0)
  );
  return rows.map((r) => {
    const arr = Array.isArray(r) ? r : [];
    const out = new Array(maxCols);
    for (let c = 0; c < maxCols; c++) {
      const v = arr[c];
      out[c] = v === null || v === undefined ? "" : String(v);
    }
    return out;
  });
}

/** Shift persisted cell style keys ("r,c") when rows or columns are inserted/deleted. */
export function shiftStyles(styles, axis, atIndex, delta) {
  if (!styles || typeof styles !== "object") return {};
  const next = {};
  for (const [key, val] of Object.entries(styles)) {
    const [rStr, cStr] = key.split(",");
    let r = Number(rStr);
    let c = Number(cStr);
    if (Number.isNaN(r) || Number.isNaN(c)) continue;
    if (axis === "row") {
      if (delta < 0 && r === atIndex) continue;
      if (r >= atIndex) r += delta;
    } else {
      if (delta < 0 && c === atIndex) continue;
      if (c >= atIndex) c += delta;
    }
    if (r >= 0 && c >= 0) next[`${r},${c}`] = val;
  }
  return next;
}

function estimateColWidths(rows, wsCols) {
  const numCols = rows[0]?.length ?? 1;
  const sampleCount = Math.min(rows.length, 40);
  const widths = new Array(numCols);
  for (let c = 0; c < numCols; c++) {
    const meta = wsCols?.[c];
    if (meta?.wpx) {
      widths[c] = Math.min(420, Math.max(80, Math.round(meta.wpx)));
      continue;
    }
    if (meta?.wch) {
      widths[c] = Math.min(420, Math.max(80, Math.round(meta.wch * 8 + 20)));
      continue;
    }
    let maxLen = 8;
    for (let r = 0; r < sampleCount; r++) {
      const len = (rows[r]?.[c] ?? "").length;
      if (len > maxLen) maxLen = len;
    }
    widths[c] = Math.min(320, Math.max(100, maxLen * 7 + 24));
  }
  return widths;
}

/** Parse an ArrayBuffer (.xlsx, .xls, .csv) via SheetJS into our persisted register shape. */
export function parseWorkbookToRegister(arrayBuffer, fileName, XLSX) {
  const wb = XLSX.read(arrayBuffer, { type: "array", cellDates: false });
  const sheetNames = wb.SheetNames?.length ? wb.SheetNames : ["Sheet1"];
  const sheets = sheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const aoa = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false }) : [[""]];
    const rows = normalizeRows(aoa);
    const colWidths = estimateColWidths(rows, ws?.["!cols"]);
    return {
      name,
      frozenHeader: true,
      colWidths,
      styles: {},
      rows,
    };
  });
  return {
    fileName: fileName || "Risk-Register.xlsx",
    importedAt: new Date().toISOString(),
    activeSheet: 0,
    sheets,
  };
}

/** Convert our persisted register shape back into a SheetJS workbook. */
export function registerToWorkbook(register, XLSX) {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set();
  for (let i = 0; i < (register?.sheets?.length ?? 0); i++) {
    const sheet = register.sheets[i];
    const rows = normalizeRows(sheet.rows);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    if (Array.isArray(sheet.colWidths) && sheet.colWidths.length > 0) {
      ws["!cols"] = sheet.colWidths.map((wpx) => ({ wpx: Math.max(60, Number(wpx) || 120) }));
    }
    const base = (sheet.name || `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
    let safeName = base;
    let suffix = 2;
    while (usedNames.has(safeName.toLowerCase())) {
      const tail = ` (${suffix++})`;
      safeName = `${base.slice(0, 31 - tail.length)}${tail}`;
    }
    usedNames.add(safeName.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  }
  return wb;
}

/** Create a starter blank risk register sheet. */
export function createBlankRegister(projectName) {
  const headers = ["Risk ID", "Category", "Risk Description", "Likelihood", "Consequence", "Rating", "Mitigation / Treatment", "Owner", "Status"];
  const emptyRow = () => headers.map(() => "");
  const rows = [headers, ...Array.from({ length: 8 }, emptyRow)];
  return {
    fileName: `${(projectName || "Project").replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || "Project"}-Risk-Register.xlsx`,
    importedAt: new Date().toISOString(),
    activeSheet: 0,
    sheets: [
      {
        name: "Risk Register",
        frozenHeader: true,
        colWidths: [90, 130, 260, 110, 120, 100, 260, 130, 110],
        styles: {},
        rows,
      },
    ],
  };
}

/** Parse tab/newline-separated clipboard text (Excel/Sheets copy format) into a 2D array. */
export function parseClipboardGrid(text) {
  const cleaned = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = cleaned.endsWith("\n") ? cleaned.slice(0, -1).split("\n") : cleaned.split("\n");
  return lines.map((line) => line.split("\t"));
}

const MAX_HISTORY = 50;

export default function RiskRegisterSheet({ projectName, register, onChange, keyRisks = [], onSyncKeyRisks }) {
  const fileInputRef = useRef(null);
  const gridContainerRef = useRef(null);
  const editInputRef = useRef(null);
  const isDraggingRef = useRef(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [filter, setFilter] = useState("");

  // Multi-cell range selection: anchor -> focus
  const [anchor, setAnchor] = useState({ r: 0, c: 0 });
  const [focus, setFocus] = useState({ r: 0, c: 0 });
  const [editing, setEditing] = useState(null); // { r, c, value } | null

  // Undo / redo stacks (stores previous register snapshots)
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  // Toolbar popovers & Find/Replace
  const [openPicker, setOpenPicker] = useState(null); // "fill" | "text" | null
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findTerm, setFindTerm] = useState("");
  const [replaceTerm, setReplaceTerm] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [findStatus, setFindStatus] = useState("");

  const [confirmClear, setConfirmClear] = useState(false);
  const [renamingTab, setRenamingTab] = useState(null); // { idx, name } | null
  const [showSyncModal, setShowSyncModal] = useState(false);

  const sheets = register?.sheets ?? [];
  const activeIdx = Math.min(register?.activeSheet ?? 0, Math.max(0, sheets.length - 1));
  const sheet = sheets[activeIdx] ?? null;
  const rows = useMemo(() => (sheet ? normalizeRows(sheet.rows) : []), [sheet]);
  const styles = sheet?.styles ?? {};
  const rowHeights = sheet?.rowHeights ?? {};
  const merges = sheet?.merges ?? [];
  const numRows = rows.length;
  const numCols = rows[0]?.length ?? 0;

  // Build merge lookup maps (only active when no row filter is applied)
  const mergeMap = useMemo(() => {
    const masters = new Map(); // "r,c" -> { rowSpan, colSpan }
    const covered = new Set(); // "r,c" slave cells to skip
    if (filter.trim()) return { masters, covered };
    for (const m of merges) {
      if (!m || m.r1 < 0 || m.c1 < 0 || m.r1 >= numRows || m.c1 >= numCols) continue;
      const r2 = Math.min(m.r2, numRows - 1);
      const c2 = Math.min(m.c2, numCols - 1);
      if (r2 === m.r1 && c2 === m.c1) continue;
      masters.set(`${m.r1},${m.c1}`, { rowSpan: r2 - m.r1 + 1, colSpan: c2 - m.c1 + 1 });
      for (let r = m.r1; r <= r2; r++) {
        for (let c = m.c1; c <= c2; c++) {
          if (r !== m.r1 || c !== m.c1) covered.add(`${r},${c}`);
        }
      }
    }
    return { masters, covered };
  }, [merges, numRows, numCols, filter]);
  const colWidths = useMemo(() => {
    if (!sheet) return [];
    const base = Array.isArray(sheet.colWidths) ? sheet.colWidths : [];
    return Array.from({ length: numCols }, (_, c) => base[c] ?? 140);
  }, [sheet, numCols]);

  // Normalized selection rectangle
  const sel = useMemo(() => ({
    r1: Math.min(anchor.r, focus.r),
    r2: Math.max(anchor.r, focus.r),
    c1: Math.min(anchor.c, focus.c),
    c2: Math.max(anchor.c, focus.c),
  }), [anchor, focus]);

  const selectSingle = (r, c) => {
    const pos = {
      r: Math.min(Math.max(0, r), Math.max(0, numRows - 1)),
      c: Math.min(Math.max(0, c), Math.max(0, numCols - 1)),
    };
    setAnchor(pos);
    setFocus(pos);
  };

  // End mouse drag selection anywhere on window
  useEffect(() => {
    const onUp = () => { isDraggingRef.current = false; };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  // Close color pickers when clicking outside
  useEffect(() => {
    if (!openPicker) return;
    const onDown = () => setOpenPicker(null);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [openPicker]);

  // Clamp selection when switching sheets or deleting rows/cols.
  useEffect(() => {
    if (!sheet) return;
    const clamp = (p) => ({
      r: Math.min(Math.max(0, p.r), Math.max(0, numRows - 1)),
      c: Math.min(Math.max(0, p.c), Math.max(0, numCols - 1)),
    });
    setAnchor((prev) => clamp(prev));
    setFocus((prev) => clamp(prev));
    setEditing(null);
  }, [activeIdx, numRows, numCols, sheet]);

  // Focus inline cell editor when entering edit mode.
  useEffect(() => {
    if (editing && editInputRef.current) {
      const el = editInputRef.current;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing?.r, editing?.c]);

  const commitChange = (nextRegister, recordHistory = true) => {
    if (recordHistory && register) {
      setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), register]);
      setRedoStack([]);
    }
    onChange(nextRegister);
  };

  const handleUndo = () => {
    if (!undoStack.length || !register) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), register]);
    onChange(prev);
  };

  const handleRedo = () => {
    if (!redoStack.length || !register) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), register]);
    onChange(next);
  };

  const updateRegister = (updater, recordHistory = true) => {
    if (!register) return;
    commitChange(updater(register), recordHistory);
  };

  const updateActiveSheet = (sheetUpdater, recordHistory = true) => {
    updateRegister((reg) => {
      const idx = Math.min(reg.activeSheet ?? 0, Math.max(0, reg.sheets.length - 1));
      const nextSheets = reg.sheets.map((s, i) => (i === idx ? sheetUpdater(s) : s));
      return { ...reg, sheets: nextSheets };
    }, recordHistory);
  };

  const handleImportFile = async (file) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const buf = await file.arrayBuffer();
      const next = await importExcelFile(buf, file.name);
      // Automatically open on the detected Risk Register sheet if present
      const det = detectRiskSheet(next);
      if (det.score > 0 && det.sheetIndex > 0) {
        next.activeSheet = det.sheetIndex;
      }
      commitChange(next, Boolean(register));
      setAnchor({ r: 0, c: 0 });
      setFocus({ r: 0, c: 0 });
      setEditing(null);
      setFilter("");
      setConfirmClear(false);

      // If High risks are detected, open the Sync High Risks review modal automatically
      if (onSyncKeyRisks && det.columns.level >= 0 && det.columns.item >= 0) {
        const sheetRows = next.sheets[det.sheetIndex]?.rows ?? [];
        const highLevels = new Set(
          getDistinctLevels(sheetRows, det.headerRow, det.columns.level)
            .filter((l) => l.isHighDefault)
            .map((l) => l.key)
        );
        if (highLevels.size > 0) {
          const matches = extractMatchingRisks(sheetRows, {
            headerRow: det.headerRow,
            columns: det.columns,
            selectedLevels: highLevels,
            existingKeyRisks: keyRisks,
          });
          if (matches.length > 0) setShowSyncModal(true);
        }
      }
    } catch (e) {
      setError(`Could not read "${file.name}": ${e.message || "invalid spreadsheet file"}`);
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleExport = async () => {
    if (!register) return;
    setBusy(true);
    setError("");
    try {
      await downloadRegisterAsXlsx(register);
    } catch (e) {
      setError(`Export failed: ${e.message || "unknown error"}`);
    } finally {
      setBusy(false);
    }
  };

  const setCellValue = (r, c, value) => {
    updateActiveSheet((s) => {
      const nextRows = normalizeRows(s.rows).map((row) => row.slice());
      if (!nextRows[r]) return s;
      nextRows[r][c] = value;
      return { ...s, rows: nextRows };
    });
  };

  const clearSelectedRange = () => {
    updateActiveSheet((s) => {
      const nextRows = normalizeRows(s.rows).map((row) => row.slice());
      for (let r = sel.r1; r <= sel.r2; r++) {
        for (let c = sel.c1; c <= sel.c2; c++) {
          if (nextRows[r]) nextRows[r][c] = "";
        }
      }
      return { ...s, rows: nextRows };
    });
  };

  const applyRangeStyle = (patchOrFn) => {
    updateActiveSheet((s) => {
      const nextStyles = { ...(s.styles ?? {}) };
      for (let r = sel.r1; r <= sel.r2; r++) {
        for (let c = sel.c1; c <= sel.c2; c++) {
          const key = `${r},${c}`;
          const cur = nextStyles[key] ?? {};
          const updated = typeof patchOrFn === "function" ? patchOrFn(cur) : { ...cur, ...patchOrFn };
          // Clean empty values
          const cleaned = {};
          for (const [k, v] of Object.entries(updated)) {
            if (v !== false && v !== "" && v !== undefined && v !== null) cleaned[k] = v;
          }
          if (Object.keys(cleaned).length === 0) delete nextStyles[key];
          else nextStyles[key] = cleaned;
        }
      }
      return { ...s, styles: nextStyles };
    });
  };

  const clearRangeFormatting = () => {
    updateActiveSheet((s) => {
      const nextStyles = { ...(s.styles ?? {}) };
      for (let r = sel.r1; r <= sel.r2; r++) {
        for (let c = sel.c1; c <= sel.c2; c++) {
          delete nextStyles[`${r},${c}`];
        }
      }
      return { ...s, styles: nextStyles };
    });
  };

  const sortByColumn = (colIdx, direction) => {
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows);
      const startRow = s.frozenHeader && norm.length > 1 ? 1 : 0;
      const head = norm.slice(0, startRow);
      const bodyWithIdx = norm.slice(startRow).map((row, idx) => ({ row, origIdx: startRow + idx }));
      bodyWithIdx.sort((a, b) => {
        const av = evaluateCell(a.row[colIdx] ?? "", norm);
        const bv = evaluateCell(b.row[colIdx] ?? "", norm);
        const aEmpty = av.trim() === "";
        const bEmpty = bv.trim() === "";
        if (aEmpty && bEmpty) return 0;
        if (aEmpty) return 1; // keep blanks at bottom
        if (bEmpty) return -1;
        const cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
        return direction === "asc" ? cmp : -cmp;
      });
      const nextRows = [...head, ...bodyWithIdx.map((x) => x.row)];
      // Remap row styles to follow sorted rows
      const oldStyles = s.styles ?? {};
      const nextStyles = {};
      for (let r = 0; r < startRow; r++) {
        for (let c = 0; c < (norm[0]?.length ?? 0); c++) {
          if (oldStyles[`${r},${c}`]) nextStyles[`${r},${c}`] = oldStyles[`${r},${c}`];
        }
      }
      bodyWithIdx.forEach((entry, i) => {
        const newR = startRow + i;
        for (let c = 0; c < (norm[0]?.length ?? 0); c++) {
          if (oldStyles[`${entry.origIdx},${c}`]) {
            nextStyles[`${newR},${c}`] = oldStyles[`${entry.origIdx},${c}`];
          }
        }
      });
      return { ...s, rows: nextRows, styles: nextStyles };
    });
  };

  const commitEdit = (moveDir) => {
    if (!editing) return;
    const { r, c, value } = editing;
    if ((rows[r]?.[c] ?? "") !== value) {
      setCellValue(r, c, value);
    }
    setEditing(null);
    if (moveDir === "down") {
      if (r + 1 >= numRows) addRowAt(numRows);
      setAnchor({ r: r + 1, c });
      setFocus({ r: r + 1, c });
    } else if (moveDir === "right") {
      selectSingle(r, Math.min(numCols - 1, c + 1));
    } else if (moveDir === "left") {
      selectSingle(r, Math.max(0, c - 1));
    }
    requestAnimationFrame(() => gridContainerRef.current?.focus({ preventScroll: true }));
  };

  const addRowAt = (atIndex) => {
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows);
      const cols = norm[0]?.length ?? 1;
      const blank = Array.from({ length: cols }, () => "");
      const nextRows = [...norm.slice(0, atIndex), blank, ...norm.slice(atIndex)];
      return { ...s, rows: nextRows, styles: shiftStyles(s.styles, "row", atIndex, 1) };
    });
  };

  const deleteRowAt = (atIndex) => {
    if (numRows <= 1) return;
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows);
      const nextRows = norm.filter((_, i) => i !== atIndex);
      return {
        ...s,
        rows: nextRows.length ? nextRows : [Array.from({ length: norm[0]?.length ?? 1 }, () => "")],
        styles: shiftStyles(s.styles, "row", atIndex, -1),
      };
    });
  };

  const addColAt = (atIndex) => {
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows);
      const nextRows = norm.map((row) => [...row.slice(0, atIndex), "", ...row.slice(atIndex)]);
      const widths = Array.from({ length: norm[0]?.length ?? 1 }, (_, i) => s.colWidths?.[i] ?? 140);
      const nextWidths = [...widths.slice(0, atIndex), 140, ...widths.slice(atIndex)];
      return { ...s, rows: nextRows, colWidths: nextWidths, styles: shiftStyles(s.styles, "col", atIndex, 1) };
    });
  };

  const deleteColAt = (atIndex) => {
    if (numCols <= 1) return;
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows);
      const nextRows = norm.map((row) => row.filter((_, i) => i !== atIndex));
      const widths = Array.from({ length: norm[0]?.length ?? 1 }, (_, i) => s.colWidths?.[i] ?? 140);
      const nextWidths = widths.filter((_, i) => i !== atIndex);
      return { ...s, rows: nextRows, colWidths: nextWidths, styles: shiftStyles(s.styles, "col", atIndex, -1) };
    });
  };

  const addSheet = () => {
    updateRegister((reg) => {
      const nextName = `Sheet${reg.sheets.length + 1}`;
      const newSheet = {
        name: nextName,
        frozenHeader: true,
        colWidths: [140, 140, 140, 140, 140],
        styles: {},
        rows: Array.from({ length: 8 }, () => ["", "", "", "", ""]),
      };
      return { ...reg, activeSheet: reg.sheets.length, sheets: [...reg.sheets, newSheet] };
    });
  };

  const deleteSheet = (idx) => {
    if (sheets.length <= 1) return;
    updateRegister((reg) => {
      const nextSheets = reg.sheets.filter((_, i) => i !== idx);
      const nextActive = Math.min(reg.activeSheet ?? 0, nextSheets.length - 1);
      return { ...reg, activeSheet: nextActive, sheets: nextSheets };
    });
  };

  const commitTabRename = () => {
    if (!renamingTab) return;
    const trimmed = renamingTab.name.trim();
    if (trimmed) {
      updateRegister((reg) => ({
        ...reg,
        sheets: reg.sheets.map((s, i) => (i === renamingTab.idx ? { ...s, name: trimmed } : s)),
      }));
    }
    setRenamingTab(null);
  };

  // Find & Replace helpers
  const findMatches = useMemo(() => {
    if (!findTerm) return [];
    const needle = matchCase ? findTerm : findTerm.toLowerCase();
    const out = [];
    for (let r = 0; r < numRows; r++) {
      for (let c = 0; c < numCols; c++) {
        const val = rows[r]?.[c] ?? "";
        const hay = matchCase ? val : val.toLowerCase();
        if (hay.includes(needle)) out.push({ r, c });
      }
    }
    return out;
  }, [rows, numRows, numCols, findTerm, matchCase]);

  const jumpToNextMatch = () => {
    if (!findMatches.length) { setFindStatus("No matches"); return; }
    const idx = findMatches.findIndex((m) => m.r > anchor.r || (m.r === anchor.r && m.c > anchor.c));
    const target = findMatches[idx === -1 ? 0 : idx];
    selectSingle(target.r, target.c);
    setFindStatus(`${(idx === -1 ? 0 : idx) + 1} of ${findMatches.length}`);
  };

  const replaceCurrentMatch = () => {
    if (!findTerm) return;
    const curVal = rows[anchor.r]?.[anchor.c] ?? "";
    const regex = new RegExp(findTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "g" : "gi");
    if (regex.test(curVal)) {
      setCellValue(anchor.r, anchor.c, curVal.replace(regex, replaceTerm));
      setFindStatus("Replaced cell");
    } else {
      jumpToNextMatch();
    }
  };

  const replaceAllMatches = () => {
    if (!findTerm) return;
    const regex = new RegExp(findTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "g" : "gi");
    let count = 0;
    updateActiveSheet((s) => {
      const nextRows = normalizeRows(s.rows).map((row) =>
        row.map((cell) => {
          if (regex.test(cell)) {
            count++;
            regex.lastIndex = 0;
            return cell.replace(regex, replaceTerm);
          }
          return cell;
        })
      );
      return { ...s, rows: nextRows };
    });
    setFindStatus(`Replaced in ${count} cell${count === 1 ? "" : "s"}`);
  };

  // Column drag-resize handler
  const startColResize = (colIdx, e) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = colWidths[colIdx] ?? 140;
    const onMove = (ev) => {
      const nextW = Math.min(600, Math.max(60, Math.round(startWidth + (ev.clientX - startX))));
      updateActiveSheet((s) => {
        const nextWidths = Array.from({ length: numCols }, (_, i) => s.colWidths?.[i] ?? 140);
        nextWidths[colIdx] = nextW;
        return { ...s, colWidths: nextWidths };
      }, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Active cell style (for toolbar highlight state)
  const anchorStyle = styles[`${anchor.r},${anchor.c}`] ?? {};
  const isWrapOn = anchorStyle.wrap !== "nowrap";

  // Keyboard navigation, shortcuts & copy/paste on the grid container
  const handleGridKeyDown = (e) => {
    if (editing || !sheet) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    if (mod && key === "z" && !e.shiftKey) { e.preventDefault(); handleUndo(); return; }
    if (mod && (key === "y" || (key === "z" && e.shiftKey))) { e.preventDefault(); handleRedo(); return; }
    if (mod && key === "b") { e.preventDefault(); applyRangeStyle({ bold: !anchorStyle.bold }); return; }
    if (mod && key === "i") { e.preventDefault(); applyRangeStyle({ italic: !anchorStyle.italic }); return; }
    if (mod && key === "u") { e.preventDefault(); applyRangeStyle({ underline: !anchorStyle.underline }); return; }
    if (mod && key === "h") { e.preventDefault(); setShowFindReplace((v) => !v); return; }
    if (mod && key === "c") {
      e.preventDefault();
      const lines = [];
      for (let r = sel.r1; r <= sel.r2; r++) {
        const vals = [];
        for (let c = sel.c1; c <= sel.c2; c++) {
          vals.push(evaluateCell(rows[r]?.[c] ?? "", rows));
        }
        lines.push(vals.join("\t"));
      }
      navigator.clipboard?.writeText(lines.join("\n")).catch(() => {});
      return;
    }

    const move = (dr, dc) => {
      if (e.shiftKey) {
        setFocus((prev) => ({
          r: Math.min(Math.max(0, prev.r + dr), numRows - 1),
          c: Math.min(Math.max(0, prev.c + dc), numCols - 1),
        }));
      } else {
        selectSingle(anchor.r + dr, anchor.c + dc);
      }
    };

    if (e.key === "ArrowDown") { e.preventDefault(); move(1, 0); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1, 0); }
    else if (e.key === "ArrowRight") { e.preventDefault(); move(0, 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); move(0, -1); }
    else if (e.key === "Tab") { e.preventDefault(); selectSingle(anchor.r, anchor.c + (e.shiftKey ? -1 : 1)); }
    else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      setEditing({ r: anchor.r, c: anchor.c, value: rows[anchor.r]?.[anchor.c] ?? "" });
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      clearSelectedRange();
    } else if (!mod && !e.altKey && e.key.length === 1) {
      e.preventDefault();
      setEditing({ r: anchor.r, c: anchor.c, value: e.key });
    }
  };

  const handleGridPaste = (e) => {
    if (editing || !sheet) return;
    const text = e.clipboardData?.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const pasted = parseClipboardGrid(text);
    const { r: startR, c: startC } = anchor;
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows).map((row) => row.slice());
      const neededRows = startR + pasted.length;
      const neededCols = Math.max(norm[0]?.length ?? 1, startC + Math.max(...pasted.map((p) => p.length)));
      while (norm.length < neededRows) norm.push(Array.from({ length: neededCols }, () => ""));
      for (let i = 0; i < norm.length; i++) {
        while (norm[i].length < neededCols) norm[i].push("");
      }
      for (let dr = 0; dr < pasted.length; dr++) {
        for (let dc = 0; dc < pasted[dr].length; dc++) {
          norm[startR + dr][startC + dc] = pasted[dr][dc];
        }
      }
      const nextWidths = Array.from({ length: neededCols }, (_, i) => s.colWidths?.[i] ?? 140);
      return { ...s, rows: norm, colWidths: nextWidths };
    });
  };

  // Filtered row indices (keep row 0 when frozenHeader is active)
  const visibleRowIndices = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows.map((_, i) => i);
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      if (i === 0 && sheet?.frozenHeader) {
        out.push(i);
        continue;
      }
      if (rows[i].some((cell) => evaluateCell(cell, rows).toLowerCase().includes(q) || cell.toLowerCase().includes(q))) {
        out.push(i);
      }
    }
    return out;
  }, [rows, filter, sheet?.frozenHeader]);

  const activeCellValue = rows[anchor.r]?.[anchor.c] ?? "";
  const activeCellRef = sel.r1 === sel.r2 && sel.c1 === sel.c2
    ? `${colIndexToLetter(sel.c1)}${sel.r1 + 1}`
    : `${colIndexToLetter(sel.c1)}${sel.r1 + 1}:${colIndexToLetter(sel.c2)}${sel.r2 + 1}`;

  const fmtBtnStyle = (active) => active
    ? { background: "#F1F8E6", borderColor: ACCENT, color: "#3F6B16" }
    : { background: "#fff", borderColor: "transparent", color: "#374151" };

  return (
    <div className="mt-5 rounded-lg border border-gray-200 bg-white overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,.ods"
        className="hidden"
        onChange={(e) => handleImportFile(e.target.files?.[0])}
      />

      {/* Top Header / File Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-2.5 bg-gray-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <FileSpreadsheet size={16} className="shrink-0" style={{ color: "#4F7A1F" }} />
          <span className="xb-head text-sm text-black">Risk register</span>
          {register && (
            <span className="truncate rounded bg-gray-200/70 px-2 py-0.5 text-[11px] text-gray-600" title={register.fileName}>
              {register.fileName} · {numRows}×{numCols}
            </span>
          )}
        </div>

        {register && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2 text-gray-400" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter rows…"
                className="w-36 rounded border border-gray-200 bg-white pl-7 pr-6 py-1 text-xs outline-none focus:border-gray-400"
              />
              {filter && (
                <button
                  type="button"
                  onClick={() => setFilter("")}
                  className="absolute right-1.5"
                  style={{ color: "#9ca3af" }}
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => addRowAt(numRows)}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50"
              title="Add row at bottom"
            >
              <Rows3 size={12} /> + Row
            </button>
            <button
              type="button"
              onClick={() => addColAt(numCols)}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50"
              title="Add column at right"
            >
              <Columns3 size={12} /> + Col
            </button>
            <button
              type="button"
              onClick={() => updateActiveSheet((s) => ({ ...s, frozenHeader: !s.frozenHeader }))}
              className="flex items-center gap-1 rounded border px-2 py-1 text-xs"
              style={sheet?.frozenHeader
                ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" }
                : { borderColor: "#e5e7eb", background: "#fff", color: "#4b5563" }}
              title="Freeze row 1 as header"
            >
              <Snowflake size={12} /> Freeze row 1
            </button>
            {onSyncKeyRisks && (
              <button
                type="button"
                onClick={() => setShowSyncModal(true)}
                className="flex items-center gap-1 rounded border px-2 py-1 text-xs xb-head"
                style={{ borderColor: "#fca5a5", background: "#FEF2F2", color: "#b91c1c" }}
                title="Detect High risks in this workbook and add them to Key risks / issues"
              >
                <AlertTriangle size={12} /> Sync High Risks
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50 disabled:opacity-50"
              title="Import a new Excel or CSV file (replaces current register)"
            >
              <Upload size={12} /> Import
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleExport}
              className="flex items-center gap-1 rounded px-2.5 py-1 text-xs xb-head disabled:opacity-50"
              style={{ background: ACCENT, color: "#000" }}
              title="Download edited workbook as .xlsx"
            >
              <Download size={12} /> Export .xlsx
            </button>
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="rounded p-1 hover:bg-red-50"
                style={{ color: "#9ca3af" }}
                title="Remove risk register"
              >
                <Trash2 size={13} />
              </button>
            ) : (
              <span className="flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => { commitChange(null); setConfirmClear(false); }}
                  className="xb-head"
                  style={{ color: "#dc2626" }}
                >
                  Remove
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  style={{ color: "#6b7280" }}
                >
                  Cancel
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")}><X size={13} /></button>
        </div>
      )}

      {/* Empty state / Dropzone */}
      {!register ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleImportFile(file);
          }}
          className={`flex flex-col items-center justify-center px-6 py-12 text-center transition-colors ${
            dragOver ? "bg-[#F1F8E6]" : "bg-white"
          }`}
        >
          <div className="grid h-11 w-11 place-items-center rounded-lg mb-3" style={{ background: "#F1F8E6", color: "#4F7A1F" }}>
            <FileSpreadsheet size={22} />
          </div>
          <p className="xb-head text-sm text-black">Import an Excel risk register</p>
          <p className="mt-1 max-w-md text-xs text-gray-500">
            Drag and drop an <span className="font-medium">.xlsx</span>, <span className="font-medium">.xls</span>, or <span className="font-medium">.csv</span> file here.
            All sheets, columns, and cell values are preserved and editable inline.
          </p>
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded px-3.5 py-2 text-xs xb-head disabled:opacity-50"
              style={{ background: ACCENT, color: "#000" }}
            >
              <Upload size={13} /> {busy ? "Importing…" : "Import Excel file"}
            </button>
            <button
              type="button"
              onClick={() => commitChange(createBlankRegister(projectName), false)}
              className="flex items-center gap-1.5 rounded border border-gray-200 bg-white px-3.5 py-2 text-xs hover:bg-gray-50"
            >
              <Plus size={13} /> Start blank sheet
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Excel Text Formatting Toolbar */}
          <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 bg-white px-3 py-1.5 text-xs">
            {/* Undo / Redo */}
            <button
              type="button"
              disabled={!undoStack.length}
              onClick={handleUndo}
              title="Undo (Ctrl/Cmd+Z)"
              className="rounded border border-transparent p-1.5 hover:bg-gray-100 disabled:opacity-35"
              style={{ color: "#374151" }}
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              disabled={!redoStack.length}
              onClick={handleRedo}
              title="Redo (Ctrl/Cmd+Y)"
              className="rounded border border-transparent p-1.5 hover:bg-gray-100 disabled:opacity-35"
              style={{ color: "#374151" }}
            >
              <Redo2 size={13} />
            </button>

            <span className="mx-1 h-4 w-px bg-gray-200" />

            {/* Bold / Italic / Underline */}
            <button
              type="button"
              onClick={() => applyRangeStyle({ bold: !anchorStyle.bold })}
              title="Bold (Ctrl/Cmd+B)"
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(!!anchorStyle.bold)}
            >
              <Bold size={13} />
            </button>
            <button
              type="button"
              onClick={() => applyRangeStyle({ italic: !anchorStyle.italic })}
              title="Italic (Ctrl/Cmd+I)"
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(!!anchorStyle.italic)}
            >
              <Italic size={13} />
            </button>
            <button
              type="button"
              onClick={() => applyRangeStyle({ underline: !anchorStyle.underline })}
              title="Underline (Ctrl/Cmd+U)"
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(!!anchorStyle.underline)}
            >
              <Underline size={13} />
            </button>

            <span className="mx-1 h-4 w-px bg-gray-200" />

            {/* Alignment */}
            <button
              type="button"
              onClick={() => applyRangeStyle({ align: "left" })}
              title="Align left"
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(!anchorStyle.align || anchorStyle.align === "left")}
            >
              <AlignLeft size={13} />
            </button>
            <button
              type="button"
              onClick={() => applyRangeStyle({ align: "center" })}
              title="Align center"
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(anchorStyle.align === "center")}
            >
              <AlignCenter size={13} />
            </button>
            <button
              type="button"
              onClick={() => applyRangeStyle({ align: "right" })}
              title="Align right"
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(anchorStyle.align === "right")}
            >
              <AlignRight size={13} />
            </button>

            {/* Wrap text */}
            <button
              type="button"
              onClick={() => applyRangeStyle({ wrap: isWrapOn ? "nowrap" : "" })}
              title={isWrapOn ? "Wrap text: ON (click for single-line)" : "Wrap text: OFF (click to wrap)"}
              className="rounded border p-1.5 hover:bg-gray-100"
              style={fmtBtnStyle(isWrapOn)}
            >
              <WrapText size={13} />
            </button>

            <span className="mx-1 h-4 w-px bg-gray-200" />

            {/* Fill Color Picker */}
            <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setOpenPicker(openPicker === "fill" ? null : "fill")}
                title="Cell fill color"
                className="flex items-center gap-1 rounded border border-transparent p-1.5 hover:bg-gray-100"
                style={{ color: "#374151" }}
              >
                <PaintBucket size={13} />
                <span
                  className="h-2.5 w-2.5 rounded-xs border border-gray-300"
                  style={{ background: anchorStyle.bg || "#ffffff" }}
                />
              </button>
              {openPicker === "fill" && (
                <div className="absolute left-0 top-full z-40 mt-1 flex items-center gap-1.5 rounded-md border border-gray-200 bg-white p-2 shadow-md">
                  {FILL_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      title={sw.label}
                      onClick={() => { applyRangeStyle({ bg: sw.value }); setOpenPicker(null); }}
                      className="h-5 w-5 rounded border border-gray-300 hover:scale-110 transition-transform"
                      style={{ background: sw.value || "#ffffff" }}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Text Color Picker */}
            <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setOpenPicker(openPicker === "text" ? null : "text")}
                title="Text color"
                className="flex items-center gap-1 rounded border border-transparent p-1.5 hover:bg-gray-100"
                style={{ color: "#374151" }}
              >
                <Type size={13} />
                <span
                  className="h-2.5 w-2.5 rounded-xs border border-gray-300"
                  style={{ background: anchorStyle.color || "#1f2937" }}
                />
              </button>
              {openPicker === "text" && (
                <div className="absolute left-0 top-full z-40 mt-1 flex items-center gap-1.5 rounded-md border border-gray-200 bg-white p-2 shadow-md">
                  {TEXT_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      title={sw.label}
                      onClick={() => { applyRangeStyle({ color: sw.value }); setOpenPicker(null); }}
                      className="h-5 w-5 rounded border border-gray-300 hover:scale-110 transition-transform"
                      style={{ background: sw.value || "#1f2937" }}
                    />
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={clearRangeFormatting}
              title="Clear formatting in selection"
              className="rounded border border-transparent p-1.5 hover:bg-gray-100"
              style={{ color: "#6b7280" }}
            >
              <Eraser size={13} />
            </button>

            <span className="mx-1 h-4 w-px bg-gray-200" />

            {/* Sort active column */}
            <button
              type="button"
              onClick={() => sortByColumn(anchor.c, "asc")}
              title={`Sort column ${colIndexToLetter(anchor.c)} A → Z`}
              className="flex items-center gap-1 rounded border border-transparent px-1.5 py-1 hover:bg-gray-100"
              style={{ color: "#374151" }}
            >
              <ArrowUpAZ size={13} />
            </button>
            <button
              type="button"
              onClick={() => sortByColumn(anchor.c, "desc")}
              title={`Sort column ${colIndexToLetter(anchor.c)} Z → A`}
              className="flex items-center gap-1 rounded border border-transparent px-1.5 py-1 hover:bg-gray-100"
              style={{ color: "#374151" }}
            >
              <ArrowDownZA size={13} />
            </button>

            <span className="mx-1 h-4 w-px bg-gray-200" />

            {/* Find & Replace toggle */}
            <button
              type="button"
              onClick={() => { setShowFindReplace((v) => !v); setFindStatus(""); }}
              title="Find & Replace (Ctrl/Cmd+H)"
              className="flex items-center gap-1 rounded border px-2 py-1"
              style={fmtBtnStyle(showFindReplace)}
            >
              <Replace size={12} /> Find &amp; Replace
            </button>
          </div>

          {/* Find & Replace Bar */}
          {showFindReplace && (
            <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs">
              <input
                type="text"
                value={findTerm}
                onChange={(e) => { setFindTerm(e.target.value); setFindStatus(""); }}
                onKeyDown={(e) => { if (e.key === "Enter") jumpToNextMatch(); }}
                placeholder="Find…"
                className="w-40 rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none focus:border-gray-400"
              />
              <input
                type="text"
                value={replaceTerm}
                onChange={(e) => setReplaceTerm(e.target.value)}
                placeholder="Replace with…"
                className="w-40 rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none focus:border-gray-400"
              />
              <label className="flex items-center gap-1 text-[11px] text-gray-600 select-none">
                <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />
                Match case
              </label>
              <button
                type="button"
                onClick={jumpToNextMatch}
                className="rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-100"
              >
                Next
              </button>
              <button
                type="button"
                onClick={replaceCurrentMatch}
                className="rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-100"
              >
                Replace
              </button>
              <button
                type="button"
                onClick={replaceAllMatches}
                className="rounded px-2 py-1 text-xs xb-head"
                style={{ background: ACCENT, color: "#000" }}
              >
                Replace all
              </button>
              {(findStatus || findTerm) && (
                <span className="text-[11px] text-gray-500">
                  {findStatus || `${findMatches.length} match${findMatches.length === 1 ? "" : "es"}`}
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowFindReplace(false)}
                className="ml-auto rounded p-1 hover:bg-gray-200"
                style={{ color: "#6b7280" }}
              >
                <X size={12} />
              </button>
            </div>
          )}

          {/* Formula / Cell Bar */}
          <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-1.5">
            <span className="min-w-[48px] shrink-0 rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-center font-mono text-xs text-gray-600">
              {activeCellRef}
            </span>
            <span
              className="shrink-0 font-serif italic text-xs text-gray-400 select-none"
              title={`Supports text formulas starting with = : ${SUPPORTED_FORMULA_NAMES.join(", ")} and & concatenation. Press Alt+Enter for line breaks.`}
            >
              fx
            </span>
            <input
              type="text"
              value={editing ? editing.value : activeCellValue}
              onChange={(e) => {
                const v = e.target.value;
                if (editing) setEditing({ ...editing, value: v });
                else setCellValue(anchor.r, anchor.c, v);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (editing) commitEdit("down");
                  else selectSingle(Math.min(numRows - 1, anchor.r + 1), anchor.c);
                } else if (e.key === "Escape" && editing) {
                  setEditing(null);
                }
              }}
              placeholder="Enter text or formula (e.g. =UPPER(A2), =CONCAT(A2, &quot; - &quot;, B2))…"
              className="flex-1 min-w-0 rounded border border-transparent px-2 py-0.5 text-xs outline-none focus:border-gray-300 focus:bg-gray-50/50"
            />
          </div>

          {/* Spreadsheet Grid */}
          <div
            ref={gridContainerRef}
            tabIndex={0}
            onKeyDown={handleGridKeyDown}
            onPaste={handleGridPaste}
            className="relative overflow-auto outline-none bg-white"
            style={{ maxHeight: "62vh" }}
          >
            <table className="border-collapse table-fixed" style={{ width: colWidths.reduce((a, b) => a + b, 48) }}>
              <colgroup>
                <col style={{ width: 48 }} />
                {colWidths.map((w, c) => <col key={c} style={{ width: w }} />)}
              </colgroup>
              <thead className="sticky top-0 z-20">
                <tr className="bg-gray-100 text-[11px] text-gray-500 select-none">
                  <th className="sticky left-0 z-30 border-b border-r border-gray-300 bg-gray-100 p-0 text-center font-normal" />
                  {colWidths.map((_, c) => {
                    const colSelected = c >= sel.c1 && c <= sel.c2;
                    return (
                      <th
                        key={c}
                        onClick={() => { setAnchor({ r: 0, c }); setFocus({ r: numRows - 1, c }); }}
                        title={`Click to select column ${colIndexToLetter(c)}`}
                        className={`group relative border-b border-r border-gray-300 px-2 py-1 text-center font-medium cursor-pointer ${
                          colSelected ? "bg-[#EAF6DA] text-[#3F6B16]" : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        <span>{colIndexToLetter(c)}</span>
                        {numCols > 1 && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); deleteColAt(c); }}
                            title={`Delete column ${colIndexToLetter(c)}`}
                            className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 rounded p-0.5 hover:bg-red-100"
                            style={{ color: "#9ca3af" }}
                          >
                            <X size={10} />
                          </button>
                        )}
                        <div
                          onMouseDown={(e) => startColResize(c, e)}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#92D050]"
                        />
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleRowIndices.map((r) => {
                  const row = rows[r];
                  const isFrozenHeader = r === 0 && sheet?.frozenHeader;
                  const rowSelected = r >= sel.r1 && r <= sel.r2;
                  const rowH = rowHeights[r];
                  return (
                    <tr
                      key={r}
                      className={isFrozenHeader ? "sticky z-10 bg-gray-50 shadow-[0_1px_0_0_#d1d5db]" : ""}
                      style={{
                        ...(isFrozenHeader ? { top: 25 } : undefined),
                        ...(rowH ? { height: rowH } : undefined),
                      }}
                    >
                      {/* Row number gutter */}
                      <td
                        onClick={() => { setAnchor({ r, c: 0 }); setFocus({ r, c: numCols - 1 }); }}
                        title={`Click to select row ${r + 1}`}
                        className={`group sticky left-0 z-10 border-b border-r border-gray-300 px-1 py-0 text-center text-[11px] select-none cursor-pointer ${
                          rowSelected ? "bg-[#EAF6DA] text-[#3F6B16] font-semibold" : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        <div className="relative flex items-center justify-center h-full min-h-[28px]">
                          <span className="group-hover:opacity-0">{r + 1}</span>
                          <div className="absolute inset-0 hidden group-hover:flex items-center justify-center gap-0.5 bg-gray-100">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); addRowAt(r + 1); }}
                              title="Insert row below"
                              className="rounded p-0.5 hover:bg-gray-200"
                              style={{ color: "#4b5563" }}
                            >
                              <Plus size={10} />
                            </button>
                            {numRows > 1 && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); deleteRowAt(r); }}
                                title={`Delete row ${r + 1}`}
                                className="rounded p-0.5 hover:bg-red-100"
                                style={{ color: "#dc2626" }}
                              >
                                <X size={10} />
                              </button>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Data cells */}
                      {row.map((cell, c) => {
                        const cellKey = `${r},${c}`;
                        if (mergeMap.covered.has(cellKey)) return null;
                        const span = mergeMap.masters.get(cellKey);
                        const isAnchor = anchor.r === r && anchor.c === c;
                        const inRange = r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2;
                        const isEd = editing && editing.r === r && editing.c === c;
                        const cellStyle = styles[cellKey] ?? {};
                        const displayVal = evaluateCell(cell, rows);
                        const isFindHit = findTerm && (matchCase
                          ? cell.includes(findTerm)
                          : cell.toLowerCase().includes(findTerm.toLowerCase()));

                        const bg = cellStyle.bg
                          || (isFindHit ? "#FEF9C3" : isFrozenHeader ? "#F9FAFB" : "#FFFFFF");
                        const tdStyle = {
                          backgroundColor: inRange && !isAnchor && !cellStyle.bg ? "#F1F8E6" : bg,
                          color: cellStyle.color || "#1f2937",
                          fontWeight: cellStyle.bold || isFrozenHeader ? 600 : undefined,
                          fontStyle: cellStyle.italic ? "italic" : undefined,
                          textDecoration: cellStyle.underline ? "underline" : undefined,
                          fontSize: cellStyle.fontSize ? `${Math.round(cellStyle.fontSize * 1.15)}px` : undefined,
                          textAlign: cellStyle.align || "left",
                          verticalAlign: cellStyle.valign || "top",
                          boxShadow: isAnchor
                            ? `inset 0 0 0 2px ${ACCENT}`
                            : inRange
                              ? `inset 0 0 0 1px rgba(146,208,80,0.65)`
                              : undefined,
                        };

                        return (
                          <td
                            key={c}
                            rowSpan={span?.rowSpan}
                            colSpan={span?.colSpan}
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              if (editing && (editing.r !== r || editing.c !== c)) {
                                commitEdit();
                              }
                              if (e.shiftKey) {
                                setFocus({ r, c });
                              } else {
                                setAnchor({ r, c });
                                setFocus({ r, c });
                                isDraggingRef.current = true;
                              }
                            }}
                            onMouseEnter={() => {
                              if (isDraggingRef.current) setFocus({ r, c });
                            }}
                            onDoubleClick={() => {
                              setAnchor({ r, c });
                              setFocus({ r, c });
                              setEditing({ r, c, value: cell });
                            }}
                            className="relative border-b border-r border-gray-200 p-0 text-xs"
                            style={tdStyle}
                          >
                            {isEd ? (
                              <textarea
                                ref={editInputRef}
                                rows={Math.max(1, (editing.value.match(/\n/g)?.length ?? 0) + 1)}
                                value={editing.value}
                                onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                                onBlur={() => commitEdit()}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && (e.altKey || e.shiftKey)) {
                                    e.preventDefault();
                                    const el = e.currentTarget;
                                    const start = el.selectionStart ?? editing.value.length;
                                    const end = el.selectionEnd ?? editing.value.length;
                                    const next = editing.value.slice(0, start) + "\n" + editing.value.slice(end);
                                    setEditing({ ...editing, value: next });
                                    requestAnimationFrame(() => el.setSelectionRange(start + 1, start + 1));
                                  } else if (e.key === "Enter") {
                                    e.preventDefault();
                                    commitEdit("down");
                                  } else if (e.key === "Tab") {
                                    e.preventDefault();
                                    commitEdit(e.shiftKey ? "left" : "right");
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    setEditing(null);
                                    requestAnimationFrame(() => gridContainerRef.current?.focus({ preventScroll: true }));
                                  }
                                }}
                                className="block w-full min-h-[28px] resize-none px-2 py-1 text-xs bg-white text-black outline-none"
                              />
                            ) : (
                              <div
                                className={`min-h-[28px] px-2 py-1 cursor-cell ${
                                  cellStyle.wrap === "nowrap"
                                    ? "truncate whitespace-nowrap"
                                    : "whitespace-pre-wrap break-words"
                                }`}
                                title={cell.startsWith("=") ? `${displayVal} (${cell})` : displayVal}
                              >
                                {displayVal}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {visibleRowIndices.length === 0 && (
                  <tr>
                    <td colSpan={numCols + 1} className="px-4 py-6 text-center text-xs text-gray-400">
                      No rows match &ldquo;{filter}&rdquo;.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Sheet Tabs Bar */}
          <div className="flex items-center gap-1 border-t border-gray-200 bg-gray-100 px-2 py-1.5 overflow-x-auto">
            {sheets.map((s, idx) => {
              const isActive = idx === activeIdx;
              const isRenaming = renamingTab?.idx === idx;
              return (
                <div
                  key={`${s.name}-${idx}`}
                  className={`flex items-center gap-1 rounded-t border px-2.5 py-1 text-xs ${
                    isActive
                      ? "bg-white border-gray-300 xb-head text-black shadow-2xs"
                      : "bg-gray-100 border-transparent text-gray-600 hover:bg-gray-200/70"
                  }`}
                  style={isActive ? { borderBottomColor: ACCENT, borderBottomWidth: 2 } : undefined}
                >
                  {isRenaming ? (
                    <input
                      autoFocus
                      type="text"
                      value={renamingTab.name}
                      onChange={(e) => setRenamingTab({ ...renamingTab, name: e.target.value })}
                      onBlur={commitTabRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitTabRename();
                        if (e.key === "Escape") setRenamingTab(null);
                      }}
                      className="w-24 bg-white px-1 text-xs outline-none border border-gray-300 rounded"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateRegister((reg) => ({ ...reg, activeSheet: idx }), false)}
                      onDoubleClick={() => setRenamingTab({ idx, name: s.name })}
                      title="Click to switch sheet, double-click to rename"
                      className="max-w-[160px] truncate"
                    >
                      {s.name}
                    </button>
                  )}
                  {isActive && sheets.length > 1 && !isRenaming && (
                    <button
                      type="button"
                      onClick={() => deleteSheet(idx)}
                      title={`Delete sheet "${s.name}"`}
                      className="rounded p-0.5 hover:bg-gray-200"
                      style={{ color: "#9ca3af" }}
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={addSheet}
              title="Add sheet"
              className="flex items-center justify-center rounded p-1 hover:bg-gray-200"
              style={{ color: "#4b5563" }}
            >
              <Plus size={13} />
            </button>
          </div>
        </>
      )}

      {showSyncModal && register && onSyncKeyRisks && (
        <SyncHighRisksModal
          register={register}
          existingKeyRisks={keyRisks}
          onSync={onSyncKeyRisks}
          onClose={() => setShowSyncModal(false)}
        />
      )}
    </div>
  );
}
