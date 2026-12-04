import { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import {
  FileSpreadsheet, Upload, Download, Plus, Trash2, X, Search,
  Columns3, Rows3, Snowflake, Bold, Italic, Underline,
  AlignLeft, AlignCenter, AlignRight, WrapText,
  PaintBucket, Type, Undo2, Redo2, ArrowUpAZ, ArrowDownZA,
  Replace, Eraser, AlertTriangle, LayoutTemplate, SlidersHorizontal, ArrowUpDown,
  ZoomIn, ZoomOut,
} from "lucide-react";
import { evaluateCell, SUPPORTED_FORMULA_NAMES } from "./sheetFormulas.js";
import { importExcelFile, downloadRegisterAsXlsx } from "./excelCodec.js";
import { detectRiskSheet, getDistinctLevels, extractMatchingRisks } from "./riskExtraction.js";
import {
  DEFAULT_STATUS_PRESETS,
  SHOP_DRAWING_OUTCOMES,
  STATUS_PRESETS_BY_CATEGORY,
  extractTemplateWorkbook,
  getRegisterHeaderIndex,
  getShopDrawingSheetIndex,
  getStatusPillStyle,
  instantiateTemplateWorkbook,
  isPersonHeader,
  isShopDrawingOutcomeHeader,
  isStatusHeader,
  summarizeRegisterSheet,
} from "./registers/registerModel.js";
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
const ZOOM_LEVELS = [0.75, 0.85, 1, 1.15, 1.25, 1.5];

function readSavedZoom() {
  try {
    const raw = Number(localStorage.getItem("xb-register-zoom"));
    return ZOOM_LEVELS.includes(raw) ? raw : 1;
  } catch {
    return 1;
  }
}

export default function RiskRegisterSheet({
  projectName,
  register,
  onChange,
  keyRisks = [],
  onSyncKeyRisks,
  title = "Risk register",
  emptyHeading = "Import an Excel risk register",
  emptySubtext = null,
  createBlank = createBlankRegister,
  category = "risk",
  templates = [],
  onSaveTemplate,
  onDeleteTemplate,
  contacts = [],
  className = "mt-5",
}) {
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
  const [acCoords, setAcCoords] = useState(null);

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
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [showFormatBar, setShowFormatBar] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [zoom, setZoom] = useState(readSavedZoom);

  const updateZoom = (next) => {
    setZoom(next);
    try { localStorage.setItem("xb-register-zoom", String(next)); } catch { /* ignore */ }
  };
  const stepZoom = (dir) => {
    const idx = ZOOM_LEVELS.indexOf(zoom);
    const curIdx = idx === -1 ? ZOOM_LEVELS.indexOf(1) : idx;
    const nextIdx = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, curIdx + dir));
    updateZoom(ZOOM_LEVELS[nextIdx]);
  };
  const resetZoom = () => updateZoom(1);

  const sheets = register?.sheets ?? [];
  const activeIdx = Math.min(register?.activeSheet ?? 0, Math.max(0, sheets.length - 1));
  const sheet = sheets[activeIdx] ?? null;
  const rows = useMemo(() => (sheet ? normalizeRows(sheet.rows) : []), [sheet]);
  const headerIndex = getRegisterHeaderIndex(rows, category);
  const headers = rows[headerIndex];
  const styles = sheet?.styles ?? {};
  const rowHeights = sheet?.rowHeights ?? {};
  const merges = sheet?.merges ?? [];
  const numRows = rows.length;
  const numCols = rows[0]?.length ?? 0;

  // Build merge lookup maps (only active when no row/status filter is applied,
  // and clamped so header merges never span across <thead> into <tbody>).
  const mergeMap = useMemo(() => {
    const masters = new Map(); // "r,c" -> { rowSpan, colSpan }
    const covered = new Set(); // "r,c" slave cells to skip
    if (filter.trim() || statusFilter) return { masters, covered };
    for (const m of merges) {
      if (!m || m.r1 < 0 || m.c1 < 0 || m.r1 >= numRows || m.c1 >= numCols) continue;
      const r2 = m.r1 === 0 ? 0 : Math.min(m.r2, numRows - 1);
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
  }, [merges, numRows, numCols, filter, statusFilter]);
  const colWidths = useMemo(() => {
    if (!sheet) return [];
    const base = Array.isArray(sheet.colWidths) ? sheet.colWidths : [];
    return Array.from({ length: numCols }, (_, c) => base[c] ?? 140);
  }, [sheet, numCols]);
  const gutterWidth = Math.round(32 * zoom);
  const scaledColWidths = useMemo(
    () => colWidths.map((w) => Math.max(48, Math.round(w * zoom))),
    [colWidths, zoom],
  );
  const baseFontPx = Math.max(9, Math.round(12 * zoom));
  const pillFontPx = Math.max(9, Math.round(11 * zoom));
  const cellPadX = Math.max(6, Math.round(10 * zoom));
  const cellPadY = Math.max(3, Math.round(5 * zoom));
  const minRowH = Math.max(24, Math.round(30 * zoom));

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

  const showContactAutocomplete = Boolean(
    editing
    && editing.r > headerIndex
    && contacts.length > 0
    && isPersonHeader(headers?.[editing.c])
  );

  const isOutcomeColumn = (c) => category === "shop-drawings" && isShopDrawingOutcomeHeader(headers?.[c]);
  const isStatusColumn = (c) => isStatusHeader(headers?.[c]) || isOutcomeColumn(c);
  const showStatusPicker = Boolean(
    editing
    && editing.r > headerIndex
    && isStatusColumn(editing.c)
    && !(sheet?.statusColumns ?? []).includes(editing.c)
  );

  const statusPresets = editing && isOutcomeColumn(editing.c)
    ? SHOP_DRAWING_OUTCOMES
    : (STATUS_PRESETS_BY_CATEGORY[category] ?? DEFAULT_STATUS_PRESETS);

  const contactMatches = useMemo(() => {
    if (!showContactAutocomplete) return [];
    const q = String(editing?.value ?? "").trim().toLowerCase();
    const list = q
      ? contacts.filter((c) =>
          (c.name ?? "").toLowerCase().includes(q)
          || (c.email ?? "").toLowerCase().includes(q)
          || (c.organisation ?? "").toLowerCase().includes(q)
        )
      : contacts;
    return list.slice(0, 12);
  }, [showContactAutocomplete, contacts, editing?.value]);

  useLayoutEffect(() => {
    if ((!showContactAutocomplete && !showStatusPicker) || !editInputRef.current) {
      setAcCoords(null);
      return undefined;
    }
    const update = () => {
      const el = editInputRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const width = Math.max(200, rect.width);
      const left = Math.min(rect.left, Math.max(8, window.innerWidth - width - 8));
      const spaceBelow = window.innerHeight - rect.bottom;
      const openAbove = spaceBelow < 180 && rect.top > spaceBelow;
      setAcCoords({
        left,
        top: openAbove ? undefined : rect.bottom + 2,
        bottom: openAbove ? window.innerHeight - rect.top + 2 : undefined,
        width,
      });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [showContactAutocomplete, showStatusPicker, editing?.r, editing?.c]);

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
      const det = category === "risk" ? detectRiskSheet(next) : null;
      if (det && det.score > 0 && det.sheetIndex > 0) {
        next.activeSheet = det.sheetIndex;
      }
      if (category === "shop-drawings") next.activeSheet = getShopDrawingSheetIndex(next);
      commitChange(next, Boolean(register));
      setAnchor({ r: 0, c: 0 });
      setFocus({ r: 0, c: 0 });
      setEditing(null);
      setFilter("");
      setStatusFilter("");
      setConfirmClear(false);

      // If High risks are detected, open the Sync High Risks review modal automatically
      if (onSyncKeyRisks && det && det.columns.level >= 0 && det.columns.item >= 0) {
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

  const commitEdit = (moveDir, overrideValue) => {
    if (!editing) return;
    const { r, c } = editing;
    const value = overrideValue !== undefined ? overrideValue : editing.value;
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
      return { ...s, rows: nextRows, colWidths: nextWidths, styles: shiftStyles(s.styles, "col", atIndex, 1), statusColumns: (s.statusColumns ?? []).map((c) => c >= atIndex ? c + 1 : c) };
    });
  };

  const deleteColAt = (atIndex) => {
    if (numCols <= 1) return;
    updateActiveSheet((s) => {
      const norm = normalizeRows(s.rows);
      const nextRows = norm.map((row) => row.filter((_, i) => i !== atIndex));
      const widths = Array.from({ length: norm[0]?.length ?? 1 }, (_, i) => s.colWidths?.[i] ?? 140);
      const nextWidths = widths.filter((_, i) => i !== atIndex);
      return { ...s, rows: nextRows, colWidths: nextWidths, styles: shiftStyles(s.styles, "col", atIndex, -1), statusColumns: (s.statusColumns ?? []).filter((c) => c !== atIndex).map((c) => c > atIndex ? c - 1 : c) };
    });
  };

  const addStatusColumn = () => {
    updateActiveSheet((s) => {
      const currentRows = normalizeRows(s.rows);
      const index = currentRows[0].length;
      const widths = Array.from({ length: index }, (_, i) => s.colWidths?.[i] ?? 140);
      return {
        ...s,
        rows: currentRows.map((row, i) => [...row, i === 0 ? "Status" : ""]),
        colWidths: [...widths, 140],
        statusColumns: [...(s.statusColumns ?? []), index],
      };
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
      const delta = (ev.clientX - startX) / zoom;
      const nextW = Math.min(600, Math.max(60, Math.round(startWidth + delta)));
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
    if (mod && key === "h") { e.preventDefault(); setShowFormatBar(true); setShowFindReplace((v) => !v); return; }
    if (mod && (key === "=" || key === "+")) { e.preventDefault(); stepZoom(1); return; }
    if (mod && key === "-") { e.preventDefault(); stepZoom(-1); return; }
    if (mod && key === "0") { e.preventDefault(); resetZoom(); return; }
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

  const sheetSummary = useMemo(() => summarizeRegisterSheet(register, Date.now(), category), [register, category]);

  // Filtered body row indices (row 0 is rendered in <thead>)
  const bodyRowIndices = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const sf = statusFilter.trim().toLowerCase();
    const statusCol = sheetSummary.statusCol;
    const out = [];
    for (let i = 1; i < rows.length; i++) {
      if (i <= headerIndex) {
        out.push(i);
        continue;
      }
      if (sf && statusCol >= 0) {
        const val = evaluateCell(rows[i]?.[statusCol] ?? "", rows).trim().toLowerCase();
        if (val !== sf) continue;
      }
      if (q && !rows[i].some((cell) => evaluateCell(cell, rows).toLowerCase().includes(q) || cell.toLowerCase().includes(q))) {
        continue;
      }
      out.push(i);
    }
    return out;
  }, [rows, filter, statusFilter, sheetSummary.statusCol, headerIndex]);

  const activeCellValue = rows[anchor.r]?.[anchor.c] ?? "";
  const activeCellRef = sel.r1 === sel.r2 && sel.c1 === sel.c2
    ? `${colIndexToLetter(sel.c1)}${sel.r1 + 1}`
    : `${colIndexToLetter(sel.c1)}${sel.r1 + 1}:${colIndexToLetter(sel.c2)}${sel.r2 + 1}`;
  const showTools = showFormatBar || showFindReplace || String(activeCellValue).startsWith("=");

  const fmtBtnStyle = (active) => active
    ? { background: "#F1F8E6", borderColor: ACCENT, color: "#3F6B16" }
    : { background: "#fff", borderColor: "transparent", color: "#374151" };

  const matchingTemplates = useMemo(
    () => templates.filter((t) => t.category === category || t.category === "any"),
    [templates, category],
  );

  const applyTemplate = (template) => {
    const next = instantiateTemplateWorkbook(template, projectName);
    commitChange(next, Boolean(register));
    setAnchor({ r: 0, c: 0 });
    setFocus({ r: 0, c: 0 });
    setEditing(null);
    setFilter("");
    setConfirmClear(false);
    setShowTemplatesModal(false);
  };

  return (
    <div className={`${className} rounded-lg border border-gray-200 bg-white overflow-hidden`}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,.ods"
        className="hidden"
        onChange={(e) => handleImportFile(e.target.files?.[0])}
      />

      {/* Top Header / File Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-2.5 bg-white">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <FileSpreadsheet size="1rem" className="shrink-0" style={{ color: "#4F7A1F" }} />
          <span className="xb-head text-sm text-black" title={register?.fileName}>{title}</span>
          {register && sheetSummary.statusCounts.slice(0, 4).map((sc) => {
            const active = statusFilter.toLowerCase() === sc.label.toLowerCase();
            return (
              <button
                key={sc.label}
                type="button"
                onClick={() => setStatusFilter(active ? "" : sc.label)}
                title={active ? "Clear status filter" : `Filter by ${sc.label}`}
                className={`rounded-full px-2 py-0.5 text-[0.6875rem] xb-head transition-all ${
                  active ? "ring-1 ring-black/30" : "hover:brightness-95"
                }`}
                style={{ background: sc.bg, color: sc.fg }}
              >
                {sc.count} {sc.label}
              </button>
            );
          })}
          {register && sheetSummary.overdueCount > 0 && (
            <span className="rounded-full px-2 py-0.5 text-[0.6875rem] xb-head" style={{ background: "#FDECEC", color: "#C81E1E" }}>
              {sheetSummary.overdueCount} overdue
            </span>
          )}
        </div>

        {register && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative flex items-center">
              <Search size="0.8125rem" className="pointer-events-none absolute left-2 text-gray-400" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter…"
                className="w-36 rounded border border-gray-200 bg-white pl-7 pr-6 py-1 text-xs outline-none focus:border-gray-400"
              />
              {filter && (
                <button
                  type="button"
                  onClick={() => setFilter("")}
                  className="absolute right-1.5"
                  style={{ color: "#9ca3af" }}
                >
                  <X size="0.75rem" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => addRowAt(numRows)}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50"
              title="Add row"
            >
              <Rows3 size="0.75rem" /> + Row
            </button>
            <button
              type="button"
              onClick={() => addColAt(numCols)}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50"
              title="Add column"
            >
              <Columns3 size="0.75rem" /> + Column
            </button>
            {onSyncKeyRisks && (
              <button
                type="button"
                onClick={() => setShowSyncModal(true)}
                className="flex items-center gap-1 rounded border px-2 py-1 text-xs xb-head"
                style={{ borderColor: "#fca5a5", background: "#FEF2F2", color: "#b91c1c" }}
                title="Detect High risks in this workbook and add them to Key risks / issues"
              >
                <AlertTriangle size="0.75rem" /> Sync High Risks
              </button>
            )}
            {onSaveTemplate && (
              <button
                type="button"
                onClick={() => setShowTemplatesModal(true)}
                className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50"
                title="Save or apply a table template"
              >
                <LayoutTemplate size="0.75rem" /> Templates
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowFormatBar((v) => !v)}
              className="flex items-center gap-1 rounded border px-2 py-1 text-xs"
              style={showTools
                ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" }
                : { borderColor: "#e5e7eb", background: "#fff", color: "#4b5563" }}
              title="Formatting, formulas & find"
            >
              <SlidersHorizontal size="0.75rem" /> Format
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:bg-gray-50 disabled:opacity-50"
              title="Import Excel or CSV"
            >
              <Upload size="0.75rem" /> Import
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleExport}
              className="flex items-center gap-1 rounded px-2.5 py-1 text-xs xb-head disabled:opacity-50"
              style={{ background: ACCENT, color: "#000" }}
              title="Download as .xlsx"
            >
              <Download size="0.75rem" /> Export
            </button>
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="rounded p-1 hover:bg-red-50"
                style={{ color: "#9ca3af" }}
                title={`Remove ${title.toLowerCase()}`}
              >
                <Trash2 size="0.8125rem" />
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
          <button type="button" onClick={() => setError("")}><X size="0.8125rem" /></button>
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
            <FileSpreadsheet size="1.375rem" />
          </div>
          <p className="xb-head text-sm text-black">{emptyHeading}</p>
          <p className="mt-1 max-w-md text-xs text-gray-500">
            {emptySubtext ?? "Drop an Excel or CSV file here, or start a new table."}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => commitChange(createBlank(projectName), false)}
              className="flex items-center gap-1.5 rounded px-3.5 py-2 text-xs xb-head"
              style={{ background: ACCENT, color: "#000" }}
            >
              <Plus size="0.8125rem" /> Start table
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded border border-gray-200 bg-white px-3.5 py-2 text-xs hover:bg-gray-50 disabled:opacity-50"
            >
              <Upload size="0.8125rem" /> {busy ? "Importing…" : "Import Excel"}
            </button>
          </div>
          {matchingTemplates.length > 0 && (
            <div className="mt-6 w-full max-w-xl border-t border-gray-100 pt-5 text-left">
              <div className="xb-head text-xs text-gray-500 mb-2">From a template</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {matchingTemplates.map((t) => {
                  const firstRows = t.workbook?.sheets?.[0]?.rows?.[0] ?? [];
                  const headers = firstRows.filter((h) => String(h ?? "").trim() !== "");
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyTemplate(t)}
                      title={headers.join(" · ")}
                      className="flex items-center justify-between gap-2 rounded-md border border-gray-200 bg-gray-50/50 px-3 py-2 text-left transition-colors hover:border-[#92D050] hover:bg-white"
                    >
                      <span className="xb-head text-xs text-black truncate">{t.name}</span>
                      <span className="shrink-0 text-[0.6875rem] text-gray-400">{headers.length} cols</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Collapsible Formatting & Formula Bar */}
          {showTools && (
            <>
              <div className="flex flex-wrap items-center gap-1 border-b border-gray-100 bg-gray-50/60 px-3 py-1.5 text-xs">
                {/* Undo / Redo */}
                <button
                  type="button"
                  disabled={!undoStack.length}
                  onClick={handleUndo}
                  title="Undo (Ctrl/Cmd+Z)"
                  className="rounded border border-transparent p-1.5 hover:bg-gray-100 disabled:opacity-35"
                  style={{ color: "#374151" }}
                >
                  <Undo2 size="0.8125rem" />
                </button>
                <button
                  type="button"
                  disabled={!redoStack.length}
                  onClick={handleRedo}
                  title="Redo (Ctrl/Cmd+Y)"
                  className="rounded border border-transparent p-1.5 hover:bg-gray-100 disabled:opacity-35"
                  style={{ color: "#374151" }}
                >
                  <Redo2 size="0.8125rem" />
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
                  <Bold size="0.8125rem" />
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeStyle({ italic: !anchorStyle.italic })}
                  title="Italic (Ctrl/Cmd+I)"
                  className="rounded border p-1.5 hover:bg-gray-100"
                  style={fmtBtnStyle(!!anchorStyle.italic)}
                >
                  <Italic size="0.8125rem" />
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeStyle({ underline: !anchorStyle.underline })}
                  title="Underline (Ctrl/Cmd+U)"
                  className="rounded border p-1.5 hover:bg-gray-100"
                  style={fmtBtnStyle(!!anchorStyle.underline)}
                >
                  <Underline size="0.8125rem" />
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
                  <AlignLeft size="0.8125rem" />
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeStyle({ align: "center" })}
                  title="Align center"
                  className="rounded border p-1.5 hover:bg-gray-100"
                  style={fmtBtnStyle(anchorStyle.align === "center")}
                >
                  <AlignCenter size="0.8125rem" />
                </button>
                <button
                  type="button"
                  onClick={() => applyRangeStyle({ align: "right" })}
                  title="Align right"
                  className="rounded border p-1.5 hover:bg-gray-100"
                  style={fmtBtnStyle(anchorStyle.align === "right")}
                >
                  <AlignRight size="0.8125rem" />
                </button>

                {/* Wrap text */}
                <button
                  type="button"
                  onClick={() => applyRangeStyle({ wrap: isWrapOn ? "nowrap" : "" })}
                  title={isWrapOn ? "Wrap text: ON (click for single-line)" : "Wrap text: OFF (click to wrap)"}
                  className="rounded border p-1.5 hover:bg-gray-100"
                  style={fmtBtnStyle(isWrapOn)}
                >
                  <WrapText size="0.8125rem" />
                </button>

                {/* Freeze header */}
                <button
                  type="button"
                  onClick={() => updateActiveSheet((s) => ({ ...s, frozenHeader: !s.frozenHeader }))}
                  title={sheet?.frozenHeader ? "Header row frozen" : "Freeze row 1 as header"}
                  className="flex items-center gap-1 rounded border px-1.5 py-1 hover:bg-gray-100"
                  style={fmtBtnStyle(!!sheet?.frozenHeader)}
                >
                  <Snowflake size="0.75rem" /> Freeze
                </button>

                <button
                  type="button"
                  onClick={addStatusColumn}
                  title="Add Low/Medium/High/Critical status dropdown column"
                  className="flex items-center gap-1 rounded border border-transparent px-1.5 py-1 hover:bg-gray-100"
                  style={{ color: "#374151" }}
                >
                  <Columns3 size="0.75rem" /> + Status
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
                    <PaintBucket size="0.8125rem" />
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
                    <Type size="0.8125rem" />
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
                  <Eraser size="0.8125rem" />
                </button>

                <span className="mx-1 h-4 w-px bg-gray-200" />

                {/* Sort active column */}
                <button
                  type="button"
                  onClick={() => sortByColumn(anchor.c, "asc")}
                  title="Sort A → Z"
                  className="flex items-center gap-1 rounded border border-transparent px-1.5 py-1 hover:bg-gray-100"
                  style={{ color: "#374151" }}
                >
                  <ArrowUpAZ size="0.8125rem" />
                </button>
                <button
                  type="button"
                  onClick={() => sortByColumn(anchor.c, "desc")}
                  title="Sort Z → A"
                  className="flex items-center gap-1 rounded border border-transparent px-1.5 py-1 hover:bg-gray-100"
                  style={{ color: "#374151" }}
                >
                  <ArrowDownZA size="0.8125rem" />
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
                  <Replace size="0.75rem" /> Find
                </button>

                {/* Inline cell / formula input */}
                <div className="ml-auto flex items-center gap-1.5 min-w-[12.5rem] flex-1 max-w-md">
                  <span className="shrink-0 font-serif italic text-[0.6875rem] text-gray-400 select-none">fx</span>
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
                    placeholder="Value or formula…"
                    className="flex-1 min-w-0 rounded border border-gray-200 bg-white px-2 py-0.5 text-xs outline-none focus:border-gray-400"
                  />
                  <input
                    type="date"
                    aria-label="Insert date in selected cell"
                    title="Insert date in selected cell"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(String(activeCellValue)) ? activeCellValue : ""}
                    onChange={(event) => {
                      if (!event.target.value) return;
                      setEditing(null);
                      setCellValue(anchor.r, anchor.c, event.target.value);
                    }}
                    className="max-w-[7.8125rem] min-w-0 rounded border border-gray-200 bg-white px-1.5 py-0.5 text-xs text-gray-600 focus:border-gray-400 focus:outline-none"
                  />
                </div>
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
                  <label className="flex items-center gap-1 text-[0.6875rem] text-gray-600 select-none">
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
                    <span className="text-[0.6875rem] text-gray-500">
                      {findStatus || `${findMatches.length} match${findMatches.length === 1 ? "" : "es"}`}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowFindReplace(false)}
                    className="ml-auto rounded p-1 hover:bg-gray-200"
                    style={{ color: "#6b7280" }}
                  >
                    <X size="0.75rem" />
                  </button>
                </div>
              )}
            </>
          )}

          {/* Modern Table Grid */}
          <div
            ref={gridContainerRef}
            tabIndex={0}
            onKeyDown={handleGridKeyDown}
            onPaste={handleGridPaste}
            className="relative overflow-auto outline-none bg-white"
            style={{ minHeight: "52vh", maxHeight: "calc(100vh - 180px)" }}
          >
            <table className="w-full border-collapse table-fixed" style={{ minWidth: scaledColWidths.reduce((a, b) => a + b, gutterWidth) }}>
              <colgroup>
                <col style={{ width: gutterWidth }} />
                {scaledColWidths.map((w, c) => <col key={c} style={{ width: w }} />)}
              </colgroup>
              <thead className={sheet?.frozenHeader ? "sticky top-0 z-20" : ""}>
                <tr className="bg-gray-50/95 border-b border-gray-200 text-gray-600 select-none" style={{ fontSize: baseFontPx }}>
                  <th
                    className="sticky left-0 z-30 border-b border-r border-gray-100 bg-gray-50/95 p-0 text-center font-normal text-gray-300"
                    style={{ fontSize: pillFontPx }}
                  >
                    #
                  </th>
                  {(rows[0] ?? []).map((headerCell, c) => {
                    const cellKey = `0,${c}`;
                    if (mergeMap.covered.has(cellKey)) return null;
                    const span = mergeMap.masters.get(cellKey);
                    const isEd = editing && editing.r === 0 && editing.c === c;
                    const colSelected = c >= sel.c1 && c <= sel.c2;
                    const displayHeader = evaluateCell(headerCell, rows) || `Column ${c + 1}`;
                    return (
                      <th
                        key={c}
                        colSpan={span?.colSpan}
                        onClick={() => {
                          if (!isEd) selectSingle(0, c);
                        }}
                        onDoubleClick={() => {
                          setAnchor({ r: 0, c });
                          setFocus({ r: 0, c });
                          setEditing({ r: 0, c, value: headerCell });
                        }}
                        title={`${displayHeader} · Double-click to rename column`}
                        style={{ padding: `${cellPadY + 2}px ${cellPadX}px`, fontSize: baseFontPx }}
                        className={`group relative border-b border-r border-gray-100 text-left xb-head font-semibold transition-colors ${
                          colSelected ? "bg-[#EAF6DA]/50 text-[#3F6B16]" : "text-gray-600 hover:bg-gray-100/70"
                        }`}
                      >
                        {isEd ? (
                          <input
                            ref={editInputRef}
                            type="text"
                            value={editing.value}
                            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                            onBlur={() => commitEdit()}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitEdit("down"); }
                              else if (e.key === "Tab") { e.preventDefault(); commitEdit(e.shiftKey ? "left" : "right"); }
                              else if (e.key === "Escape") { e.preventDefault(); setEditing(null); }
                            }}
                            style={{ fontSize: baseFontPx }}
                            className="w-full rounded bg-white px-1.5 py-0.5 text-black outline-none ring-2 ring-[#92D050]"
                          />
                        ) : (
                          <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{displayHeader}</div>
                        )}
                        {!isEd && (
                          <div className="pointer-events-none absolute top-full right-1 z-10 flex items-center gap-0.5 rounded-b border border-gray-200 bg-white px-1 py-0.5 opacity-0 shadow-sm transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); sortByColumn(c, "asc"); }}
                              title="Sort A → Z"
                              className="rounded p-0.5 text-gray-400! hover:text-black! hover:bg-gray-200/70"
                            >
                              <ArrowUpDown size="0.6875rem" />
                            </button>
                            {numCols > 1 && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); deleteColAt(c); }}
                                title="Delete column"
                                className="rounded p-0.5 text-gray-400! hover:text-red-500! hover:bg-red-50"
                              >
                                <X size="0.6875rem" />
                              </button>
                            )}
                          </div>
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
                {bodyRowIndices.map((r, displayIdx) => {
                  const row = rows[r];
                  const rowSelected = r >= sel.r1 && r <= sel.r2;
                  const rowH = rowHeights[r];
                  return (
                    <tr
                      key={r}
                      className="group/row hover:bg-gray-50/70 transition-colors"
                      style={rowH ? { height: Math.round(rowH * zoom) } : undefined}
                    >
                      {/* Minimal row number gutter */}
                      <td
                        onClick={() => { setAnchor({ r, c: 0 }); setFocus({ r, c: numCols - 1 }); }}
                        title="Select row"
                        style={{ fontSize: pillFontPx }}
                        className={`group sticky left-0 z-10 border-b border-r border-gray-100 px-1 py-0 text-center select-none cursor-pointer ${
                          rowSelected ? "bg-[#EAF6DA] text-[#3F6B16] font-semibold" : "bg-white text-gray-300"
                        }`}
                      >
                        <div className="relative flex items-center justify-center h-full" style={{ minHeight: minRowH }}>
                          <span className="group-hover/row:opacity-0">{displayIdx + 1}</span>
                          <div className="absolute inset-0 hidden group-hover/row:flex items-center justify-center gap-0.5 bg-gray-50">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); addRowAt(r + 1); }}
                              title="Insert row below"
                              className="rounded p-0.5 hover:bg-gray-200"
                              style={{ color: "#4b5563" }}
                            >
                              <Plus size="0.625rem" />
                            </button>
                            {numRows > 2 && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); deleteRowAt(r); }}
                                title="Delete row"
                                className="rounded p-0.5 hover:bg-red-100"
                                style={{ color: "#dc2626" }}
                              >
                                <X size="0.625rem" />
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
                        const isStatusCol = r > headerIndex && isStatusColumn(c);
                        const pillStyle = isStatusCol && displayVal ? getStatusPillStyle(displayVal) : null;

                        const bg = cellStyle.bg
                          || (isFindHit ? "#FEF9C3" : "transparent");
                        const cellFontPx = cellStyle.fontSize
                          ? Math.max(9, Math.round(cellStyle.fontSize * 1.15 * zoom))
                          : baseFontPx;
                        const tdStyle = {
                          backgroundColor: inRange && !isAnchor && !cellStyle.bg ? "#F1F8E6" : bg,
                          color: cellStyle.color || "#1f2937",
                          fontWeight: cellStyle.bold ? 600 : undefined,
                          fontStyle: cellStyle.italic ? "italic" : undefined,
                          textDecoration: cellStyle.underline ? "underline" : undefined,
                          fontSize: `${cellFontPx}px`,
                          textAlign: cellStyle.align || "left",
                          verticalAlign: cellStyle.valign || "middle",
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
                            className="relative border-b border-r border-gray-100 p-0"
                            style={tdStyle}
                          >
                            {(sheet.statusColumns ?? []).includes(c) ? (
                              <select
                                aria-label={`Status, row ${r + 1}`}
                                value={cell}
                                onMouseDown={(event) => event.stopPropagation()}
                                onKeyDown={(event) => event.stopPropagation()}
                                onChange={(event) => { selectSingle(r, c); setCellValue(r, c, event.target.value); }}
                                style={{ minHeight: minRowH, padding: `${cellPadY}px ${cellPadX}px`, fontSize: `${cellFontPx}px` }}
                                className="block w-full bg-transparent text-gray-800 outline-none focus:ring-2 focus:ring-[#92D050]"
                              >
                                <option value="">Select status</option>
                                {cell && !["Low", "Medium", "High", "Critical"].includes(cell) && <option value={cell}>{cell}</option>}
                                {["Low", "Medium", "High", "Critical"].map((status) => <option key={status} value={status}>{status}</option>)}
                              </select>
                            ) : isEd ? (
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
                                style={{ minHeight: minRowH, padding: `${cellPadY}px ${cellPadX}px`, fontSize: `${cellFontPx}px` }}
                                className="block w-full resize-none bg-white text-black outline-none"
                              />
                            ) : pillStyle ? (
                              <div
                                style={{ minHeight: minRowH, padding: `${cellPadY}px ${cellPadX}px` }}
                                className="flex items-center cursor-cell"
                              >
                                <span
                                  className="inline-flex items-center rounded-full px-2.5 py-0.5 xb-head truncate max-w-full"
                                  style={{ background: pillStyle.bg, color: pillStyle.fg, fontSize: `${pillFontPx}px` }}
                                >
                                  {displayVal}
                                </span>
                              </div>
                            ) : (
                              <div
                                style={{ minHeight: minRowH, padding: `${cellPadY}px ${cellPadX}px` }}
                                className={`cursor-cell ${
                                  r !== headerIndex && cellStyle.wrap === "nowrap"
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
                {bodyRowIndices.length === 0 && (
                  <tr>
                    <td colSpan={numCols + 1} className="px-4 py-8 text-center text-xs text-gray-400">
                      {filter || statusFilter ? "No matching rows." : "No rows yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Minimal Footer / Sheet Tabs */}
          <div className="flex items-center justify-between gap-2 border-t border-gray-100 bg-gray-50/40 px-3 py-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => addRowAt(numRows)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-gray-500! hover:bg-gray-100 hover:text-black! shrink-0"
            >
              <Plus size="0.75rem" /> Add row
            </button>
            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-1">
                {sheets.map((s, idx) => {
                  const isActive = idx === activeIdx;
                  const isRenaming = renamingTab?.idx === idx;
                  return (
                    <div
                      key={`${s.name}-${idx}`}
                      className={`flex items-center gap-1 rounded px-2.5 py-1 text-xs ${
                        isActive
                          ? "bg-white border border-gray-200 xb-head text-black shadow-2xs"
                          : "text-gray-500 hover:bg-gray-100"
                      }`}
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
                          onClick={() => {
                            setStatusFilter("");
                            updateRegister((reg) => ({ ...reg, activeSheet: idx }), false);
                          }}
                          onDoubleClick={() => setRenamingTab({ idx, name: s.name })}
                          title="Double-click to rename"
                          className="max-w-[10rem] truncate"
                        >
                          {s.name}
                        </button>
                      )}
                      {isActive && sheets.length > 1 && !isRenaming && (
                        <button
                          type="button"
                          onClick={() => deleteSheet(idx)}
                          title={`Delete "${s.name}"`}
                          className="rounded p-0.5 hover:bg-gray-200"
                          style={{ color: "#9ca3af" }}
                        >
                          <X size="0.6875rem" />
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={addSheet}
                  title="Add tab"
                  className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-gray-400! hover:bg-gray-100 hover:text-black!"
                >
                  <Plus size="0.75rem" />{sheets.length === 1 && <span>Tab</span>}
                </button>
              </div>

              <div className="flex items-center gap-0.5 border-l border-gray-200 pl-2.5">
                <button
                  type="button"
                  onClick={() => stepZoom(-1)}
                  disabled={zoom <= ZOOM_LEVELS[0]}
                  title="Zoom out (Ctrl/Cmd+-)"
                  className="rounded p-1 text-gray-500! hover:bg-gray-100 hover:text-black! disabled:opacity-35"
                >
                  <ZoomOut size="0.75rem" />
                </button>
                <button
                  type="button"
                  onClick={resetZoom}
                  title="Reset zoom to 100% (Ctrl/Cmd+0)"
                  className="min-w-[2.5rem] rounded px-1 py-0.5 text-center text-[0.6875rem] text-gray-600! hover:bg-gray-100 xb-head"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => stepZoom(1)}
                  disabled={zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                  title="Zoom in (Ctrl/Cmd+=)"
                  className="rounded p-1 text-gray-500! hover:bg-gray-100 hover:text-black! disabled:opacity-35"
                >
                  <ZoomIn size="0.75rem" />
                </button>
              </div>
            </div>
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

      {showContactAutocomplete && acCoords && (
        <div
          style={{
            position: "fixed",
            left: acCoords.left,
            top: acCoords.top,
            bottom: acCoords.bottom,
            width: acCoords.width,
          }}
          className="z-[60] rounded border border-gray-200 bg-white shadow-lg text-xs max-h-48 overflow-auto"
        >
          <div className="px-2 py-1 text-[0.625rem] text-gray-400 border-b border-gray-100">
            Contacts
          </div>
          {contactMatches.length === 0 ? (
            <div className="px-2.5 py-2 text-gray-400">No matching contacts</div>
          ) : (
            contactMatches.map((c) => (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitEdit(undefined, c.name);
                }}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-gray-800! hover:bg-[#EAF6DA]/60"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span>{c.name}</span>
                  {c.email && <span className="ml-1.5 text-[0.6875rem] text-gray-400">{c.email}</span>}
                </span>
                {c.organisation && (
                  <span className="shrink-0 text-[0.6875rem] text-gray-400 truncate max-w-[5.625rem]">{c.organisation}</span>
                )}
              </button>
            ))
          )}
        </div>
      )}

      {showStatusPicker && acCoords && (
        <div
          style={{
            position: "fixed",
            left: acCoords.left,
            top: acCoords.top,
            bottom: acCoords.bottom,
            width: Math.max(180, acCoords.width),
          }}
          className="z-[60] rounded-md border border-gray-200 bg-white p-1.5 shadow-lg text-xs"
        >
          <div className="flex flex-wrap gap-1.5">
            {statusPresets.map((st) => {
              const style = getStatusPillStyle(st);
              return (
                <button
                  key={st}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitEdit(undefined, st);
                  }}
                  className="rounded-full px-2.5 py-0.5 text-[0.6875rem] xb-head hover:brightness-95"
                  style={{ background: style.bg, color: style.fg }}
                >
                  {st}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {showTemplatesModal && (
        <RegisterTemplatesModal
          register={register}
          category={category}
          templates={templates}
          onApply={applyTemplate}
          onSave={onSaveTemplate}
          onDelete={onDeleteTemplate}
          onClose={() => setShowTemplatesModal(false)}
        />
      )}
    </div>
  );
}

function RegisterTemplatesModal({
  register,
  category,
  templates,
  onApply,
  onSave,
  onDelete,
  onClose,
}) {
  const [name, setName] = useState("");
  const [shareAll, setShareAll] = useState(false);
  const [includeDataRows, setIncludeDataRows] = useState(false);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSave = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !onSave || !register) return;
    setBusy(true);
    setErr("");
    setSavedFlag(false);
    try {
      const workbook = extractTemplateWorkbook(register, { includeDataRows, category });
      await onSave({
        id: crypto.randomUUID(),
        name: trimmed,
        category: shareAll ? "any" : (category || "any"),
        workbook,
      });
      setName("");
      setSavedFlag(true);
    } catch (e2) {
      setErr(e2.message || "Couldn't save template.");
    } finally {
      setBusy(false);
    }
  };

  const visibleTemplates = showAllCategories
    ? templates
    : templates.filter((t) => t.category === category || t.category === "any");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-lg bg-white shadow-xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="xb-head text-sm text-black">Templates</h3>
          <button type="button" onClick={onClose} className="rounded p-1 text-gray-400! hover:text-black! hover:bg-gray-100">
            <X size="0.875rem" />
          </button>
        </div>

        {register && onSave && (
          <form onSubmit={handleSave} className="rounded-md border border-gray-200 bg-gray-50/60 p-3 space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => { setName(e.target.value); setSavedFlag(false); }}
                placeholder="Template name…"
                required
                className="flex-1 min-w-0 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
              />
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="xb-head shrink-0 rounded px-3 py-1.5 text-xs text-black! disabled:opacity-50"
                style={{ background: ACCENT }}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-gray-600">
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!includeDataRows}
                  onChange={(e) => setIncludeDataRows(!e.target.checked)}
                />
                Headers only
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={shareAll}
                  onChange={(e) => setShareAll(e.target.checked)}
                />
                Share with all registers
              </label>
              {savedFlag && <span className="ml-auto text-xs text-[#4F7A1F] xb-head">Saved</span>}
            </div>
            {err && <div className="text-xs text-red-600">{err}</div>}
          </form>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="xb-head text-xs text-gray-700">Saved ({visibleTemplates.length})</span>
            {templates.length > visibleTemplates.length || showAllCategories ? (
              <label className="flex items-center gap-1 text-[0.6875rem] text-gray-500 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showAllCategories}
                  onChange={(e) => setShowAllCategories(e.target.checked)}
                />
                All types
              </label>
            ) : null}
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-gray-100 rounded-md border border-gray-200">
            {visibleTemplates.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-gray-400">
                No templates saved yet.
              </div>
            ) : (
              visibleTemplates.map((t) => {
                const headerRow = t.workbook?.sheets?.[0]?.rows?.[0] ?? [];
                const headers = headerRow.filter((h) => String(h ?? "").trim() !== "");
                return (
                  <div key={t.id} className="group flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-gray-50/60">
                    <div className="min-w-0 flex-1" title={headers.join(" · ")}>
                      <div className="flex items-center gap-1.5">
                        <span className="xb-head text-gray-900 truncate">{t.name}</span>
                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[0.625rem] text-gray-500 shrink-0">
                          {t.category === "any" ? "All" : t.category}
                        </span>
                        <span className="text-[0.6875rem] text-gray-400 shrink-0">{headers.length} cols</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onApply(t)}
                        className="rounded border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700! hover:border-[#92D050] hover:text-black!"
                      >
                        Apply
                      </button>
                      {onDelete && (
                        <button
                          type="button"
                          onClick={() => onDelete(t)}
                          title="Delete template"
                          className="rounded p-1 text-gray-300! hover:text-red-500! hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Trash2 size="0.75rem" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
