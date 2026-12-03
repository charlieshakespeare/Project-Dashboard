// Export orchestration: fetch each image from storage once, crop it to its
// layout slot, then hand the same pixels to either the Word builder or the
// PDF frame renderer — so both outputs show identical crops.

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement } from "react";
import * as db from "../db.js";
import { SLOTS, renderToSlot, loadAsset } from "./psrImages.js";
import { reportTitle, PSR_TEMPLATES } from "./psrModel.js";
import PsrDocument, { WDRC_ASSETS, PSR_PAGE, wdrcFrame } from "./PsrDocument.jsx";

function slotPlan(content) {
  const plan = [];
  if (content.cover?.image?.path) plan.push(["cover", content.cover.image.path, SLOTS.cover]);
  const photoSlot = content.photos?.perRow === 1 ? SLOTS.photo1 : SLOTS.photo2;
  for (const p of content.photos?.items ?? []) if (p.image?.path) plan.push([p.id, p.image.path, photoSlot]);
  if (content.siteMap?.enabled && content.siteMap.image?.path) plan.push(["siteMap", content.siteMap.image.path, SLOTS.siteMap]);
  return plan;
}

async function prepareImages(content, onProgress) {
  const plan = slotPlan(content);
  const out = {};
  let done = 0;
  await Promise.all(plan.map(async ([key, path, slot]) => {
    const blob = await db.downloadReportImage(path);
    out[key] = await renderToSlot(blob, slot);
    onProgress?.(++done, plan.length);
  }));
  return out;
}

export function psrFileName(content, period, ext, template = PSR_TEMPLATES.wdrc) {
  return `${reportTitle(content, period, template)}.${ext}`.replace(/[<>:"/\\|?*]+/g, "").trim();
}

export function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function exportPsrDocx(content, period, onProgress) {
  const [images, header, footer, { buildPsrDocx }] = await Promise.all([
    prepareImages(content, onProgress),
    loadAsset(WDRC_ASSETS.headerUrl),
    loadAsset(WDRC_ASSETS.footerUrl),
    import("./psrDocx.js"),
  ]);
  const blob = await buildPsrDocx({ content, period, images, header, footer });
  download(blob, psrFileName(content, period, "docx"));
}

/** Render the document off-screen and paginate it into full A4 frames. */
export async function renderPsrFrames(content, period, images, { headerSrc = WDRC_ASSETS.headerUrl, footerSrc = WDRC_ASSETS.footerUrl, showPlaceholders = false } = {}) {
  const { paginateIntoFrames } = await import("../exportPdf.js");
  const host = document.createElement("div");
  Object.assign(host.style, { position: "fixed", left: "-99999px", top: "0", width: `${PSR_PAGE.contentW}px` });
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(PsrDocument, { content, period, images, showPlaceholders })));
    return await paginateIntoFrames(host.firstElementChild, {
      contentWidthPx: PSR_PAGE.contentW,
      contentHeightPx: PSR_PAGE.contentH,
      frame: wdrcFrame(headerSrc, footerSrc),
    });
  } finally {
    root.unmount();
    host.remove();
  }
}

export async function exportPsrPdf(content, period, onProgress) {
  const prepared = await prepareImages(content, onProgress);
  const images = Object.fromEntries(Object.entries(prepared).map(([k, v]) => [k, { src: v.dataUrl, w: v.w, h: v.h }]));
  const [header, footer] = await Promise.all([loadAsset(WDRC_ASSETS.headerUrl), loadAsset(WDRC_ASSETS.footerUrl)]);
  const frames = await renderPsrFrames(content, period, images, { headerSrc: header.dataUrl, footerSrc: footer.dataUrl });
  const { exportFramesToPdf, EXPORT_PRESETS } = await import("../exportPdf.js");
  await exportFramesToPdf(frames, psrFileName(content, period, "pdf"), EXPORT_PRESETS.standard);
}
