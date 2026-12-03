// Page geometry and image slots for imported templates — shared by the preview
// (TemplateDocument.jsx), the PDF export and the Word export (templateDocx.js)
// so all three crop and size images identically. Units are CSS px @96dpi.

import { lines } from "./psrModel.js";

const DEFAULT_PAGE = { w: 794, h: 1123, top: 96, bottom: 96, left: 96, right: 96, footerDist: 47 };

export function pageOf(template) {
  const p = { ...DEFAULT_PAGE, ...(template?.page ?? {}) };
  const contentW = p.w - p.left - p.right;
  // Leave room for a footer image if it intrudes into the bottom margin.
  const footerTop = template?.footer?.top ?? null;
  const bottomEdge = footerTop != null ? Math.min(p.h - p.bottom, footerTop - 12) : p.h - p.bottom;
  return { ...p, contentW, contentH: bottomEdge - p.top };
}

export function templateSlots(template) {
  const pg = pageOf(template);
  const cover = template?.docx?.exemplars?.cover;
  const half = Math.floor((pg.contentW - 24) / 2);
  return {
    cover: cover?.w && cover?.h ? { w: cover.w, h: cover.h, crop: true, fullBleed: Boolean(cover.fullBleed) } : { w: pg.contentW, h: Math.round(pg.contentW * 0.75), crop: true, fullBleed: false },
    photo2: { w: half, h: Math.round(half * 1.18), crop: true },
    photo1: { w: Math.round(pg.contentW * 0.95), h: Math.round(pg.contentW * 0.95 * 0.75), crop: true },
    image: { w: Math.round(pg.contentW * 0.95), h: Math.round(pg.contentW * 0.85), crop: false },
  };
}

/** [key, path, slot] for every image a report shows; key is "cover:<secId>", a photo id or a section id. */
export function imagePlan(template, content) {
  const slots = templateSlots(template);
  const plan = [];
  for (const sec of template.sections) {
    const v = content.values?.[sec.id];
    if (!v) continue;
    if (sec.kind === "cover" && v.image?.path) plan.push([sec.id, v.image.path, slots.cover]);
    if (sec.kind === "image" && v.image?.path) plan.push([sec.id, v.image.path, slots.image]);
    if (sec.kind === "photos") {
      const slot = (v.perRow ?? sec.perRow) === 1 ? slots.photo1 : slots.photo2;
      for (const p of v.items ?? []) if (p.image?.path) plan.push([p.id, p.image.path, slot]);
    }
  }
  return plan;
}

/** Whether a section has anything to print this month (empty ones are left out). */
export function sectionHasContent(sec, v) {
  if (!v) return false;
  switch (sec.kind) {
    case "bullets": return lines(v.text).length > 0;
    case "text": return lines(v.text).length > 0;
    case "table": return (v.rows ?? []).some((r) => Object.keys(r).some((k) => /^c\d+$/.test(k) && String(r[k] ?? "").trim()));
    case "photos": return (v.items ?? []).some((p) => p.image);
    case "image": return Boolean(v.image);
    case "cover": return Boolean(v.image);
    default: return false;
  }
}

/** Sections to render, dropping group headings whose children are all empty and
 *  page breaks with nothing after them. */
export function visibleSections(template, content, { showEmpty = false } = {}) {
  const secs = template.sections;
  const shown = secs.map((s) => showEmpty ? true : sectionHasContent(s, content.values?.[s.id]));
  if (!showEmpty) {
    secs.forEach((s, i) => {
      if (s.kind === "heading") {
        for (let j = i + 1; j < secs.length && secs[j].kind !== "heading" && !(secs[j].level !== 2 && secs[j].kind !== "page_break"); j++) {
          if (shown[j]) { shown[i] = true; break; }
        }
      }
    });
    secs.forEach((s, i) => {
      if (s.kind === "page_break") shown[i] = secs.slice(i + 1).some((x, k) => shown[i + 1 + k] && x.kind !== "page_break");
    });
  }
  // Never start the document (after the title) with a page break, nor double them.
  const out = [];
  secs.forEach((s, i) => {
    if (!shown[i]) return;
    if (s.kind === "page_break" && (out.length === 0 || out[out.length - 1].kind === "page_break")) return;
    out.push(s);
  });
  return out;
}
