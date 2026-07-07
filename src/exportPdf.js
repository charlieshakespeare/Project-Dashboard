import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

// Increase for sharper output (2–3). 3 gives roughly 300dpi equivalent.
const CAPTURE_SCALE = 3;

const A4_W_MM = 210;
const MARGIN_MM = 14;
const CONTENT_W_MM = A4_W_MM - MARGIN_MM * 2; // 182mm
// A4 content width at 96dpi screen resolution (182mm → ≈688px).
// The report root is set to this width before capture so the aspect ratio
// maps cleanly to the jsPDF content area without any rescaling distortion.
const CONTENT_PX = Math.round((CONTENT_W_MM / 25.4) * 96);

export async function exportPdf(reportEl, fileName) {
  await document.fonts.ready;

  // Show off-screen at fixed A4 content width — temporarily overrides the
  // element's Tailwind `hidden` class so html2canvas can measure and draw it.
  const prev = {
    display:   reportEl.style.display,
    position:  reportEl.style.position,
    left:      reportEl.style.left,
    top:       reportEl.style.top,
    width:     reportEl.style.width,
  };
  Object.assign(reportEl.style, {
    display:  "block",
    position: "fixed",
    left:     "-9999px",
    top:      "0",
    width:    `${CONTENT_PX}px`,
  });

  // Await every <img> in the report — including the cross-origin Mapbox static
  // map which must finish loading before html2canvas touches the canvas.
  await Promise.all(
    Array.from(reportEl.querySelectorAll("img")).map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener("load",  resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      });
    })
  );

  const pages = Array.from(reportEl.querySelectorAll(".pdf-page"));

  try {
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

    for (let i = 0; i < pages.length; i++) {
      const canvas = await html2canvas(pages[i], {
        scale:           CAPTURE_SCALE,
        useCORS:         true,   // allow cross-origin images (Mapbox static map)
        allowTaint:      false,
        backgroundColor: "#ffffff",
        logging:         false,
      });

      const imgData = canvas.toDataURL("image/png");
      // Scale image to fill the content width; height is proportional.
      const imgH = (canvas.height / canvas.width) * CONTENT_W_MM;

      if (i > 0) pdf.addPage();
      pdf.addImage(imgData, "PNG", MARGIN_MM, MARGIN_MM, CONTENT_W_MM, imgH);
    }

    pdf.save(fileName);
  } finally {
    Object.assign(reportEl.style, prev);
  }
}
