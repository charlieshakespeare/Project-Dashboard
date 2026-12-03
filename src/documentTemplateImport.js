// Import existing client reports (.pdf or .docx) into editable A4 visual canvas templates.
// - PDF: renders each page as a crisp A4 background image (preserving client headers,
//   footers, logos, fonts, and layout 100% pixel-for-pixel) so users can drop opaque
//   fillable text/image/table boxes directly over the sections that change each month.
// - DOCX: parses Word XML (headers, footers, headings, paragraphs, embedded images, and
//   tables) into movable/resizable canvas elements where any text or image can be kept
//   static or marked as a fillable input.

import {
  PAGE_W,
  PAGE_H,
  ACCENT,
  makeId,
  createTextElement,
  createImageElement,
  createRectElement,
  createTableElement,
} from "./canvasTemplateModel.js";

function cleanBaseName(fileName) {
  return String(fileName || "Imported Report")
    .replace(/\.(pdf|docx)$/i, "")
    .replace(/[_-]+/g, " ")
    .trim() || "Imported Template";
}

/**
 * Group raw PDF.js textContent items (already mapped to A4 canvas coordinates)
 * into clean paragraph/section bounding boxes so users can 1-click any text
 * area on an imported PDF to turn it into an editable text box.
 */
export function groupPdfTextItems(items) {
  const valid = (items ?? [])
    .filter((it) => it && String(it.text || "").trim().length > 0 && it.w > 2 && it.h > 2)
    .sort((a, b) => (Math.abs(a.y - b.y) > 6 ? a.y - b.y : a.x - b.x));

  if (valid.length === 0) return [];

  // 1. Merge items on the same horizontal line
  const lines = [];
  for (const it of valid) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= Math.max(6, last.fontSize * 0.55) && it.x - (last.x + last.w) < 40) {
      const right = Math.max(last.x + last.w, it.x + it.w);
      const bottom = Math.max(last.y + last.h, it.y + it.h);
      last.x = Math.min(last.x, it.x);
      last.y = Math.min(last.y, it.y);
      last.w = right - last.x;
      last.h = bottom - last.y;
      last.text = `${last.text} ${it.text}`.replace(/\s+/g, " ").trim();
      last.fontSize = Math.max(last.fontSize, it.fontSize);
    } else {
      lines.push({ ...it });
    }
  }

  // 2. Group consecutive lines with similar font size & small vertical gap into blocks
  const blocks = [];
  for (const line of lines) {
    const prev = blocks[blocks.length - 1];
    const vGap = prev ? line.y - (prev.y + prev.h) : Infinity;
    const sameSize = prev && Math.abs(prev.fontSize - line.fontSize) <= 2.5;
    const xOverlap = prev && Math.min(prev.x + prev.w, line.x + line.w) > Math.max(prev.x, line.x) - 20;

    if (prev && sameSize && xOverlap && vGap >= -4 && vGap <= Math.max(10, prev.fontSize * 0.9)) {
      const right = Math.max(prev.x + prev.w, line.x + line.w);
      const bottom = Math.max(prev.y + prev.h, line.y + line.h);
      prev.x = Math.min(prev.x, line.x);
      prev.y = Math.min(prev.y, line.y);
      prev.w = right - prev.x;
      prev.h = bottom - prev.y;
      prev.text = `${prev.text}\n${line.text}`;
    } else {
      blocks.push({ ...line });
    }
  }

  // Add slight padding so masking white box cleanly covers original ink
  return blocks.map((b, idx) => ({
    id: `blk-${idx}`,
    x: Math.max(0, Math.round(b.x - 4)),
    y: Math.max(0, Math.round(b.y - 3)),
    w: Math.min(PAGE_W, Math.round(b.w + 10)),
    h: Math.min(PAGE_H, Math.round(b.h + 8)),
    fontSize: Math.min(28, Math.max(9, Math.round(b.fontSize))),
    text: b.text,
  }));
}

/** Render each page of an uploaded PDF file into a crisp A4 page background image + clickable text blocks. */
export async function importPdfAsCanvasTemplate(file) {
  const [pdfjsLib, workerMod] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const pages = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const pdfPage = await pdf.getPage(p);
    const baseVp = pdfPage.getViewport({ scale: 1 });
    // Render at 1.5x A4 width for crisp text while keeping JSON payload reasonable
    const targetW = Math.round(PAGE_W * 1.5);
    const scale = targetW / baseVp.width;
    const vp = pdfPage.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    const bgImage = canvas.toDataURL("image/jpeg", 0.86);

    // Extract text items mapped to 794x1123 canvas space (matching object-contain top-center)
    let detectedTextBlocks = [];
    try {
      const a4Scale = Math.min(PAGE_W / baseVp.width, PAGE_H / baseVp.height);
      const renderedW = baseVp.width * a4Scale;
      const offsetX = (PAGE_W - renderedW) / 2;
      const a4Vp = pdfPage.getViewport({ scale: a4Scale });
      const tc = await pdfPage.getTextContent();
      const rawItems = (tc.items ?? []).map((item) => {
        const tx = pdfjsLib.Util.transform(a4Vp.transform, item.transform);
        const fontSize = Math.hypot(tx[2], tx[3]) || (item.height * a4Scale) || 12;
        const x = tx[4] + offsetX;
        const y = tx[5] - fontSize;
        const w = (item.width || 0) * a4Scale;
        const h = Math.max(fontSize * 1.15, (item.height || 0) * a4Scale);
        return { x, y, w, h, fontSize, text: item.str || "" };
      });
      detectedTextBlocks = groupPdfTextItems(rawItems);
    } catch {
      detectedTextBlocks = [];
    }

    pages.push({
      id: makeId("pg"),
      bg: "#FFFFFF",
      bgImage,
      detectedTextBlocks,
      elements: [],
    });
  }

  return {
    id: makeId("tpl"),
    kind: "canvas",
    name: cleanBaseName(file.name),
    description: `Imported from ${file.name} (${pages.length} page${pages.length === 1 ? "" : "s"}). Use Replace Text or Replace Image to place fillable boxes over the original PDF.`,
    pages,
  };
}

function uint8ToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function getParagraphText(pNode) {
  const texts = Array.from(pNode.getElementsByTagName("*"))
    .filter((n) => n.localName === "t" || n.localName === "br" || n.localName === "tab")
    .map((n) => (n.localName === "br" ? "\n" : n.localName === "tab" ? " " : n.textContent || ""));
  return texts.join("").replace(/\s+/g, " ").trim();
}

function getParagraphStyleInfo(pNode) {
  let styleVal = "";
  let isBold = false;
  let hasList = false;
  for (const n of Array.from(pNode.getElementsByTagName("*"))) {
    if (n.localName === "pStyle") {
      styleVal = n.getAttribute("w:val") || n.getAttribute("val") || "";
    } else if (n.localName === "b") {
      const v = n.getAttribute("w:val") || n.getAttribute("val");
      if (v !== "0" && v !== "false") isBold = true;
    } else if (n.localName === "numPr") {
      hasList = true;
    }
  }
  const isHeading = /heading|title|subtitle/i.test(styleVal);
  return { styleVal, isHeading, isBold, hasList };
}

function getParagraphImageRelIds(pNode) {
  const ids = [];
  for (const n of Array.from(pNode.getElementsByTagName("*"))) {
    if (n.localName === "blip") {
      const rId = n.getAttribute("r:embed") || n.getAttribute("embed");
      if (rId) ids.push(rId);
    }
  }
  return ids;
}

function guessMimeFromPath(targetPath) {
  const lower = String(targetPath || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function estimateTextBoxHeight(text, fontSize, boxW) {
  const charsPerLine = Math.max(20, Math.floor((boxW - 20) / (fontSize * 0.56)));
  const lines = String(text || "").split("\n").reduce((sum, line) => {
    return sum + Math.max(1, Math.ceil(line.length / charsPerLine));
  }, 0);
  return Math.min(360, Math.max(36, Math.round(lines * fontSize * 1.48 + 20)));
}

/**
 * Parse a .docx Word document (ArrayBuffer) into a multi-page editable A4 canvas template,
 * preserving header/footer text, headings, body text blocks, embedded images, and tables.
 */
export async function importDocxAsCanvasTemplate(arrayBuffer, fileName) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(arrayBuffer);

  const parser = new DOMParser();

  // 1. Parse relationships (rId -> word/media/...)
  const relsMap = new Map();
  const relsXml = await zip.file("word/_rels/document.xml.rels")?.async("string");
  if (relsXml) {
    const relDoc = parser.parseFromString(relsXml, "application/xml");
    for (const rel of Array.from(relDoc.getElementsByTagName("*")).filter((n) => n.localName === "Relationship")) {
      const id = rel.getAttribute("Id");
      const target = rel.getAttribute("Target");
      if (id && target) relsMap.set(id, target);
    }
  }

  // Helper to load media dataUrl by rId
  const mediaCache = new Map();
  const loadMediaByRelId = async (rId) => {
    if (mediaCache.has(rId)) return mediaCache.get(rId);
    const target = relsMap.get(rId);
    if (!target) return "";
    const fullPath = target.startsWith("word/") ? target : `word/${target.replace(/^\/+/, "")}`;
    const entry = zip.file(fullPath);
    if (!entry) return "";
    const bytes = await entry.async("uint8array");
    const mime = guessMimeFromPath(fullPath);
    const dataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
    mediaCache.set(rId, dataUrl);
    return dataUrl;
  };

  // 2. Extract Header & Footer text (if present in the Word doc)
  const extractPartText = async (pattern) => {
    const match = Object.keys(zip.files).find((k) => pattern.test(k));
    if (!match) return "";
    const xml = await zip.file(match)?.async("string");
    if (!xml) return "";
    const doc = parser.parseFromString(xml, "application/xml");
    const parts = Array.from(doc.getElementsByTagName("*"))
      .filter((n) => n.localName === "p")
      .map(getParagraphText)
      .filter(Boolean);
    return parts.join(" · ");
  };

  const headerText = await extractPartText(/^word\/header\d*\.xml$/i);
  const footerText = await extractPartText(/^word\/footer\d*\.xml$/i);

  // 3. Parse word/document.xml body children in document order
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) throw new Error("Invalid .docx file (missing word/document.xml).");
  const xmlDoc = parser.parseFromString(docXml, "application/xml");
  const body = Array.from(xmlDoc.getElementsByTagName("*")).find((n) => n.localName === "body");
  if (!body) throw new Error("Invalid .docx file (missing document body).");

  // Collect structured blocks: heading, text, image, table
  const blocks = [];
  let textBuffer = [];
  let imageCounter = 1;

  const flushTextBuffer = () => {
    if (!textBuffer.length) return;
    blocks.push({ kind: "text", text: textBuffer.join("\n") });
    textBuffer = [];
  };

  for (const child of Array.from(body.children)) {
    if (child.localName === "p") {
      const imgRelIds = getParagraphImageRelIds(child);
      const text = getParagraphText(child);
      const { isHeading, isBold, hasList } = getParagraphStyleInfo(child);

      if (imgRelIds.length > 0) {
        flushTextBuffer();
        for (const rId of imgRelIds) {
          const src = await loadMediaByRelId(rId);
          if (src) blocks.push({ kind: "image", src, label: `Image ${imageCounter++}` });
        }
      }

      if (text) {
        const looksLikeHeading = isHeading || (isBold && text.length < 85 && !hasList && !text.endsWith("."));
        if (looksLikeHeading) {
          flushTextBuffer();
          blocks.push({ kind: "heading", text });
        } else {
          textBuffer.push(hasList ? `• ${text}` : text);
        }
      }
    } else if (child.localName === "tbl") {
      flushTextBuffer();
      const trNodes = Array.from(child.children).filter((n) => n.localName === "tr");
      const matrix = trNodes.map((tr) =>
        Array.from(tr.children)
          .filter((n) => n.localName === "tc")
          .map((tc) =>
            Array.from(tc.getElementsByTagName("*"))
              .filter((n) => n.localName === "p")
              .map(getParagraphText)
              .filter(Boolean)
              .join(" ")
          )
      ).filter((row) => row.some((cell) => cell.trim() !== ""));

      if (matrix.length > 0) {
        const colCount = Math.max(...matrix.map((r) => r.length));
        const headers = Array.from({ length: colCount }, (_, c) => matrix[0][c] || `Col ${c + 1}`);
        const rows = matrix.slice(1).map((r) => Array.from({ length: colCount }, (_, c) => r[c] || ""));
        blocks.push({
          kind: "table",
          headers,
          rows: rows.length ? rows : [headers.map(() => "")],
        });
      }
    }
  }
  flushTextBuffer();

  // 4. Flow blocks onto A4 pages with header & footer
  const MARGIN_X = 40;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 714
  const TOP_Y = headerText ? 76 : 44;
  const MAX_Y = PAGE_H - 64;

  const pages = [];
  let curPage = null;
  let y = TOP_Y;

  const startNewPage = () => {
    const pg = { id: makeId("pg"), bg: "#FFFFFF", elements: [] };
    if (headerText) {
      pg.elements.push(
        createRectElement({ x: 0, y: 0, w: PAGE_W, h: 52, bg: "#111827" }),
        createRectElement({ x: 0, y: 52, w: PAGE_W, h: 4, bg: ACCENT }),
        createTextElement({
          x: MARGIN_X, y: 12, w: CONTENT_W, h: 28,
          label: "Document Header", text: headerText, editable: false,
          fontSize: 12, bold: true, color: "#FFFFFF", bg: "transparent", borderColor: "transparent", borderWidth: 0, padding: 2,
        })
      );
    }
    pg.elements.push(
      createRectElement({ x: MARGIN_X, y: PAGE_H - 44, w: CONTENT_W, h: 1, bg: "#E5E7EB" }),
      createTextElement({
        x: MARGIN_X, y: PAGE_H - 38, w: CONTENT_W - 100, h: 22,
        label: "Document Footer", text: footerText || cleanBaseName(fileName), editable: false,
        fontSize: 10, color: "#6B7280", bg: "transparent", borderColor: "transparent", borderWidth: 0, padding: 2,
      }),
      createTextElement({
        x: PAGE_W - MARGIN_X - 90, y: PAGE_H - 38, w: 90, h: 22,
        label: "Page Number", text: `Page ${pages.length + 1}`, editable: false,
        fontSize: 10, align: "right", color: "#6B7280", bg: "transparent", borderColor: "transparent", borderWidth: 0, padding: 2,
      })
    );
    pages.push(pg);
    curPage = pg;
    y = TOP_Y;
  };

  startNewPage();

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "heading") {
      const h = 30;
      if (y + h + 40 > MAX_Y) startNewPage();
      const isFirstTitle = pages.length === 1 && i === 0;
      curPage.elements.push(
        createTextElement({
          x: MARGIN_X, y, w: CONTENT_W, h: isFirstTitle ? 36 : h,
          label: isFirstTitle ? "Report Title" : b.text.slice(0, 32),
          text: b.text,
          editable: isFirstTitle,
          fontSize: isFirstTitle ? 18 : 14,
          bold: true,
          color: "#111827",
          bg: "transparent",
          borderColor: "transparent",
          borderWidth: 0,
          padding: 2,
        })
      );
      y += isFirstTitle ? 40 : 30;
      if (!isFirstTitle) {
        curPage.elements.push(createRectElement({ x: MARGIN_X, y, w: CONTENT_W, h: 2, bg: ACCENT }));
        y += 10;
      }
    } else if (b.kind === "text") {
      const h = estimateTextBoxHeight(b.text, 12, CONTENT_W);
      if (y + h > MAX_Y && y > TOP_Y + 20) startNewPage();
      const clampedH = Math.min(h, MAX_Y - y);
      curPage.elements.push(
        createTextElement({
          x: MARGIN_X, y, w: CONTENT_W, h: clampedH,
          label: "Text Section",
          text: b.text,
          placeholder: "Enter updated text…",
          editable: true,
          fontSize: 12,
          color: "#1F2937",
          bg: "#FFFFFF",
          borderColor: "#E5E7EB",
          borderWidth: 1,
          padding: 8,
        })
      );
      y += clampedH + 12;
    } else if (b.kind === "image") {
      const imgH = 240;
      if (y + imgH > MAX_Y && y > TOP_Y + 20) startNewPage();
      curPage.elements.push(
        createImageElement({
          x: MARGIN_X, y, w: CONTENT_W, h: Math.min(imgH, MAX_Y - y),
          label: b.label,
          src: b.src,
          editable: true,
          borderRadius: 4,
        })
      );
      y += Math.min(imgH, MAX_Y - y) + 12;
    } else if (b.kind === "table") {
      const tblH = Math.min(340, Math.max(96, (b.rows.length + 1) * 32 + 12));
      if (y + tblH > MAX_Y && y > TOP_Y + 20) startNewPage();
      curPage.elements.push(
        createTableElement({
          x: MARGIN_X, y, w: CONTENT_W, h: Math.min(tblH, MAX_Y - y),
          label: "Table",
          headers: b.headers,
          rows: b.rows,
          editable: true,
        })
      );
      y += Math.min(tblH, MAX_Y - y) + 14;
    }
  }

  return {
    id: makeId("tpl"),
    kind: "canvas",
    name: cleanBaseName(fileName),
    description: `Imported from ${fileName} (${pages.length} page${pages.length === 1 ? "" : "s"}). Toggle any text or image box between Static (keep) and Fillable (replace).`,
    pages,
  };
}

/** Auto-dispatch .pdf or .docx upload into a visual canvas template. */
export async function importDocumentAsCanvasTemplate(file) {
  const lower = (file?.name || "").toLowerCase();
  if (lower.endsWith(".pdf")) {
    return importPdfAsCanvasTemplate(file);
  }
  if (lower.endsWith(".docx")) {
    const buf = await file.arrayBuffer();
    return importDocxAsCanvasTemplate(buf, file.name);
  }
  throw new Error("Please upload a .pdf or .docx report file.");
}
