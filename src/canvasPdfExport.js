// 1:1 multi-page A4 PDF exporter for visual canvas report templates.
// Each .canvas-pdf-page is rendered at exact A4 dimensions (794 x 1123 px)
// and placed onto its own A4 PDF page (210 x 297 mm) with zero layout shift.

import { PAGE_W, PAGE_H } from "./canvasTemplateModel.js";

const A4_W_MM = 210;
const A4_H_MM = 297;

async function waitForImages(root) {
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((res) => {
        img.addEventListener("load", res, { once: true });
        img.addEventListener("error", res, { once: true });
      });
    })
  );
}

export async function exportCanvasPagesToPdf(containerEl, fileName = "Report.pdf") {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const pageNodes = Array.from(containerEl.querySelectorAll("[data-canvas-pdf-page]"));
  if (pageNodes.length === 0) throw new Error("No pages to export.");

  // Temporarily reveal off-screen at exact 1:1 A4 pixel dimensions
  const prevStyle = containerEl.style.cssText;
  containerEl.style.cssText =
    "position:fixed;left:-10000px;top:0;display:block;visibility:visible;opacity:1;pointer-events:none;background:#ffffff;";

  try {
    await waitForImages(containerEl);
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });

    for (let i = 0; i < pageNodes.length; i++) {
      const node = pageNodes[i];
      const canvas = await html2canvas(node, {
        scale: 2,
        width: PAGE_W,
        height: PAGE_H,
        windowWidth: PAGE_W,
        windowHeight: PAGE_H,
        backgroundColor: "#ffffff",
        useCORS: true,
        logging: false,
      });

      if (i > 0) pdf.addPage("a4", "portrait");
      const imgData = canvas.toDataURL("image/jpeg", 0.9);
      pdf.addImage(imgData, "JPEG", 0, 0, A4_W_MM, A4_H_MM, undefined, "FAST");
    }

    pdf.save(fileName);
  } finally {
    containerEl.style.cssText = prevStyle;
  }
}
