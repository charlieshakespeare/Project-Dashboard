// Styled Excel (.xlsx) import & export codec built on ExcelJS,
// with SheetJS fallback for legacy .xls / .csv / .ods files.
// Preserves cell fills, font bold/italic/underline/size/color (ARGB + theme+tint),
// alignment, wrapText, merged cells, column widths, row heights, and frozen headers.

// Default Office 2013+ theme palette (indices 0..9)
const OFFICE_THEME_COLORS = [
  "FFFFFF", // 0: lt1 (background 1)
  "000000", // 1: dk1 (text 1)
  "E7E6E6", // 2: lt2 (background 2)
  "44546A", // 3: dk2 (text 2)
  "4472C4", // 4: accent1
  "ED7D31", // 5: accent2
  "A5A5A5", // 6: accent3
  "FFC000", // 7: accent4
  "5B9BD5", // 8: accent5
  "70AD47", // 9: accent6
];

function applyTint(hex, tint) {
  if (!tint || Math.abs(tint) < 0.001) return hex;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const adj = (ch) => {
    const out = tint > 0 ? ch + (255 - ch) * tint : ch * (1 + tint);
    return Math.min(255, Math.max(0, Math.round(out)))
      .toString(16)
      .padStart(2, "0");
  };
  return (adj(r) + adj(g) + adj(b)).toUpperCase();
}

export function resolveExcelColor(color) {
  if (!color || typeof color !== "object") return "";
  if (typeof color.argb === "string" && color.argb.length >= 6) {
    const argb = color.argb.toUpperCase();
    // 8-char AARRGGBB with alpha 00 means transparent / no color
    if (argb.length === 8 && argb.startsWith("00")) return "";
    const rgb = argb.length === 8 ? argb.slice(2) : argb.slice(0, 6);
    if (/^[0-9A-F]{6}$/.test(rgb)) return `#${rgb}`;
  }
  if (typeof color.theme === "number") {
    const base = OFFICE_THEME_COLORS[color.theme];
    if (base) return `#${applyTint(base, color.tint ?? 0)}`;
  }
  return "";
}

function letterToColIndex(letters) {
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

export function parseA1Range(ref) {
  const m = String(ref || "").match(/^([A-Za-z]+)(\d+):([A-Za-z]+)(\d+)$/);
  if (!m) return null;
  const c1 = letterToColIndex(m[1].toUpperCase());
  const r1 = parseInt(m[2], 10) - 1;
  const c2 = letterToColIndex(m[3].toUpperCase());
  const r2 = parseInt(m[4], 10) - 1;
  return {
    r1: Math.min(r1, r2),
    c1: Math.min(c1, c2),
    r2: Math.max(r1, r2),
    c2: Math.max(c1, c2),
  };
}

function extractCellText(cell) {
  const val = cell?.value;
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") {
    // Prefer ExcelJS formatted text when available (e.g. percentages/currency)
    try {
      if (cell.text && cell.text !== "[object Object]") return cell.text;
    } catch { /* fall through */ }
    return String(val);
  }
  if (val instanceof Date) {
    try {
      if (cell.text && !cell.text.includes("GMT")) return cell.text;
    } catch { /* fall through */ }
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "object") {
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part?.text ?? "").join("");
    }
    if ("text" in val && typeof val.text === "string") return val.text;
    if ("result" in val) {
      const res = val.result;
      if (res === null || res === undefined) return "";
      if (res instanceof Date) return res.toISOString().slice(0, 10);
      if (typeof res === "object" && "error" in res) return String(res.error);
      return String(res);
    }
    if ("error" in val) return String(val.error);
  }
  return String(val);
}

function extractCellStyle(cell) {
  const out = {};
  const font = cell?.font;
  if (font) {
    if (font.bold) out.bold = true;
    if (font.italic) out.italic = true;
    if (font.underline) out.underline = true;
    if (typeof font.size === "number" && font.size >= 8 && font.size <= 36 && Math.round(font.size) !== 11) {
      out.fontSize = Math.round(font.size);
    }
    const fg = resolveExcelColor(font.color);
    if (fg && fg !== "#000000") out.color = fg;
  }

  const fill = cell?.fill;
  if (fill && fill.type === "pattern" && fill.pattern && fill.pattern !== "none") {
    const bg = resolveExcelColor(fill.fgColor) || resolveExcelColor(fill.bgColor);
    if (bg && bg !== "#FFFFFF") out.bg = bg;
  }

  const align = cell?.alignment;
  if (align) {
    if (align.horizontal === "center" || align.horizontal === "right" || align.horizontal === "left") {
      if (align.horizontal !== "left") out.align = align.horizontal;
    }
    if (align.vertical === "middle" || align.vertical === "bottom" || align.vertical === "top") {
      if (align.vertical !== "top") out.valign = align.vertical;
    }
    if (align.wrapText === false) out.wrap = "nowrap";
  }

  return Object.keys(out).length > 0 ? out : null;
}

function estimateColWidths(rows, explicitWidths) {
  const numCols = rows[0]?.length ?? 1;
  const sampleCount = Math.min(rows.length, 40);
  const widths = new Array(numCols);
  for (let c = 0; c < numCols; c++) {
    if (explicitWidths?.[c]) {
      widths[c] = explicitWidths[c];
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

async function loadExcelJS() {
  const mod = await import("exceljs");
  return mod.default ?? mod;
}

/**
 * Import an ArrayBuffer from .xlsx (via ExcelJS, preserving full formatting + merges)
 * or .xls / .csv / .ods (via SheetJS fallback).
 */
export async function importExcelFile(arrayBuffer, fileName) {
  const lower = (fileName || "").toLowerCase();
  const isXlsx = lower.endsWith(".xlsx") || !/\.(xls|csv|ods)$/.test(lower);

  if (isXlsx) {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    const sheets = [];
    wb.eachSheet((ws) => {
      const rowCount = Math.max(1, ws.actualRowCount || ws.rowCount || 1);
      const colCount = Math.max(1, ws.actualColumnCount || ws.columnCount || 1);
      // Use ws.rowCount / ws.columnCount when larger than actual so leading blank rows/cols align with merges
      const totalRows = Math.max(1, ws.rowCount || rowCount);
      const totalCols = Math.max(1, ws.columnCount || colCount);

      const rows = Array.from({ length: totalRows }, () => Array.from({ length: totalCols }, () => ""));
      const styles = {};
      const rowHeights = {};

      // Parse merges first so we know which cells are slave cells of a merge
      const merges = [];
      const mergeList = ws.model?.merges ?? [];
      for (const ref of mergeList) {
        const m = parseA1Range(ref);
        if (m && (m.r2 > m.r1 || m.c2 > m.c1)) merges.push(m);
      }

      ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        const r = rowNumber - 1;
        if (r < 0 || r >= totalRows) return;
        if (typeof row.height === "number" && row.height > 0) {
          const hpx = Math.min(240, Math.max(22, Math.round(row.height * 1.333)));
          if (Math.abs(hpx - 28) > 3) rowHeights[r] = hpx;
        }
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const c = colNumber - 1;
          if (c < 0 || c >= totalCols) return;
          // For merged cells, only store text on the master (top-left) cell
          if (cell.isMerged && cell.master && cell.master !== cell) {
            rows[r][c] = "";
          } else {
            rows[r][c] = extractCellText(cell);
          }
          const st = extractCellStyle(cell);
          if (st) styles[`${r},${c}`] = st;
        });
      });

      const explicitWidths = {};
      if (Array.isArray(ws.columns)) {
        ws.columns.forEach((col, idx) => {
          if (col && typeof col.width === "number" && col.width > 0) {
            explicitWidths[idx] = Math.min(500, Math.max(60, Math.round(col.width * 7.5 + 16)));
          }
        });
      }

      const view = ws.views?.[0];
      const frozenHeader = view?.state === "frozen" ? (view.ySplit ?? 0) >= 1 : true;

      sheets.push({
        name: ws.name || `Sheet${sheets.length + 1}`,
        frozenHeader,
        colWidths: estimateColWidths(rows, explicitWidths),
        rowHeights,
        merges,
        styles,
        rows,
      });
    });

    if (sheets.length === 0) {
      sheets.push({ name: "Sheet1", frozenHeader: true, colWidths: [140], rowHeights: {}, merges: [], styles: {}, rows: [[""]] });
    }

    return {
      fileName: fileName || "Risk-Register.xlsx",
      importedAt: new Date().toISOString(),
      activeSheet: 0,
      sheets,
    };
  }

  // Fallback for .xls / .csv / .ods via SheetJS
  const XLSX = await import("xlsx");
  const wb = XLSX.read(arrayBuffer, { type: "array", cellDates: false });
  const sheetNames = wb.SheetNames?.length ? wb.SheetNames : ["Sheet1"];
  const sheets = sheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const aoa = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false }) : [[""]];
    const maxCols = Math.max(1, aoa.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0));
    const rows = (aoa.length ? aoa : [[""]]).map((r) =>
      Array.from({ length: maxCols }, (_, c) => (r?.[c] === null || r?.[c] === undefined ? "" : String(r[c])))
    );
    const explicitWidths = {};
    (ws?.["!cols"] ?? []).forEach((meta, c) => {
      if (meta?.wpx) explicitWidths[c] = Math.min(500, Math.max(60, Math.round(meta.wpx)));
      else if (meta?.wch) explicitWidths[c] = Math.min(500, Math.max(60, Math.round(meta.wch * 8 + 16)));
    });
    const merges = (ws?.["!merges"] ?? []).map((m) => ({
      r1: m.s.r, c1: m.s.c, r2: m.e.r, c2: m.e.c,
    }));
    return {
      name,
      frozenHeader: true,
      colWidths: estimateColWidths(rows, explicitWidths),
      rowHeights: {},
      merges,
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

function hexToArgb(hex) {
  if (!hex || typeof hex !== "string") return null;
  const clean = hex.replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(clean)) return null;
  return `FF${clean}`;
}

/** Export our persisted register shape back to a styled .xlsx ArrayBuffer via ExcelJS. */
export async function exportRegisterToXlsxBuffer(register) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const usedNames = new Set();

  for (let i = 0; i < (register?.sheets?.length ?? 0); i++) {
    const sheet = register.sheets[i];
    const base = (sheet.name || `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
    let safeName = base;
    let suffix = 2;
    while (usedNames.has(safeName.toLowerCase())) {
      const tail = ` (${suffix++})`;
      safeName = `${base.slice(0, 31 - tail.length)}${tail}`;
    }
    usedNames.add(safeName.toLowerCase());

    const ws = wb.addWorksheet(safeName, {
      views: sheet.frozenHeader ? [{ state: "frozen", ySplit: 1 }] : [],
    });

    const rows = Array.isArray(sheet.rows) && sheet.rows.length ? sheet.rows : [[""]];
    const styles = sheet.styles ?? {};
    const rowHeights = sheet.rowHeights ?? {};

    // Set column widths
    if (Array.isArray(sheet.colWidths)) {
      ws.columns = sheet.colWidths.map((wpx) => ({
        width: Math.max(8, Math.round(((Number(wpx) || 140) - 16) / 7.5)),
      }));
    }

    rows.forEach((rowArr, r) => {
      const xlRow = ws.addRow(rowArr);
      if (rowHeights[r]) {
        xlRow.height = Math.round(rowHeights[r] / 1.333);
      }
      rowArr.forEach((_, c) => {
        const st = styles[`${r},${c}`];
        if (!st) return;
        const cell = xlRow.getCell(c + 1);
        const font = {};
        if (st.bold) font.bold = true;
        if (st.italic) font.italic = true;
        if (st.underline) font.underline = true;
        if (st.fontSize) font.size = st.fontSize;
        const fgArgb = hexToArgb(st.color);
        if (fgArgb) font.color = { argb: fgArgb };
        if (Object.keys(font).length) cell.font = font;

        const bgArgb = hexToArgb(st.bg);
        if (bgArgb) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bgArgb } };
        }

        const alignment = {};
        if (st.align) alignment.horizontal = st.align;
        if (st.valign) alignment.vertical = st.valign;
        alignment.wrapText = st.wrap !== "nowrap";
        cell.alignment = alignment;
      });
    });

    // Re-apply merged cells
    for (const m of sheet.merges ?? []) {
      try {
        ws.mergeCells(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1);
      } catch { /* ignore overlapping/out-of-bounds merges */ }
    }
  }

  return wb.xlsx.writeBuffer();
}

export async function downloadRegisterAsXlsx(register) {
  const buf = await exportRegisterToXlsxBuffer(register);
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const base = (register?.fileName || "Risk-Register").replace(/\.(xlsx|xls|csv|ods)$/i, "");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${base}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
