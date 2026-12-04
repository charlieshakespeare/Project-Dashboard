import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

const A4_W_MM = 210;
const A4_H_MM = 297;
const MARGIN_MM = 14;
const CONTENT_W_MM = A4_W_MM - MARGIN_MM * 2; // 182mm
const CONTENT_H_MM = A4_H_MM - MARGIN_MM * 2; // 269mm
const CONTENT_PX = Math.round((CONTENT_W_MM / 25.4) * 96); // ≈688px
const CONTENT_H_PX = Math.round((CONTENT_H_MM / 25.4) * 96); // ≈1017px

// Defensive buffer subtracted from the fill threshold pagination measures against.
// Row/block heights are measured once, pre-split; the table-column-width freeze in
// splitGroup() below removes the main source of measurement/render mismatch, but this
// margin absorbs whatever sub-pixel drift remains (rounding, border-collapse, etc.) so
// a page's *true* rendered height can't creep past its budget and trip buildPdf()'s
// last-resort pixel slicer — which, unlike pagination here, has no row/header concept
// and was showing up as headerless orphan pages and bisected rows.
const PAGE_SAFETY_MARGIN_PX = 6;

// A continuation page shouldn't leave a lone row or two stranded — pull rows back from
// the previous page instead when a chunk boundary would otherwise leave a widow.
const MIN_TAIL_ROWS = 3;

// Preset config — tune scale and jpeg quality here.
// emailTarget: auto-reduce quality until the PDF blob is under this byte limit.
export const EXPORT_PRESETS = {
  compact:  { scale: 1.5, jpegQuality: 0.70, emailTarget: 15 * 1024 * 1024 },
  standard: { scale: 2,   jpegQuality: 0.85 },
  hires:    { scale: 3,   jpegQuality: 0.92 },
};

// CSS properties that html2canvas parses and that Tailwind v4 may emit as oklch() / oklab() / color().
const COLOR_PROPS = [
  "color", "backgroundColor",
  "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor",
  "outlineColor", "textDecorationColor", "boxShadow", "textShadow",
  "backgroundImage", "fill", "stroke", "caretColor", "columnRuleColor",
];

const UNSUPPORTED_COLOR_FN_RE = /(?:oklch|oklab|lch|lab|color-mix|color)\(/i;

let _colorCtx = null;
const _colorCache = new Map();

function getColorCtx() {
  if (_colorCtx) return _colorCtx;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  _colorCtx = canvas.getContext("2d", { willReadFrequently: true });
  return _colorCtx;
}

// Convert any browser-supported CSS color expression (oklch, oklab, color(), color-mix(), etc.)
// to an sRGB rgb()/rgba() string via a 1x1 2D canvas so html2canvas never sees modern CSS color functions.
function resolveColorToRgba(colorExpr) {
  if (_colorCache.has(colorExpr)) return _colorCache.get(colorExpr);
  const ctx = getColorCtx();
  if (!ctx) return null;

  ctx.fillStyle = "#010203";
  ctx.fillStyle = colorExpr;
  if (ctx.fillStyle === "#010203") {
    ctx.fillStyle = "#040506";
    ctx.fillStyle = colorExpr;
    if (ctx.fillStyle === "#040506") {
      _colorCache.set(colorExpr, null);
      return null;
    }
  }

  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = colorExpr;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  const out = a === 255
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(4)})`;
  _colorCache.set(colorExpr, out);
  return out;
}

/**
 * Replace unsupported CSS color functions (oklch, oklab, lch, lab, color, color-mix)
 * in a CSS value or stylesheet string with resolved rgb()/rgba() values.
 */
export function replaceUnsupportedColorFuncs(value, resolver = resolveColorToRgba) {
  if (!value || typeof value !== "string" || !UNSUPPORTED_COLOR_FN_RE.test(value)) {
    return value;
  }

  const fnRe = /(?:oklch|oklab|lch|lab|color-mix|color)\(/gi;
  let out = "";
  let cursor = 0;
  let match;

  while ((match = fnRe.exec(value)) !== null) {
    const start = match.index;
    if (start < cursor) continue;
    // Skip hyphenated/word-prefixed identifiers like "foo-color("
    if (start > 0 && /[a-zA-Z0-9_-]/.test(value[start - 1])) continue;

    let depth = 1;
    let i = start + match[0].length;
    while (i < value.length && depth > 0) {
      const ch = value[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      i += 1;
    }
    if (depth !== 0) break;

    const expr = value.slice(start, i);
    out += value.slice(cursor, start);

    if (/\bvar\(/i.test(expr)) {
      out += expr;
    } else {
      const resolved = resolver(expr);
      out += resolved || expr;
    }

    cursor = i;
    fnRe.lastIndex = i;
  }

  if (cursor === 0) return value;
  return out + value.slice(cursor);
}

// Walk every element inside root, read its computed color properties, and inline any
// oklch / oklab / color() / color-mix() values as resolved rgb so html2canvas never encounters them.
// Returns a cleanup function that restores the element's original inline styles.
function preResolveColors(root) {
  const all = [root, ...root.querySelectorAll("*")];
  const saved = [];
  for (const el of all) {
    const cs = window.getComputedStyle(el);
    const entry = { el, prev: {} };
    let dirty = false;
    for (const prop of COLOR_PROPS) {
      const val = cs[prop];
      if (!val) continue;
      const resolved = replaceUnsupportedColorFuncs(val);
      if (resolved !== val) {
        entry.prev[prop] = el.style[prop];
        el.style[prop] = resolved;
        dirty = true;
      }
    }
    if (dirty) saved.push(entry);
  }
  return () => {
    for (const { el, prev } of saved) {
      for (const [prop, val] of Object.entries(prev)) {
        el.style[prop] = val;
      }
    }
  };
}

// Wait for every <img> under root to finish loading (or fail). Needed after cloning
// or after moving/re-creating nodes (the header template is cloned via innerHTML for
// each continuation page) since the browser treats those as freshly-loading images
// even when the same URL is already cached.
function waitForImages(root) {
  return Promise.all(
    Array.from(root.querySelectorAll("img")).map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      });
    })
  );
}

// html2canvas renders text a few px lower than the browser lays it out, so a few
// small, tightly-boxed PrintReport elements (compact header titles, design-status
// chips, approval status pills) were losing descenders ("p", "j") in the rasterized
// capture even though nothing clips on screen. Fixed by widening those boxes' own
// line-height/padding/overflow — but only for the duration of the export, and only
// for these dedicated export-only classnames (not used anywhere outside PrintReport,
// so this can never affect the live, on-screen dashboard). Appended before the clone
// is paginated, so paginateReport()'s height measurements already include the extra
// room these rules add, rather than being invalidated by it after the fact.
function injectExportTextFixes() {
  const style = document.createElement("style");
  style.setAttribute("data-pdf-export-fix", "");
  style.textContent = `
    .pdf-header-band { padding-bottom: 10px !important; }
    .pdf-header-title { overflow: visible !important; line-height: 1.3 !important; padding-bottom: 4px !important; }
    .pdf-design-chip { overflow: visible !important; line-height: 1.3 !important; padding-bottom: 6px !important; }
    .pdf-status-pill { overflow: visible !important; line-height: 1.3 !important; padding-bottom: 5px !important; }
  `;
  document.head.appendChild(style);
  return () => { if (style.parentNode) style.parentNode.removeChild(style); };
}

// Outer (margin-inclusive) height — what an element actually costs a page once
// placed, not just its border-box height.
function outerHeight(el) {
  const rect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  return rect.height + parseFloat(cs.marginTop || 0) + parseFloat(cs.marginBottom || 0);
}

/* ---------- pagination ----------
 * The report is authored as a handful of `.pdf-page` sections (cover, timeline/map,
 * one per project, summary). That grouping still drives native browser printing via
 * CSS break-before/break-inside — which html2canvas ignores completely, since it just
 * rasterizes whatever DOM height a section happens to have. If a section's real
 * content is taller than one physical page, the excess used to be silently cut off.
 *
 * Here we re-paginate each section independently against its actual measured content:
 * direct children tagged data-pdf-block="atomic" move as a whole onto a fresh page if
 * they don't fit the remaining space; children tagged data-pdf-block="group" (a
 * labelled table) may break between rows instead, repeating the table header — and,
 * on whichever page ends up last, the footer — on the continuation page. Nothing is
 * ever rasterized past a page's usable height.
 */
export function paginateReport(rootEl, contentHeightPx = CONTENT_H_PX) {
  const headerTemplate = rootEl.querySelector("[data-pdf-header-template]");
  const headerHtml = headerTemplate ? headerTemplate.innerHTML : "";
  const footerTemplate = rootEl.querySelector("[data-pdf-footer-template]");
  const footerHtml = footerTemplate ? footerTemplate.innerHTML : "";

  let footerH = 0;
  if (footerTemplate) {
    const prevDisplay = footerTemplate.style.display;
    footerTemplate.style.display = "block";
    footerH = outerHeight(footerTemplate);
    footerTemplate.style.display = prevDisplay;
  }

  const usableHeight = Math.max(200, contentHeightPx - footerH);
  const sections = Array.from(rootEl.querySelectorAll(".pdf-page"));
  for (const section of sections) paginateSection(section, headerHtml, usableHeight);
  if (headerTemplate) headerTemplate.remove();
  if (footerTemplate) footerTemplate.remove();

  // Stamp the fixed footer onto every paginated page at the exact bottom of the A4 frame
  if (footerHtml) {
    const allPages = Array.from(rootEl.querySelectorAll(".pdf-page"));
    const total = allPages.length;
    allPages.forEach((page, idx) => {
      page.style.display = "flex";
      page.style.flexDirection = "column";
      page.style.minHeight = `${contentHeightPx}px`;
      const foot = document.createElement("div");
      foot.style.marginTop = "auto";
      foot.innerHTML = footerHtml
        .replace(/\{\{page\}\}/g, String(idx + 1))
        .replace(/\{\{pages\}\}/g, String(total));
      page.appendChild(foot);
    });
  }
}

function paginateSection(section, headerHtml, contentHeightPx) {
  const blocks = Array.from(section.children).filter((el) => el.dataset.pdfBlock);
  if (blocks.length === 0) return;

  const ctx = { page: section, used: 0, lastPage: section };
  ctx.newPage = () => {
    const page = document.createElement("div");
    page.className = "pdf-page";
    ctx.lastPage.parentNode.insertBefore(page, ctx.lastPage.nextSibling);
    ctx.lastPage = page;
    ctx.page = page;
    ctx.used = 0;
    if (headerHtml) {
      const tmp = document.createElement("div");
      tmp.innerHTML = headerHtml;
      while (tmp.firstChild) page.appendChild(tmp.firstChild);
      ctx.used = outerHeight(page);
    }
  };

  // Blocks already sitting on the right page must be left alone: appendChild on a
  // node that's already a child of ctx.page moves it to the *end*, which would
  // silently reorder same-page siblings that haven't been visited yet.
  const place = (block, height) => {
    if (block.parentNode !== ctx.page) ctx.page.appendChild(block);
    ctx.used += height;
  };

  blocks.forEach((block, idx) => {
    // data-pdf-keep-next: a small heading block that must not be stranded at the
    // bottom of a page — start a fresh page unless the next block's first chunk
    // (its label + first item/row, or the whole thing if atomic) also fits.
    if (block.hasAttribute("data-pdf-keep-next") && ctx.used > 0) {
      const next = blocks[idx + 1];
      const nextMin = next ? minLeadHeight(next) : 0;
      if (ctx.used + outerHeight(block) + nextMin > contentHeightPx) ctx.newPage();
    }
    placeBlock(block);
  });

  function placeBlock(block) {
    const kind = block.dataset.pdfBlock;
    if (kind === "page-break") {
      block.remove();
      if (ctx.used > 0) ctx.newPage();
      return;
    }
    const isGroup = kind === "group";
    const isFlow = kind === "flow";
    const height = outerHeight(block);

    if (ctx.used + height <= contentHeightPx) {
      place(block, height);
    } else if (isGroup) {
      splitGroup(ctx, block, contentHeightPx);
    } else if (isFlow) {
      splitFlow(ctx, block, contentHeightPx);
    } else if (height > contentHeightPx) {
      // Atomic block taller than a whole empty page by itself (e.g. an oversized
      // chart) — isolate it on its own page. buildPdf()'s canvas slicer is the
      // last-resort safety net if even that single page overflows.
      if (ctx.used > 0) ctx.newPage();
      place(block, height);
    } else {
      ctx.newPage();
      place(block, height);
    }
  }
}

// Smallest slice of a block that has to land on the same page as whatever
// precedes it: a flow's label + first item, a group's label + header + first row.
function minLeadHeight(block) {
  const kind = block.dataset.pdfBlock;
  if (kind === "flow") {
    const label = block.querySelector("[data-pdf-flow-label]");
    const first = block.querySelector("[data-pdf-flow-item]");
    return (label ? outerHeight(label) : 0) + (first ? outerHeight(first) : 0);
  }
  if (kind === "group") {
    const label = block.querySelector("[data-pdf-group-label]");
    const thead = block.querySelector("thead");
    const first = block.querySelector("[data-pdf-row]");
    return (label ? outerHeight(label) : 0) + (thead ? outerHeight(thead) : 0) + (first ? outerHeight(first) : 0);
  }
  if (kind === "page-break") return 0;
  return outerHeight(block);
}

// Split a flowing text/bullet section item-by-item across pages so long text never clips
// or jumps as one giant block. Repeats the section heading with "(continued)" on overflow pages.
function splitFlow(ctx, block, contentHeightPx) {
  const label = block.querySelector("[data-pdf-flow-label]");
  const listContainer = block.querySelector("[data-pdf-flow-list]") || block;
  const items = Array.from(listContainer.querySelectorAll(":scope > [data-pdf-flow-item]"));
  if (items.length === 0) {
    if (ctx.used > 0) ctx.newPage();
    if (block.parentNode !== ctx.page) ctx.page.appendChild(block);
    ctx.used += outerHeight(block);
    return;
  }

  const labelH = label ? outerHeight(label) : 0;
  const itemHeights = items.map(outerHeight);

  if (ctx.used > 0 && ctx.used + labelH + (itemHeights[0] ?? 0) > contentHeightPx) {
    ctx.newPage();
  }

  let currentWrap = null;
  const startContainer = (continued) => {
    if (continued && label && !block.hasAttribute("data-pdf-no-continued")) {
      const contLabel = label.cloneNode(true);
      contLabel.textContent = `${label.textContent} (continued)`;
      ctx.page.appendChild(contLabel);
      ctx.used += outerHeight(contLabel);
    }
    currentWrap = listContainer.cloneNode(false);
    ctx.page.appendChild(currentWrap);
  };

  if (label) {
    ctx.page.appendChild(label);
    ctx.used += labelH;
  }
  startContainer(false);

  items.forEach((item, i) => {
    const h = itemHeights[i];
    if (currentWrap.children.length > 0 && ctx.used + h > contentHeightPx) {
      ctx.newPage();
      startContainer(true);
    }
    currentWrap.appendChild(item);
    ctx.used += h;
  });

  block.remove();
}

// Move a labelled table's rows across as many pages as it takes, repeating the
// <thead> (and, on whichever page ends up last, the <tfoot>) on each continuation.
// Rows themselves are never split, only distributed whole.
function splitGroup(ctx, block, contentHeightPx) {
  const label = block.querySelector("[data-pdf-group-label]");
  const table = block.querySelector("table");
  const thead = table.querySelector("thead");
  const tfoot = table.querySelector("tfoot");
  const rows = Array.from(table.querySelectorAll(":scope > tbody > [data-pdf-row]"));

  // Freeze column widths before measuring. table-layout:auto (the default, and what
  // every one of these tables uses) recomputes each table's column widths from only
  // the rows *that table currently holds* — so a row measured here, while still part
  // of the full unsplit table, can wrap onto an extra line (and render taller) once
  // it ends up alone or with few siblings in one of the per-page clones startTable()
  // creates below. Locking every fragment to the widths the original — fully
  // populated — table already resolved to keeps wrapping, and therefore height,
  // identical between measurement and final capture.
  if (thead) {
    const headCells = Array.from(thead.querySelectorAll(":scope > tr > th"));
    const widths = headCells.map((th) => th.getBoundingClientRect().width);
    table.style.tableLayout = "fixed";
    headCells.forEach((th, i) => { th.style.width = `${widths[i]}px`; });
  }

  const labelH = label ? outerHeight(label) : 0;
  const theadH = thead ? outerHeight(thead) : 0;
  const tfootH = tfoot ? outerHeight(tfoot) : 0;
  const rowHeights = rows.map(outerHeight);

  if (ctx.used > 0 && ctx.used + labelH + theadH + (rowHeights[0] ?? 0) > contentHeightPx) {
    ctx.newPage();
  }

  // chunks[n] holds the tbody a page received rows into, plus the indices (into
  // `rows`/`rowHeights`) of the rows it holds — needed after the fill pass to find
  // and fix a short tail chunk without re-measuring anything.
  const chunks = [];
  let currentTable = null;
  let body = null;

  const startTable = (continued) => {
    if (continued && label && !block.hasAttribute("data-pdf-no-continued")) {
      // Continuation heading: same full label text (so the count keeps referring to
      // the whole set, not this page's subset) with a plain suffix appended.
      const node = label.cloneNode(true);
      node.textContent = `${label.textContent} - continued`;
      ctx.page.appendChild(node);
      ctx.used += outerHeight(node);
    }
    currentTable = table.cloneNode(false);
    if (thead) currentTable.appendChild(thead.cloneNode(true));
    body = document.createElement("tbody");
    currentTable.appendChild(body);
    ctx.page.appendChild(currentTable);
    ctx.used += theadH;
    chunks.push({ tbody: body, rowIdx: [] });
  };

  if (label) { ctx.page.appendChild(label); ctx.used += labelH; }
  startTable(false);

  rows.forEach((row, i) => {
    const h = rowHeights[i];
    if (body.children.length > 0 && ctx.used + h > contentHeightPx) {
      ctx.newPage();
      startTable(true);
    }
    body.appendChild(row);
    ctx.used += h;
    chunks[chunks.length - 1].rowIdx.push(i);
  });

  // Widow control: a continuation page left with only 1-2 rows reads as a mistake.
  // Pull rows back from the end of the previous page instead, as long as it can
  // spare them (leaving it with at least one row of its own).
  if (chunks.length > 1) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    if (last.rowIdx.length > 0 && last.rowIdx.length < MIN_TAIL_ROWS) {
      const need = Math.min(MIN_TAIL_ROWS - last.rowIdx.length, prev.rowIdx.length - 1);
      let pulled = 0;
      for (let k = 0; k < need; k++) {
        const donorRow = prev.tbody.lastElementChild;
        if (!donorRow) break;
        const idx = prev.rowIdx.pop();
        last.tbody.insertBefore(donorRow, last.tbody.firstChild);
        last.rowIdx.unshift(idx);
        pulled += rowHeights[idx];
      }
      ctx.used += pulled; // last page (= ctx.page) grew by exactly the rows pulled onto it
    }
  }

  if (tfoot) {
    if (body.children.length > 0 && ctx.used + tfootH > contentHeightPx) {
      ctx.newPage();
      startTable(true);
    }
    currentTable.appendChild(tfoot.cloneNode(true));
    ctx.used += tfootH;
  }

  block.remove();
}

// Split a canvas taller than one page's pixel budget into page-sized strips — a
// safety net for the rare block pagination couldn't avoid overflowing a page for
// (e.g. a single oversized image). Guarantees content is sliced across pages rather
// than silently dropped past the page edge.
function sliceCanvas(canvas, maxPageHeightPx) {
  const slices = [];
  for (let y = 0; y < canvas.height; y += maxPageHeightPx) {
    const sh = Math.min(maxPageHeightPx, canvas.height - y);
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = sh;
    c.getContext("2d").drawImage(canvas, 0, y, canvas.width, sh, 0, 0, canvas.width, sh);
    slices.push(c);
  }
  return slices;
}

// Build and save a PDF from pre-captured canvases at a given JPEG quality.
// Returns the jsPDF blob so the caller can check its size.
function buildPdf(canvases, quality) {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  let first = true;
  for (const canvas of canvases) {
    const pxPerMm = canvas.width / CONTENT_W_MM;
    const maxPageHeightPx = Math.floor(CONTENT_H_MM * pxPerMm);
    const slices = canvas.height > maxPageHeightPx ? sliceCanvas(canvas, maxPageHeightPx) : [canvas];
    for (const slice of slices) {
      const imgData = slice.toDataURL("image/jpeg", quality);
      const imgH = (slice.height / slice.width) * CONTENT_W_MM;
      if (!first) pdf.addPage();
      first = false;
      pdf.addImage(imgData, "JPEG", MARGIN_MM, MARGIN_MM, CONTENT_W_MM, imgH);
    }
  }
  return pdf;
}

function sanitizeClonedDocument(clonedDoc) {
  for (const styleEl of clonedDoc.querySelectorAll("style")) {
    const css = styleEl.textContent;
    if (css && UNSUPPORTED_COLOR_FN_RE.test(css)) {
      styleEl.textContent = replaceUnsupportedColorFuncs(css);
    }
  }
  const view = clonedDoc.defaultView || window;
  const rootProps = [
    "color", "backgroundColor",
    "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor",
    "outlineColor", "boxShadow",
  ];
  for (const el of [clonedDoc.documentElement, clonedDoc.body]) {
    if (!el) continue;
    const cs = view.getComputedStyle(el);
    for (const prop of rootProps) {
      const val = cs[prop];
      if (!val) continue;
      const resolved = replaceUnsupportedColorFuncs(val);
      if (resolved !== val) el.style[prop] = resolved;
    }
  }
}

// `opts.returnBlob`: build the PDF and resolve with its Blob instead of
// triggering a download (used by the top-bar Snapshot preview).
export async function exportPdf(reportEl, fileName, presetArg = EXPORT_PRESETS.compact, opts = {}) {
  const preset = typeof presetArg === "string"
    ? (EXPORT_PRESETS[presetArg] ?? EXPORT_PRESETS.compact)
    : (presetArg ?? EXPORT_PRESETS.compact);
  await document.fonts.ready;

  // Show off-screen at fixed A4 content width so html2canvas can measure and draw it.
  const prev = {
    display:  reportEl.style.display,
    position: reportEl.style.position,
    left:     reportEl.style.left,
    top:      reportEl.style.top,
    width:    reportEl.style.width,
  };
  Object.assign(reportEl.style, {
    display:  "block",
    position: "fixed",
    left:     "-9999px",
    top:      "0",
    width:    `${CONTENT_PX}px`,
  });

  // index.css scales the root font size with screen width; pin it to the 16px
  // the report layout (and CONTENT_H_PX pagination) is designed against.
  const rootEl = document.documentElement;
  const prevRootFontSize = rootEl.style.fontSize;
  rootEl.style.fontSize = "16px";

  let clone = null;
  const removeExportTextFixes = injectExportTextFixes();
  try {
    // Await every <img> in the report — including the cross-origin Mapbox static map.
    await waitForImages(reportEl);

    // Paginate a detached clone, never the live React-rendered tree: pagination
    // moves real DOM nodes between page containers, which React's own reconciliation
    // must never be surprised by on the next render.
    clone = reportEl.cloneNode(true);
    Object.assign(clone.style, {
      display: "block", position: "fixed", left: "-99999px", top: "0", width: `${CONTENT_PX}px`,
    });
    document.body.appendChild(clone);
    await waitForImages(clone);

    paginateReport(clone, CONTENT_H_PX - PAGE_SAFETY_MARGIN_PX);
    await waitForImages(clone); // header-template clones injected during pagination

    const pages = Array.from(clone.querySelectorAll(".pdf-page"));

    // Capture all pages first (expensive) — the PDF build (cheap) may repeat if we
    // need to step down JPEG quality to hit the email size target.
    const canvases = [];
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];

      // Capture from a small, isolated off-screen host rather than straight out of
      // the tall shared `clone` stack. html2canvas needs an internal render window
      // at least as tall as wherever the target sits within the source document it
      // clones — for a page buried several projects deep in a long report that can
      // be thousands of px, and `clone` being position:fixed means it never grows
      // document.scrollHeight to cover it (a plain windowHeight override sized off
      // the page's cumulative offset in that stack turned out not to be reliable
      // for pages requiring multiple continuation pages). Reparenting each page
      // into its own host bounds the required window height to ~one page, however
      // many total/continuation pages the report has.
      const host = document.createElement("div");
      Object.assign(host.style, { position: "fixed", left: "-99999px", top: "0", width: `${CONTENT_PX}px` });
      document.body.appendChild(host);
      host.appendChild(page); // moves page out of `clone`, not a clone of it

      const restoreColors = preResolveColors(page);
      try {
        const pageRect = page.getBoundingClientRect();
        canvases.push(await html2canvas(page, {
          scale:           preset.scale,
          useCORS:         true,
          allowTaint:      false,
          backgroundColor: "#ffffff",
          logging:         false,
          windowWidth:     CONTENT_PX,
          windowHeight:    Math.ceil(pageRect.height) + 50,
          scrollX:         0,
          scrollY:         0,
          onclone:         sanitizeClonedDocument,
        }));
      } catch (e) {
        throw new Error(`Export failed on page ${i + 1}: ${e.message}`);
      } finally {
        restoreColors();
        host.remove();
      }
    }

    // Build PDF — for the compact preset, step down JPEG quality until the blob
    // is under the email size target (minimum quality floor: 0.5).
    const MIN_QUALITY = 0.5;
    let quality = preset.jpegQuality;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      const pdf = buildPdf(canvases, quality);

      if (preset.emailTarget) {
        const blob = pdf.output("blob");
        if (blob.size > preset.emailTarget && quality > MIN_QUALITY) {
          quality = Math.max(MIN_QUALITY, +(quality - 0.1).toFixed(2));
          continue;
        }
      }

      if (opts.returnBlob) return pdf.output("blob");
      pdf.save(fileName);
      break;
    }
  } finally {
    if (clone && clone.parentNode) clone.parentNode.removeChild(clone);
    removeExportTextFixes();
    Object.assign(reportEl.style, prev);
    rootEl.style.fontSize = prevRootFontSize;
  }
}


/* ---------- full-bleed page frames (client stationery) ----------
 * exportPdf() above captures content inside fixed 14mm margins, which can't show
 * a letterhead that runs to the paper edge. These two helpers paginate the same
 * data-pdf-block markup against a caller-supplied content box, then hand each
 * page to `frame(pageEl, index, total)`, which returns a complete 794x1123px A4
 * page (header/footer images, absolute-positioned content). Used by the PSR
 * export and its on-screen preview, so the preview is exactly what exports. */

export const A4_PX = { w: 794, h: 1123 };

export async function paginateIntoFrames(flowEl, { contentWidthPx, contentHeightPx, frame }) {
  await document.fonts.ready;
  const clone = flowEl.cloneNode(true);
  Object.assign(clone.style, { display: "block", position: "fixed", left: "-99999px", top: "0", width: `${contentWidthPx}px` });
  document.body.appendChild(clone);
  try {
    await waitForImages(clone);
    paginateReport(clone, contentHeightPx - PAGE_SAFETY_MARGIN_PX);
    const pages = Array.from(clone.querySelectorAll(".pdf-page"));
    return pages.map((page, i) => frame(page, i, pages.length));
  } finally {
    clone.remove();
  }
}

export async function exportFramesToPdf(frames, fileName, presetArg = EXPORT_PRESETS.standard) {
  const preset = typeof presetArg === "string" ? (EXPORT_PRESETS[presetArg] ?? EXPORT_PRESETS.standard) : presetArg;
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  for (let i = 0; i < frames.length; i++) {
    const host = document.createElement("div");
    Object.assign(host.style, { position: "fixed", left: "-99999px", top: "0", width: `${A4_PX.w}px` });
    host.appendChild(frames[i]);
    document.body.appendChild(host);
    const restoreColors = preResolveColors(frames[i]);
    try {
      await waitForImages(host);
      const canvas = await html2canvas(frames[i], {
        scale: preset.scale, useCORS: true, allowTaint: false, backgroundColor: "#ffffff", logging: false,
        windowWidth: A4_PX.w, windowHeight: A4_PX.h + 50, scrollX: 0, scrollY: 0, onclone: sanitizeClonedDocument,
      });
      if (i > 0) pdf.addPage();
      pdf.addImage(canvas.toDataURL("image/jpeg", preset.jpegQuality), "JPEG", 0, 0, A4_W_MM, A4_H_MM);
    } catch (e) {
      throw new Error(`Export failed on page ${i + 1}: ${e.message}`);
    } finally {
      restoreColors();
      host.remove();
    }
  }
  pdf.save(fileName);
}
