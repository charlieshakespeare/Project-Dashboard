// Word export for imported client templates. Opens the client's own .docx with
// its body stripped (kept at import — see docxTemplateImport.js) and writes the
// report body into it, cloning the paragraph/run/table formatting captured from
// the original document. Styles, numbering, fonts, header, footer and page
// setup therefore come straight from the client's file.

import { lines } from "./psrModel.js";
import { renderTitle, templateFigureNumbers, rowCells } from "./templateModel.js";
import { pageOf, templateSlots, visibleSections } from "./templateLayout.js";
import { stripRootNs, xmlOf } from "./docxTemplateImport.js";

const EMU_PER_PX = 9525;
const TWIP_PER_PX = 15;
const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function run(rPr, text) {
  return `<w:r>${rPr ?? ""}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}
function para(ex, text) {
  return `<w:p>${ex?.pPr ?? ""}${text ? run(ex?.rPr, text) : ""}</w:p>`;
}
const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/** Parse a fragment of WordprocessingML using the original document's namespace declarations. */
function parseFragment(xml, ns) {
  const doc = new DOMParser().parseFromString(`<w:root xmlns:w="${W_NS}"${ns.replace(/\sxmlns:w="[^"]*"/, "")}>${xml}</w:root>`, "application/xml");
  return doc.documentElement.firstElementChild;
}
const kids = (el, name) => (el ? Array.from(el.children).filter((c) => c.localName === name) : []);
let NS = "";
const ser = (el) => stripRootNs(xmlOf(el), NS);

function cellExemplar(tc) {
  const p = kids(tc, "p")[0];
  const pPr = kids(p, "pPr")[0];
  const r = p ? Array.from(p.getElementsByTagName("*")).find((n) => n.localName === "r" && n.getElementsByTagName("*").length) : null;
  const rPr = r ? kids(r, "rPr")[0] : null;
  return { pPr: pPr ? ser(pPr) : "", rPr: rPr ? ser(rPr) : "" };
}

/** Clone a row exemplar, one cell per value. */
function fillRow(rowXml, values, ns, widthsTw) {
  const tr = parseFragment(rowXml, ns);
  if (!tr) return "";
  let cells = kids(tr, "tc");
  if (!cells.length) return "";
  while (cells.length < values.length) {
    tr.appendChild(cells[cells.length - 1].cloneNode(true));
    cells = kids(tr, "tc");
  }
  cells.slice(values.length).forEach((c) => tr.removeChild(c));
  cells = kids(tr, "tc");
  const parts = [];
  const trPr = kids(tr, "trPr")[0];
  const tblPrEx = kids(tr, "tblPrEx")[0];
  if (tblPrEx) parts.push(ser(tblPrEx));
  if (trPr) parts.push(ser(trPr));
  cells.forEach((tc, i) => {
    const tcPr = kids(tc, "tcPr")[0];
    let tcPrXml = tcPr ? ser(tcPr) : "<w:tcPr></w:tcPr>";
    if (widthsTw) {
      // Schema order: cnfStyle comes before tcW.
      const tcW = `<w:tcW w:w="${widthsTw[i]}" w:type="dxa"/>`;
      tcPrXml = tcPrXml.replace(/<w:tcW [^>]*\/>/, "");
      tcPrXml = /<w:cnfStyle [^>]*\/>/.test(tcPrXml) ? tcPrXml.replace(/(<w:cnfStyle [^>]*\/>)/, `$1${tcW}`) : tcPrXml.replace(/<w:tcPr>/, `<w:tcPr>${tcW}`);
    }
    tcPrXml = tcPrXml.replace(/<w:gridSpan [^>]*\/>|<w:vMerge[^>]*\/>/g, "");
    const ex = cellExemplar(tc);
    const ls = String(values[i] ?? "").split("\n");
    parts.push(`<w:tc>${tcPrXml}${ls.map((l) => para(ex, l)).join("")}</w:tc>`);
  });
  return `<w:tr>${parts.join("")}</w:tr>`;
}

const SIMPLE_TABLE = {
  tblPr: '<w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="8" w:space="0" w:color="000000"/><w:left w:val="single" w:sz="8" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="000000"/><w:right w:val="single" w:sz="8" w:space="0" w:color="000000"/><w:insideH w:val="single" w:sz="8" w:space="0" w:color="000000"/><w:insideV w:val="single" w:sz="8" w:space="0" w:color="000000"/></w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>',
  headerRow: '<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>x</w:t></w:r></w:p></w:tc></w:tr>',
  bodyRow: "<w:tr><w:tc><w:tcPr></w:tcPr><w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc></w:tr>",
};

/**
 * @param {object} args
 * @param {object} args.template   imported template
 * @param {Uint8Array|ArrayBuffer|Blob} args.base  stripped client .docx
 * @param {object} args.content    report content (v2)
 * @param {string} args.period     "YYYY-MM-01"
 * @param {object} args.images     key → { bytes, w, h } (key: section id or photo id; w/h in px)
 * @param {boolean} [args.asBuffer] return Uint8Array (tests) instead of Blob
 */
export async function buildTemplateDocx({ template, base, content, period, images = {}, asBuffer = false }) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(base);
  const ex = template.docx?.exemplars ?? {};
  const ns = template.docx?.ns ?? "";
  NS = ns;
  const pg = pageOf(template);
  const slots = templateSlots(template);
  const contentTw = Math.round(pg.contentW * TWIP_PER_PX);
  const figs = templateFigureNumbers(template, content);
  const anyTable = template.sections.find((s) => s.table)?.table ?? SIMPLE_TABLE;

  // Media bookkeeping.
  const media = [];
  let docPrId = 4000;
  const addImage = (im) => {
    const n = media.length + 1;
    const rId = `rIdTpl${n}`;
    media.push({ rId, file: `tplimg${n}.jpeg`, bytes: im.bytes });
    return rId;
  };
  const inline = (im, wPx, hPx) => {
    const rId = addImage(im);
    const id = ++docPrId;
    const cx = Math.round(wPx * EMU_PER_PX);
    const cy = Math.round(hPx * EMU_PER_PX);
    return `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  const imagePara = (im, maxW) => {
    const scale = Math.min(1, maxW / im.w);
    return `<w:p>${ex.image?.pPr ?? '<w:pPr><w:jc w:val="center"/></w:pPr>'}${inline(im, im.w * scale, im.h * scale)}</w:p>`;
  };
  const caption = (id, text) => {
    const n = figs[id];
    if (!n) return "";
    const t = String(text ?? "").trim();
    return para(ex.caption, `Figure ${n}${t ? `: ${t}` : ""}`);
  };
  const heading = (sec) => (sec.heading?.trim() ? para(sec.level === 2 ? ex.h2 ?? ex.h1 : ex.h1, sec.heading) : "");
  const bodyParas = (text) => lines(text).map((l) => para(ex.body, l)).join("");
  const bulletParas = (text) => lines(text).map((l) => para(ex.bullet ?? ex.body, l)).join("");

  const out = [];
  if (ex.title) out.push(para(ex.title, renderTitle(template, content, period)));

  for (const sec of visibleSections(template, content)) {
    const v = content.values?.[sec.id] ?? {};
    switch (sec.kind) {
      case "page_break":
        out.push(PAGE_BREAK);
        break;
      case "heading":
        out.push(heading(sec));
        break;
      case "cover": {
        const im = images[sec.id];
        if (!im) break;
        if (ex.cover?.xml) {
          const rId = addImage(im);
          const id = ++docPrId;
          out.push(ex.cover.xml
            .replace(/r:embed="[^"]*"/, `r:embed="${rId}"`)
            .replace(/<a:srcRect[^>]*\/>/g, "")
            .replace(/(<wp:docPr[^>]*\sid=")\d+"/, `$1${id}"`)
            .replace(/(<pic:cNvPr[^>]*\sid=")\d+"/, `$1${id}"`));
        } else {
          out.push(imagePara(im, pg.contentW));
        }
        break;
      }
      case "bullets":
        out.push(heading(sec), bodyParas(v.intro), bulletParas(v.text));
        break;
      case "text":
        out.push(heading(sec), bodyParas(v.text));
        break;
      case "image": {
        out.push(heading(sec), bodyParas(v.intro), bulletParas(v.list));
        const im = images[sec.id];
        if (im) out.push(imagePara(im, pg.contentW), caption(sec.id, v.caption));
        break;
      }
      case "photos": {
        out.push(heading(sec), bodyParas(v.intro));
        const items = (v.items ?? []).filter((p) => p.image && images[p.id]);
        const perRow = (v.perRow ?? sec.perRow) === 1 ? 1 : 2;
        if (perRow === 1) {
          for (const p of items) out.push(imagePara(images[p.id], slots.photo1.w), caption(p.id, p.caption));
        } else {
          const cellTw = Math.floor(contentTw / 2);
          const cell = (p) => `<w:tc><w:tcPr><w:tcW w:w="${cellTw}" w:type="dxa"/></w:tcPr>${p ? imagePara(images[p.id], slots.photo2.w) + caption(p.id, p.caption) : "<w:p/>"}</w:tc>`;
          const rows = [];
          for (let i = 0; i < items.length; i += 2) rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(items[i])}${cell(items[i + 1])}</w:tr>`);
          out.push(`<w:tbl><w:tblPr><w:tblW w:w="${cellTw * 2}" w:type="dxa"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="${cellTw}"/><w:gridCol w:w="${cellTw}"/></w:tblGrid>${rows.join("")}</w:tbl>`, "<w:p/>");
        }
        break;
      }
      case "table": {
        out.push(heading(sec), bodyParas(v.intro));
        const cols = sec.columns ?? [];
        const t = sec.table ?? anyTable;
        const widths = (sec.widths?.length === cols.length ? sec.widths : cols.map(() => 100 / cols.length));
        const widthsTw = widths.map((w) => Math.round((w / 100) * contentTw));
        const gridMatches = t.tblGrid && (t.tblGrid.match(/<w:gridCol /g) ?? []).length === cols.length && sec.table;
        const grid = gridMatches ? t.tblGrid : `<w:tblGrid>${widthsTw.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
        const filled = (v.rows ?? []).filter((r) => rowCells(r, cols).some((c) => c.trim()));
        const rowsXml = [
          fillRow(t.headerRow, cols, ns, gridMatches ? null : widthsTw),
          ...filled.map((r) => fillRow(t.bodyRow, rowCells(r, cols), ns, gridMatches ? null : widthsTw)),
        ];
        out.push(`<w:tbl>${t.tblPr ?? ""}${grid}${rowsXml.join("")}</w:tbl>`, bodyParas(v.note) || "<w:p/>");
        break;
      }
      default:
        break;
    }
  }

  const docXml = await zip.file("word/document.xml").async("string");
  zip.file("word/document.xml", docXml.replace("<!--BODY-->", out.join("")));

  if (media.length) {
    for (const m of media) zip.file(`word/media/${m.file}`, m.bytes);
    const relsPath = "word/_rels/document.xml.rels";
    const rels = await zip.file(relsPath).async("string");
    const add = media.map((m) => `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.file}"/>`).join("");
    zip.file(relsPath, rels.replace("</Relationships>", `${add}</Relationships>`));
    const ctPath = "[Content_Types].xml";
    const ct = await zip.file(ctPath).async("string");
    if (!/Extension="jpeg"/i.test(ct)) zip.file(ctPath, ct.replace("<Types", "<Types").replace(/(<Types[^>]*>)/, '$1<Default Extension="jpeg" ContentType="image/jpeg"/>'));
  }

  return zip.generateAsync({
    type: asBuffer ? "uint8array" : "blob",
    compression: "DEFLATE",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}
