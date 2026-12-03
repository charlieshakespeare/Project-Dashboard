// Export orchestration for imported-template reports (mirrors psrExport.js):
// fetch each image once, crop it to its layout slot, then feed the same pixels
// to the Word builder (templateDocx.js) or the PDF frame renderer.

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement } from "react";
import * as db from "../db.js";
import { renderToSlot } from "./psrImages.js";
import { renderTitle } from "./templateModel.js";
import { imagePlan, pageOf } from "./templateLayout.js";
import { loadTemplateAssets } from "./docxTemplateImport.js";
import TemplateDocument, { templateFrame } from "./TemplateDocument.jsx";
import { download } from "./psrExport.js";

const baseCache = new Map();

/** The template's stripped client .docx, cached per path for the session. */
export async function loadTemplateBase(template) {
  if (!template?.basePath) throw new Error("This template's Word file is missing — re-import it.");
  if (!baseCache.has(template.basePath)) {
    baseCache.set(template.basePath, db.downloadReportImage(template.basePath).then((b) => b.arrayBuffer()).then((ab) => new Uint8Array(ab)));
  }
  try {
    return await baseCache.get(template.basePath);
  } catch (e) {
    baseCache.delete(template.basePath);
    throw e;
  }
}

const assetCache = new Map();
/** Header/footer picture URLs for preview and PDF. */
export async function templateAssets(template) {
  const key = template.basePath;
  if (!assetCache.has(key)) assetCache.set(key, loadTemplateBase(template).then((base) => loadTemplateAssets(template, base)));
  return assetCache.get(key);
}

export async function prepareTemplateImages(template, content, onProgress) {
  const plan = imagePlan(template, content);
  const out = {};
  let done = 0;
  await Promise.all(plan.map(async ([key, path, slot]) => {
    const blob = await db.downloadReportImage(path);
    out[key] = await renderToSlot(blob, slot);
    onProgress?.(++done, plan.length);
  }));
  return out;
}

export function templateFileName(template, content, period, ext) {
  return `${renderTitle(template, content, period) || template.name}.${ext}`.replace(/[<>:"/\\|?*]+/g, "").trim();
}

export async function exportTemplateDocx(template, content, period, onProgress) {
  const [images, base, { buildTemplateDocx }] = await Promise.all([
    prepareTemplateImages(template, content, onProgress),
    loadTemplateBase(template),
    import("./templateDocx.js"),
  ]);
  const blob = await buildTemplateDocx({ template, base, content, period, images });
  download(blob, templateFileName(template, content, period, "docx"));
}

/** Render off-screen and paginate into full pages with the client's letterhead. */
export async function renderTemplateFrames(template, content, period, images, { headerSrc, footerSrc, showPlaceholders = false } = {}) {
  const { paginateIntoFrames } = await import("../exportPdf.js");
  const pg = pageOf(template);
  const host = document.createElement("div");
  Object.assign(host.style, { position: "fixed", left: "-99999px", top: "0", width: `${pg.contentW}px` });
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(TemplateDocument, { template, content, period, images, showPlaceholders })));
    return await paginateIntoFrames(host.firstElementChild, {
      contentWidthPx: pg.contentW,
      contentHeightPx: pg.contentH,
      frame: templateFrame(template, { headerSrc, footerSrc }),
    });
  } finally {
    root.unmount();
    host.remove();
  }
}

export async function exportTemplatePdf(template, content, period, onProgress) {
  const prepared = await prepareTemplateImages(template, content, onProgress);
  const images = Object.fromEntries(Object.entries(prepared).map(([k, v]) => [k, { src: v.dataUrl, w: v.w, h: v.h }]));
  const assets = await templateAssets(template);
  const frames = await renderTemplateFrames(template, content, period, images, assets);
  const { exportFramesToPdf, EXPORT_PRESETS } = await import("../exportPdf.js");
  await exportFramesToPdf(frames, templateFileName(template, content, period, "pdf"), EXPORT_PRESETS.standard);
}
