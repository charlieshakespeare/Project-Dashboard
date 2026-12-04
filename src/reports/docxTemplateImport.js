// Turn a client's .docx report into a reusable report template.
//
// The importer reads the document's structure (title, cover image, headings,
// bullet lists, tables, photos, captions) into template sections, guesses where
// each section's content comes from each month (dashboard milestones, risks,
// approvals, actions…), and keeps:
//   • a stripped copy of the .docx — styles, numbering, theme, fonts, header and
//     footer, page setup, but an empty body — that the Word export fills in
//     (templateDocx.js), so the output keeps the client's exact formatting;
//   • XML "exemplars" of each paragraph type (title, heading, body, bullet,
//     caption, image, tables) whose formatting the export clones;
//   • approximate CSS of the same (font, sizes, colours, table header fill)
//     plus the letterhead images and page geometry, for the on-screen preview
//     and PDF export;
//   • the document's own content as a "seed", so the first generated report
//     starts from the client's last real one.
//
// Everything is rules-based — no external services.

import { makeId } from "./psrModel.js";

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const MONTH_YEAR_RE = new RegExp(`\\b(?:${MONTHS})\\s+\\d{4}\\b`, "i");
const FIGURE_RE = /^\s*(?:figure|fig\.?)\s*(\d+)\s*[:.\-–]?\s*/i;

const EMU_PER_PX = 9525;
const TWIP_PER_PX = 15;

/* ---------------- XML helpers (namespace-agnostic) ---------------- */

const kids = (el, name) => (el ? Array.from(el.children).filter((c) => c.localName === name) : []);
const kid = (el, name) => kids(el, name)[0] ?? null;
const attr = (el, name) => (el ? el.getAttribute(`w:${name}`) ?? el.getAttribute(name) : null);

function descendants(el, name, { skip = [] } = {}) {
  const out = [];
  const walk = (n) => {
    for (const c of Array.from(n.children)) {
      if (skip.includes(c.localName)) continue;
      if (c.localName === name) out.push(c);
      walk(c);
    }
  };
  if (el) walk(el);
  return out;
}

// Namespace declarations on the document being imported (set per import).
let ROOT_NS = "";

/** Remove xmlns declarations already made, identically, on the document root;
 *  keeps inner ones (e.g. xmlns:a on <a:graphic>) the root doesn't provide. */
export function stripRootNs(xml, rootNs) {
  const declared = new Set([...String(rootNs).matchAll(/xmlns:([\w.-]+)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`));
  declared.add(`w=http://schemas.openxmlformats.org/wordprocessingml/2006/main`);
  return String(xml).replace(/\sxmlns(?::([\w.-]+))?="([^"]*)"/g, (all, prefix, uri) => (prefix && declared.has(`${prefix}=${uri}`) ? "" : prefix ? all : ""));
}

/** Drop xmlns declarations (the target document's root already declares them)
 *  and rsid noise so exemplars are compact and re-insertable. */
export function cleanXml(xml, rootNs = ROOT_NS) {
  return stripRootNs(xml, rootNs)
    .replace(/\sw:rsid\w*="[^"]*"/g, "")
    .replace(/\sw14:(?:paraId|textId)="[^"]*"/g, "");
}

/** Serialize an element exactly as qualified in the source (prefix:name), with
 *  its attributes as written — XMLSerializer implementations differ on whether
 *  they keep prefixes or switch to a default namespace, which Word rejects. */
export function xmlOf(node) {
  if (node.nodeType === 3) return escXml(node.nodeValue);
  if (node.nodeType !== 1) return "";
  const name = node.prefix ? `${node.prefix}:${node.localName}` : node.tagName;
  const attrs = Array.from(node.attributes).map((a) => ` ${a.name}="${escXml(a.value).replace(/"/g, "&quot;")}"`).join("");
  const inner = Array.from(node.childNodes).map(xmlOf).join("");
  return inner ? `<${name}${attrs}>${inner}</${name}>` : `<${name}${attrs}/>`;
}
const escXml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const serialize = (el) => cleanXml(xmlOf(el));

/** Visible paragraph text: skips text boxes and VML fallbacks (which duplicate text). */
function paraText(p) {
  return descendants(p, "t", { skip: ["txbxContent", "Fallback", "delText"] })
    .map((t) => t.textContent)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function textBoxTexts(p) {
  return descendants(p, "txbxContent", { skip: ["Fallback"] })
    .map((tb) => kids(tb, "p").map(paraText).filter(Boolean).join(" "))
    .filter(Boolean);
}

function imageRelIds(p) {
  return descendants(p, "blip", { skip: ["Fallback"] })
    .map((b) => b.getAttribute("r:embed"))
    .filter(Boolean);
}

const hasPageBreak = (p) =>
  descendants(p, "br").some((b) => attr(b, "type") === "page") || Boolean(kid(kid(p, "pPr"), "pageBreakBefore"));

/* ---------------- styles ---------------- */

function readStyles(stylesDoc) {
  const map = new Map();
  if (!stylesDoc) return map;
  for (const s of descendants(stylesDoc.documentElement, "style")) {
    const id = attr(s, "styleId");
    if (!id) continue;
    const pPr = kid(s, "pPr");
    const rPr = kid(s, "rPr");
    map.set(id, {
      id,
      type: attr(s, "type"),
      name: attr(kid(s, "name"), "val") ?? id,
      basedOn: attr(kid(s, "basedOn"), "val"),
      bold: boolProp(kid(rPr, "b")),
      italic: boolProp(kid(rPr, "i")),
      size: num(attr(kid(rPr, "sz"), "val")),
      color: attr(kid(rPr, "color"), "val"),
      font: attr(kid(rPr, "rFonts"), "ascii"),
      numbered: Boolean(kid(pPr, "numPr")),
      center: attr(kid(pPr, "jc"), "val") === "center",
      outline: num(attr(kid(pPr, "outlineLvl"), "val")),
    });
  }
  return map;
}

const num = (v) => (v == null || v === "" ? null : Number(v));
function boolProp(el) {
  if (!el) return null;
  const v = attr(el, "val");
  return !(v === "0" || v === "false" || v === "none");
}

function styleChain(styles, id) {
  const chain = [];
  let cur = id ? styles.get(id) : null;
  while (cur && chain.length < 10) {
    chain.push(cur);
    cur = cur.basedOn ? styles.get(cur.basedOn) : null;
  }
  return chain;
}

const fromChain = (chain, key) => {
  for (const s of chain) if (s[key] != null && s[key] !== false) return s[key];
  return null;
};

/* ---------------- paragraph classification ---------------- */

function describeParagraph(p, styles, defaults) {
  const pPr = kid(p, "pPr");
  const styleId = attr(kid(pPr, "pStyle"), "val");
  const chain = styleChain(styles, styleId);
  const styleName = chain[0]?.name ?? "";
  const runs = descendants(p, "r", { skip: ["txbxContent", "Fallback"] }).filter((r) => descendants(r, "t").some((t) => t.textContent.trim()));
  const runBold = runs.map((r) => boolProp(kid(kid(r, "rPr"), "b")));
  const styleBold = fromChain(chain, "bold");
  const bold = runs.length > 0 && runBold.every((b) => (b == null ? Boolean(styleBold) : b));
  const sizes = runs.map((r) => num(attr(kid(kid(r, "rPr"), "sz"), "val"))).filter(Boolean);
  const size = sizes.length ? Math.max(...sizes) : fromChain(chain, "size") ?? defaults.size;
  const text = paraText(p);
  const list = Boolean(kid(pPr, "numPr")) || Boolean(fromChain(chain, "numbered")) || /^list/i.test(styleName);
  const caption = /caption/i.test(styleName) || FIGURE_RE.test(text);
  const headingStyle = /^(heading|title|subtitle)/i.test(styleName) || fromChain(chain, "outline") != null;
  const center = attr(kid(pPr, "jc"), "val") === "center" || Boolean(fromChain(chain, "center"));
  return {
    el: p, text, list, caption, bold, size, center, styleName,
    images: imageRelIds(p),
    boxes: textBoxTexts(p),
    pageBreak: hasPageBreak(p),
    heading: Boolean(text) && !list && !caption && text.length <= 90 && (headingStyle || bold) && !/[.:;,]$/.test(text),
  };
}

/** pPr + first text run's rPr of a paragraph, for re-use with new text. */
function paragraphExemplar(p) {
  const pPr = kid(p, "pPr");
  let pPrXml = "";
  if (pPr) {
    const clone = pPr.cloneNode(true);
    for (const c of Array.from(clone.children)) if (c.localName === "sectPr") clone.removeChild(c);
    pPrXml = serialize(clone);
  }
  const run = descendants(p, "r", { skip: ["txbxContent", "Fallback"] }).find((r) => descendants(r, "t").some((t) => t.textContent.trim()));
  const rPr = kid(run, "rPr");
  return { pPr: pPrXml, rPr: rPr ? serialize(rPr) : "" };
}

/** A whole table's formatting: tblPr, grid, a header row and a body row. */
function tableExemplar(tbl) {
  const rows = kids(tbl, "tr");
  return {
    tblPr: kid(tbl, "tblPr") ? serialize(kid(tbl, "tblPr")) : "",
    tblGrid: kid(tbl, "tblGrid") ? serialize(kid(tbl, "tblGrid")) : "",
    headerRow: rows[0] ? serialize(rows[0]) : "",
    bodyRow: rows[1] ? serialize(rows[1]) : rows[0] ? serialize(rows[0]) : "",
  };
}

function tableMatrix(tbl) {
  return kids(tbl, "tr").map((tr) => kids(tr, "tc").map((tc) => kids(tc, "p").map(paraText).filter(Boolean).join("\n")));
}

function tableStyle(tbl) {
  const first = kids(tbl, "tr")[0];
  const cell = kids(first, "tc")[0];
  const fill = attr(kid(kid(cell, "tcPr"), "shd"), "fill");
  const run = cell ? descendants(cell, "r")[0] : null;
  return {
    headerFill: fill && fill !== "auto" ? `#${fill}` : null,
    headerColor: (() => { const c = attr(kid(kid(run, "rPr"), "color"), "val"); return c && c !== "auto" ? `#${c}` : null; })(),
  };
}

/* ---------------- source / carry guesses from headings ---------------- */

const has = (re, s) => re.test(String(s ?? ""));

export function guessSource(kind, heading, parentHeading = "") {
  const h = heading ?? "";
  if (kind === "table") {
    if (has(/risk/i, h)) return "risks";
    if (has(/forecast|upcoming|next|look.?ahead|planned/i, h)) return "milestones_forecast";
    if (has(/achiev|complet|this (period|month)|milestone/i, h)) return "milestones_achieved";
    return "none";
  }
  if (kind === "bullets") {
    if (has(/approv|certif|permit/i, parentHeading) || has(/approv/i, h)) {
      if (has(/complet|granted|approved|received|issued/i, h)) return "approvals_completed";
      if (has(/underway|progress|pending|outstanding|current/i, h)) return "approvals_underway";
    }
    if (has(/next|focus|look.?ahead|upcoming|forward/i, h)) return "next_focus";
    return "suggest";
  }
  if (kind === "text") return has(/financ|budget|cost/i, h) ? "financial" : "none";
  return "none";
}

function guessCarry(kind, heading, source) {
  if (kind === "image" || kind === "cover") return true;
  if (kind === "photos") return false;
  if (source === "risks") return true;
  if (kind === "table") return source === "none";
  if (kind === "text") return !has(/progress|update|highlight|snapshot|summary/i, heading);
  return false;
}

/* ---------------- header / footer / page ---------------- */

async function readRels(zip, partPath) {
  const dir = partPath.replace(/[^/]+$/, "");
  const file = partPath.replace(/^(.*\/)?([^/]+)$/, "$1_rels/$2.rels");
  const xml = await zip.file(file)?.async("string");
  const map = new Map();
  if (!xml) return map;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  for (const r of descendants(doc.documentElement, "Relationship")) {
    const target = r.getAttribute("Target") ?? "";
    const full = target.startsWith("/") ? target.slice(1) : normalisePath(dir + target);
    map.set(r.getAttribute("Id"), { type: r.getAttribute("Type") ?? "", target, full, mode: r.getAttribute("TargetMode") });
  }
  return map;
}

function normalisePath(p) {
  const out = [];
  for (const part of p.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp" };
const mimeOf = (path) => MIME[String(path).split(".").pop().toLowerCase()] ?? "application/octet-stream";

/** First picture in a header/footer part, with its placement on the page in px. */
async function readBandImage(zip, partPath, pageH, kind) {
  const xml = await zip.file(partPath)?.async("string");
  if (!xml) return { image: null, text: "" };
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const text = descendants(doc.documentElement, "p").map(paraText).filter(Boolean).join(" · ");
  const drawing = descendants(doc.documentElement, "drawing", { skip: ["Fallback"] }).find((d) => descendants(d, "blip").length);
  if (!drawing) return { image: null, text };
  const rels = await readRels(zip, partPath);
  const rel = rels.get(descendants(drawing, "blip")[0].getAttribute("r:embed"));
  const bytes = rel ? await zip.file(rel.full)?.async("uint8array") : null;
  if (!bytes) return { image: null, text };
  const extent = descendants(drawing, "extent")[0];
  const w = Math.round(Number(extent?.getAttribute("cx") ?? 0) / EMU_PER_PX);
  const h = Math.round(Number(extent?.getAttribute("cy") ?? 0) / EMU_PER_PX);
  const anchor = descendants(drawing, "anchor")[0];
  const offset = (axis) => {
    const pos = anchor ? descendants(anchor, axis === "h" ? "positionH" : "positionV")[0] : null;
    const off = pos ? descendants(pos, "posOffset")[0] : null;
    return { rel: pos?.getAttribute("relativeFrom") ?? null, px: off ? Math.round(Number(off.textContent) / EMU_PER_PX) : null, align: pos ? descendants(pos, "align")[0]?.textContent ?? null : null };
  };
  const hPos = offset("h");
  const vPos = offset("v");
  const left = hPos.rel === "page" && hPos.px != null ? hPos.px : 0;
  let top;
  if (vPos.rel === "page" && vPos.px != null) top = vPos.px;
  else if (vPos.align === "bottom" || kind === "footer") top = null; // pinned to the bottom
  else top = 0;
  return {
    // The picture itself stays inside the stored base .docx (see loadTemplateAssets).
    image: { media: rel.full, w, h, left, top: top == null ? null : Math.min(top, pageH - h) },
    text,
  };
}

function readPage(sectPr) {
  const pgSz = kid(sectPr, "pgSz");
  const pgMar = kid(sectPr, "pgMar");
  const tw = (el, name, fallback) => num(attr(el, name)) ?? fallback;
  const page = {
    wTw: tw(pgSz, "w", 11906), hTw: tw(pgSz, "h", 16838),
    topTw: tw(pgMar, "top", 1440), bottomTw: tw(pgMar, "bottom", 1440),
    leftTw: tw(pgMar, "left", 1440), rightTw: tw(pgMar, "right", 1440),
    footerTw: tw(pgMar, "footer", 708),
  };
  return {
    ...page,
    w: Math.round(page.wTw / TWIP_PER_PX), h: Math.round(page.hTw / TWIP_PER_PX),
    top: Math.round(page.topTw / TWIP_PER_PX), bottom: Math.round(page.bottomTw / TWIP_PER_PX),
    left: Math.round(page.leftTw / TWIP_PER_PX), right: Math.round(page.rightTw / TWIP_PER_PX),
    footerDist: Math.round(page.footerTw / TWIP_PER_PX),
  };
}

/* ---------------- base document (body stripped) ---------------- */

async function buildBase(zip, docXml, docDoc, rels) {
  const body = descendants(docDoc.documentElement, "body")[0];
  const finalSect = kid(body, "sectPr");
  // Keep everything up to <w:body>, then only the final section properties.
  const open = docXml.slice(0, docXml.search(/<w:body[\s>]/));
  const bodyOpen = /<w:body[^>]*>/.exec(docXml)[0];
  const sectXml = finalSect ? cleanXml(xmlOf(finalSect)) : "";
  const newDoc = `${open}${bodyOpen}<!--BODY-->${sectXml}</w:body></w:document>`;

  const base = zip; // everything needed from the original has been read by now
  base.file("word/document.xml", newDoc);

  // Drop body-only images (and their relationships); keep header/footer/style ones.
  const relsPath = "word/_rels/document.xml.rels";
  const relsXml = await zip.file(relsPath)?.async("string");
  if (relsXml) {
    const usedElsewhere = new Set();
    for (const name of Object.keys(zip.files)) {
      if (!/\.rels$/.test(name) || name === relsPath) continue;
      const x = await zip.file(name).async("string");
      for (const m of x.matchAll(/Target="([^"]+)"/g)) usedElsewhere.add(m[1].replace(/^.*\//, ""));
    }
    let next = relsXml;
    for (const [id, rel] of rels) {
      if (!/\/image$/.test(rel.type)) continue;
      next = next.replace(new RegExp(`<Relationship[^>]*Id="${id}"[^>]*/>`), "");
      const fileName = rel.full.replace(/^.*\//, "");
      if (!usedElsewhere.has(fileName)) base.remove(rel.full);
    }
    base.file(relsPath, next);
  }
  // Customer/SharePoint metadata isn't needed to render the document.
  return base.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/* ---------------- main ---------------- */

/**
 * @param {ArrayBuffer|Uint8Array|Blob} input  the client's .docx
 * @returns {{ template, base: Uint8Array, seedImages: Map<string, Blob>, warnings: string[] }}
 *   `template.seed` image fields are `{ pending: key }` until resolveSeedImages() uploads them.
 */
export async function importDocxTemplate(input, { name = "", projectId = null } = {}) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(input);
  const parser = new DOMParser();
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) throw new Error("That file isn't a Word document (word/document.xml is missing).");
  const docDoc = parser.parseFromString(docXml, "application/xml");
  ROOT_NS = [...(/<w:document[^>]*>/.exec(docXml)?.[0] ?? "").matchAll(/\sxmlns:[\w.-]+="[^"]*"/g)].map((m) => m[0]).join("");
  const stylesXml = await zip.file("word/styles.xml")?.async("string");
  const stylesDoc = stylesXml ? parser.parseFromString(stylesXml, "application/xml") : null;
  const styles = readStyles(stylesDoc);
  const rels = await readRels(zip, "word/document.xml");
  const warnings = [];

  // Document defaults: Normal style + docDefaults.
  const docDefaultsR = stylesDoc ? descendants(stylesDoc.documentElement, "rPrDefault")[0] : null;
  const normal = [...styles.values()].find((s) => s.type === "paragraph" && /^normal$/i.test(s.name));
  const defaults = {
    size: normal?.size ?? num(attr(descendants(docDefaultsR, "sz")[0], "val")) ?? 22,
    font: normal?.font ?? attr(descendants(docDefaultsR, "rFonts")[0], "ascii") ?? "Calibri",
    color: normal?.color && normal.color !== "auto" ? `#${normal.color}` : "#000000",
  };

  const body = descendants(docDoc.documentElement, "body")[0];
  const sectPr = kid(body, "sectPr") ?? descendants(body, "sectPr").pop();
  const page = readPage(sectPr);

  // Header / footer (default references).
  const refPath = (tag) => {
    const refs = kids(sectPr, tag);
    const ref = refs.find((r) => attr(r, "type") === "default") ?? refs[0];
    return ref ? rels.get(ref.getAttribute("r:id"))?.full : null;
  };
  const headerPart = refPath("headerReference");
  const footerPart = refPath("footerReference");
  const header = headerPart ? await readBandImage(zip, headerPart, page.h, "header") : { image: null, text: "" };
  const footer = footerPart ? await readBandImage(zip, footerPart, page.h, "footer") : { image: null, text: "" };
  if (footer.image && footer.image.top == null) footer.image.top = page.h - page.footerDist - footer.image.h;

  // Walk the body.
  const items = [];
  for (const el of Array.from(body.children)) {
    if (el.localName === "p") items.push({ type: "p", ...describeParagraph(el, styles, defaults) });
    else if (el.localName === "tbl") items.push({ type: "tbl", el });
    else if (el.localName === "sdt") {
      for (const child of Array.from(kid(el, "sdtContent")?.children ?? [])) {
        if (child.localName === "p") items.push({ type: "p", ...describeParagraph(child, styles, defaults) });
        else if (child.localName === "tbl") items.push({ type: "tbl", el: child });
      }
    }
  }

  const exemplars = {};
  const setEx = (key, p) => { if (!exemplars[key]) exemplars[key] = paragraphExemplar(p); };
  const css = { font: defaults.font, size: defaults.size / 2, color: defaults.color, headingSize: null, titleSize: null, headerFill: null, headerColor: null, captionColor: null };

  const sections = [];
  const seedValues = {};
  const seedImages = new Map();
  let imageSeq = 0;
  const media = async (rId) => {
    const rel = rels.get(rId);
    const bytes = rel ? await zip.file(rel.full)?.async("uint8array") : null;
    if (!bytes) return null;
    const key = `img${++imageSeq}`;
    seedImages.set(key, new Blob([bytes], { type: mimeOf(rel.full) }));
    return { pending: key };
  };

  // 1) Title: first text paragraph, if it precedes any image/heading-like block.
  let i = 0;
  while (i < items.length && items[i].type === "p" && !items[i].text && !items[i].images.length) i++;
  let title = null;
  if (items[i]?.type === "p" && items[i].text && !items[i].list) {
    const t = items[i];
    exemplars.title = paragraphExemplar(t.el);
    css.titleSize = t.size / 2;
    css.titleCenter = t.center;
    title = parseTitle(t.text);
    i++;
  }

  // 2) Cover: image paragraph(s) before the first heading.
  for (; i < items.length; i++) {
    const it = items[i];
    if (it.type !== "p") break;
    if (it.heading) break;
    if (it.pageBreak && !it.images.length && !it.text) { continue; }
    if (it.images.length && !sections.some((s) => s.kind === "cover")) {
      const drawing = descendants(it.el, "drawing", { skip: ["Fallback"] }).find((d) => descendants(d, "blip").length);
      const extent = descendants(drawing, "extent")[0];
      const anchored = descendants(drawing, "anchor").length > 0;
      const coverW = Math.round(Number(extent?.getAttribute("cx") ?? 0) / EMU_PER_PX);
      const coverH = Math.round(Number(extent?.getAttribute("cy") ?? 0) / EMU_PER_PX);
      // Only the drawing run is reusable: drop bookmarks/proofing marks (their
      // partners live elsewhere), VML fallbacks (they reference the old image) and alt text.
      const coverXml = serialize(it.el)
        .replace(/<w:bookmark(?:Start|End)\b[^>]*\/>|<w:proofErr\b[^>]*\/>/g, "")
        .replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/g, "")
        .replace(/\sdescr="[^"]*"/g, "")
        .replace(/<w:r>(?:(?!<w:r>)[\s\S])*?<w:t\b[\s\S]*?<\/w:r>/g, (r) => (r.includes("<w:drawing") ? r : ""));
      exemplars.cover = { xml: coverXml, w: coverW, h: coverH, fullBleed: anchored && coverW >= page.w - 4 };
      const sec = { id: makeId("sec"), kind: "cover", heading: "", carry: true, source: "none" };
      sections.push(sec);
      seedValues[sec.id] = { image: await media(it.images[0]) };
      continue;
    }
    if (it.text && !it.heading) break;
  }
  if (sections.some((s) => s.kind === "cover")) sections.push({ id: makeId("sec"), kind: "page_break", heading: "", carry: false, source: "none" });

  // 3) Group the rest into heading → items.
  const groups = [];
  let cur = null;
  let pendingBreak = false;
  for (; i < items.length; i++) {
    const it = items[i];
    if (it.type === "p" && it.pageBreak && !it.text && !it.images.length) { pendingBreak = true; continue; }
    if (it.type === "p" && it.heading && !it.images.length) {
      cur = { heading: it.text, el: it.el, size: it.size, items: [], breakBefore: pendingBreak || (it.pageBreak && groups.length > 0) };
      pendingBreak = false;
      groups.push(cur);
      continue;
    }
    if (!cur) { cur = { heading: "", el: null, items: [], breakBefore: false }; groups.push(cur); }
    if (it.type === "p" && it.pageBreak && (it.text || it.images.length)) pendingBreak = false;
    if (it.type === "p" && !it.text && !it.images.length && !it.boxes.length) continue;
    cur.items.push(it);
  }

  // Heading levels: a heading immediately followed by another heading is a group
  // heading (level 1) for the ones that follow, until the next heading at its size or larger.
  let parent = null;
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    const next = groups[g + 1];
    if (grp.items.length === 0 && next && grp.heading) {
      grp.level = 1;
      grp.group = true;
      parent = grp;
      continue;
    }
    if (parent && grp.size != null && parent.size != null && grp.size > parent.size) parent = null;
    if (parent && grp.heading && grp.size != null && parent.size != null && grp.size >= parent.size && !isSubHeading(grp.heading, parent.heading)) parent = null;
    grp.level = parent ? 2 : 1;
    grp.parent = parent?.heading ?? "";
  }

  for (const grp of groups) {
    if (grp.breakBefore) sections.push({ id: makeId("sec"), kind: "page_break", heading: "", carry: false, source: "none" });
    if (grp.el) {
      const key = grp.level === 2 ? "h2" : "h1";
      setEx(key, grp.el);
      if (key === "h1" && css.headingSize == null) css.headingSize = grp.size / 2;
      if (key === "h2" && css.subheadingSize == null) css.subheadingSize = grp.size / 2;
    }
    if (grp.group) {
      sections.push({ id: makeId("sec"), kind: "heading", heading: grp.heading, level: 1, carry: true, source: "none" });
      continue;
    }
    const parts = splitGroupAtTables(grp.items);
    for (const items of parts) {
      const first = items === parts[0];
      const sec = await buildSection({ ...grp, items }, { setEx, css, media });
      if (!sec) continue;
      if (!first) {
        sec.section.heading = "";
        sec.section.parentHeading = grp.heading || grp.parent || "";
      }
      sections.push(sec.section);
      if (sec.value) seedValues[sec.section.id] = sec.value;
    }
  }

  // Direct run formatting usually overrides the style defaults — prefer what the
  // body text actually uses for the preview's font and size.
  const runFmt = (ex) => ({
    font: /w:ascii="([^"]+)"/.exec(ex?.rPr ?? "")?.[1] ?? null,
    size: num(/<w:sz w:val="(\d+)"/.exec(ex?.rPr ?? "")?.[1]),
  });
  const bodyFmt = runFmt(exemplars.body?.rPr ? exemplars.body : exemplars.bullet);
  if (bodyFmt.font) css.font = bodyFmt.font;
  if (bodyFmt.size) css.size = bodyFmt.size / 2;
  css.headingFont = runFmt(exemplars.h1).font ?? css.font;

  if (!exemplars.body) exemplars.body = exemplars.bullet ? { pPr: "", rPr: exemplars.bullet.rPr } : { pPr: "", rPr: "" };
  if (!exemplars.h1) exemplars.h1 = { pPr: "", rPr: "<w:rPr><w:b/></w:rPr>" };
  if (!exemplars.h2) exemplars.h2 = exemplars.h1;
  if (!exemplars.caption) exemplars.caption = { pPr: '<w:pPr><w:pStyle w:val="Caption"/></w:pPr>', rPr: "" };
  if (!exemplars.title) exemplars.title = { pPr: '<w:pPr><w:jc w:val="center"/></w:pPr>', rPr: "<w:rPr><w:b/><w:sz w:val=\"32\"/></w:rPr>" };

  const nsDecl = ROOT_NS;

  const base = await buildBase(zip, docXml, docDoc, rels);

  const template = {
    id: makeId("tpl"),
    name: name || title?.prefix?.replace(/[\s\-–:|]+$/, "") || "Client report",
    createdAt: new Date().toISOString(),
    sourceProjectId: projectId,
    title: { pattern: title?.pattern ?? "{{projectTitle}} {{month}}", projectTitle: "" },
    page,
    header: header.image,
    footer: footer.image,
    headerText: header.text,
    footerText: footer.text,
    css,
    docx: { exemplars, ns: nsDecl },
    sections,
    seed: { v: 2, projectTitle: title?.projectTitle ?? "", values: seedValues },
  };
  if (!sections.some((s) => s.kind !== "page_break")) warnings.push("No headings were found — the template has no sections. Add them in the builder.");
  return { template, base, seedImages, warnings };
}

// A section can render only one table. Keep adjacent tables and any pictures or
// lists around them as separate sections, in the order they appeared in Word.
function splitGroupAtTables(items) {
  if (!items.some((item) => item.type === "tbl")) return [items];
  const parts = [];
  let current = [];
  let table = false;
  let richParagraph = false;
  for (const item of items) {
    const isTable = item.type === "tbl";
    const isRich = item.type === "p" && (item.list || item.images.length || item.caption || item.boxes.length);
    if ((isTable && (table || richParagraph)) || (isRich && table)) {
      parts.push(current);
      current = [];
      table = false;
      richParagraph = false;
    }
    current.push(item);
    table ||= isTable;
    richParagraph ||= isRich;
  }
  parts.push(current);
  return parts;
}

function isSubHeading(heading, parentHeading) {
  // Known sub-headings stay under their parent even when sized the same.
  if (/approv|certif/i.test(parentHeading)) return /complet|underway|progress|pending|outstanding|granted/i.test(heading);
  if (/progress|update/i.test(parentHeading)) return !/milestone|forecast|financ|risk|approv|next|focus|site/i.test(heading);
  return false;
}

/** "Monthly Project Status Report - Thomas Jack Park Project November 2026"
 *  → prefix "Monthly Project Status Report - ", project "Thomas Jack Park Project". */
export function parseTitle(text) {
  const m = MONTH_YEAR_RE.exec(text);
  const withoutMonth = m ? (text.slice(0, m.index) + "\u0000" + text.slice(m.index + m[0].length)) : text;
  const sep = /\s[-–—|:]\s/.exec(withoutMonth);
  let prefix = "";
  let rest = withoutMonth;
  if (sep) {
    prefix = withoutMonth.slice(0, sep.index + sep[0].length);
    rest = withoutMonth.slice(sep.index + sep[0].length);
  }
  const before = rest.split("\u0000")[0].trim();
  const after = rest.includes("\u0000") ? rest.split("\u0000")[1] : "";
  if (!before) {
    return { pattern: (prefix + rest).replace("\u0000", "{{month}}").trim(), projectTitle: "", prefix };
  }
  const pattern = `${prefix}{{projectTitle}}${m ? (rest.includes("\u0000") ? " {{month}}" : "") : ""}${after}`.replace(/\s+/g, " ").trim();
  return { pattern, projectTitle: before.replace(/[\s,]+$/, ""), prefix: prefix.trim() };
}

async function buildSection(grp, { setEx, css, media }) {
  const heading = grp.heading;
  const its = grp.items;
  const level = grp.level ?? 1;
  const tables = its.filter((x) => x.type === "tbl");
  const paras = its.filter((x) => x.type === "p");
  const imgParas = paras.filter((p) => p.images.length);
  const listParas = paras.filter((p) => p.list && p.text);
  const base = { id: makeId("sec"), heading, level, parentHeading: grp.parent ?? "" };

  // Captions: Caption-style paragraphs, "Figure n:" paragraphs and text boxes.
  const captionTexts = [];
  for (const p of paras) {
    const raw = [...(p.caption && p.text ? [p.text] : []), ...p.boxes.filter((b) => FIGURE_RE.test(b))];
    for (const t of raw) {
      // A text box can be repeated across mc:Choice/AlternateContent; and one
      // paragraph's text may hold several "Figure n:" captions back to back.
      for (const piece of t.split(/(?=\bfig(?:ure|\.)\s*\d+\s*[:.\-–])/i)) {
        const s = piece.trim();
        if (s && !captionTexts.includes(s)) captionTexts.push(s);
      }
    }
    if (p.caption && p.text) setEx("caption", p.el);
    if (p.caption && css.captionColor == null) {
      const run = descendants(p.el, "r")[0];
      const c = attr(kid(kid(run, "rPr"), "color"), "val");
      css.captionColor = c && c !== "auto" ? `#${c}` : null;
    }
  }
  const numbered = captionTexts.map((t, idx) => ({ n: Number(FIGURE_RE.exec(t)?.[1] ?? 1000 + idx), idx, t: t.replace(FIGURE_RE, "").trim() }));
  numbered.sort((a, b) => a.n - b.n || a.idx - b.idx);
  const captions = numbered.map((c) => c.t);

  const plain = (list) => list.filter((p) => !p.list && !p.caption && p.text && !p.images.length);

  if (tables.length) {
    const tbl = tables[0].el;
    const matrix = tableMatrix(tbl);
    const columns = (matrix[0] ?? []).map((c) => c.replace(/\s+/g, " ").trim());
    const firstTableIdx = its.indexOf(tables[0]);
    const intro = plain(its.slice(0, firstTableIdx)).map((p) => p.text).join("\n");
    const note = plain(its.slice(firstTableIdx + 1)).map((p) => p.text).join("\n");
    for (const p of plain(its)) setEx("body", p.el);
    const ts = tableStyle(tbl);
    if (ts.headerFill && !css.headerFill) css.headerFill = ts.headerFill;
    if (ts.headerColor && !css.headerColor) css.headerColor = ts.headerColor;
    const source = guessSource("table", heading, grp.parent);
    const widths = columnWidths(tbl, columns.length);
    const section = { ...base, kind: "table", columns, widths, source, carry: guessCarry("table", heading, source), table: tableExemplar(tbl) };
    const rows = matrix.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => {
      const row = { id: makeId("row") };
      columns.forEach((_, ci) => { row[`c${ci}`] = r[ci] ?? ""; });
      return row;
    });
    return { section, value: { intro, note, rows } };
  }

  if (imgParas.length) {
    const ids = imgParas.flatMap((p) => p.images);
    setEx("image", imgParas[0].el);
    const intro = plain(its.slice(0, its.indexOf(imgParas[0]))).map((p) => p.text).join("\n");
    for (const p of plain(its)) setEx("body", p.el);
    for (const p of listParas) setEx("bullet", p.el);
    const mapLike = /map|plan|layout|zone|location/i.test(heading);
    if (ids.length === 1 && (mapLike || listParas.length)) {
      const section = { ...base, kind: "image", source: "none", carry: true };
      return {
        section,
        value: { intro, list: listParas.map((p) => p.text).join("\n"), image: await media(ids[0]), caption: captions[0] ?? "" },
      };
    }
    const perRow = Math.min(2, Math.max(...imgParas.map((p) => p.images.length)));
    const items = [];
    for (let k = 0; k < ids.length; k++) {
      items.push({ id: makeId("ph"), image: await media(ids[k]), caption: captions[k] ?? "" });
    }
    const section = { ...base, kind: "photos", perRow, source: "none", carry: false };
    return { section, value: { intro, perRow, items } };
  }

  if (listParas.length) {
    for (const p of listParas) setEx("bullet", p.el);
    const firstList = its.indexOf(listParas[0]);
    const introParas = plain(its.slice(0, firstList));
    for (const p of introParas) setEx("body", p.el);
    const source = guessSource("bullets", heading, grp.parent);
    const section = { ...base, kind: "bullets", source, carry: guessCarry("bullets", heading, source) };
    // Non-list paragraphs after the list are kept as further bullets' context in the intro.
    return { section, value: { intro: introParas.map((p) => p.text).join("\n"), text: listParas.map((p) => p.text).join("\n") } };
  }

  const texts = plain(its);
  for (const p of texts) setEx("body", p.el);
  const source = guessSource("text", heading, grp.parent);
  const section = { ...base, kind: "text", source, carry: guessCarry("text", heading, source) };
  return { section, value: { text: texts.map((p) => p.text).join("\n") } };
}

function columnWidths(tbl, n) {
  const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((g) => num(attr(g, "w")) ?? 0);
  const total = cols.reduce((a, b) => a + b, 0);
  if (cols.length !== n || !total) return Array.from({ length: n }, () => 100 / Math.max(1, n));
  return cols.map((w) => Math.round((w / total) * 1000) / 10);
}

/** Upload the seed's pending images and swap `{ pending }` for `{ path, width, height }`. */
export async function resolveSeedImages(seed, seedImages, upload) {
  const cache = new Map();
  const resolve = async (img) => {
    if (!img?.pending) return img ?? null;
    if (!cache.has(img.pending)) {
      const blob = seedImages.get(img.pending);
      cache.set(img.pending, blob ? await upload(blob) : null);
    }
    return cache.get(img.pending);
  };
  const values = {};
  for (const [id, v] of Object.entries(seed.values ?? {})) {
    const next = { ...v };
    if ("image" in next) next.image = await resolve(next.image);
    if (Array.isArray(next.items)) next.items = await Promise.all(next.items.map(async (p) => ({ ...p, image: await resolve(p.image) })));
    values[id] = next;
  }
  return { ...seed, values };
}

/** Object URLs for the letterhead pictures inside a template's base .docx. */
export async function loadTemplateAssets(template, base) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(base);
  const url = async (band) => {
    const entry = band?.media ? zip.file(band.media) : null;
    if (!entry) return null;
    const blob = new Blob([await entry.async("uint8array")], { type: mimeOf(band.media) });
    return URL.createObjectURL(blob);
  };
  return { headerSrc: await url(template.header), footerSrc: await url(template.footer) };
}
