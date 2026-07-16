import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

const A4_W_MM = 210;
const MARGIN_MM = 14;
const CONTENT_W_MM = A4_W_MM - MARGIN_MM * 2; // 182mm
const CONTENT_PX = Math.round((CONTENT_W_MM / 25.4) * 96); // ≈688px

// Preset config — tune scale and jpeg quality here.
// emailTarget: auto-reduce quality until the PDF blob is under this byte limit.
export const EXPORT_PRESETS = {
  compact:  { scale: 1.5, jpegQuality: 0.70, emailTarget: 15 * 1024 * 1024 },
  standard: { scale: 2,   jpegQuality: 0.85 },
  hires:    { scale: 3,   jpegQuality: 0.92 },
};

// CSS properties that html2canvas parses and that Tailwind v4 may emit as oklch().
const COLOR_PROPS = [
  "color", "backgroundColor",
  "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor",
];

// Reusable off-screen probe element — appended/removed once per export, reused across
// all toRgb() calls so we don't thrash the DOM for every element × property.
const _probe = document.createElement("span");
_probe.style.cssText =
  "position:fixed;left:-9999px;top:0;pointer-events:none;opacity:0;" +
  "color:#000;background-color:transparent;border-color:transparent";

// Ask the browser to resolve val (oklch / color(srgb ...) / etc.) to rgb(...) by
// setting it on the probe and reading back the computed value.
function toRgb(val) {
  if (!val || (!val.includes("oklch") && !val.includes("color("))) return null;
  _probe.style.backgroundColor = val;
  const resolved = window.getComputedStyle(_probe).backgroundColor;
  _probe.style.backgroundColor = "";
  return resolved.startsWith("rgb") ? resolved : null;
}

// Walk every element inside root, read its computed color properties, and inline any
// oklch / color() values as resolved rgb so html2canvas never encounters them.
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
      const rgb = toRgb(val);
      if (rgb) {
        entry.prev[prop] = el.style[prop];
        el.style[prop] = rgb;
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

// Build and save a PDF from pre-captured canvases at a given JPEG quality.
// Returns the jsPDF blob so the caller can check its size.
function buildPdf(canvases, quality) {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  for (let i = 0; i < canvases.length; i++) {
    const canvas = canvases[i];
    const imgData = canvas.toDataURL("image/jpeg", quality);
    const imgH = (canvas.height / canvas.width) * CONTENT_W_MM;
    if (i > 0) pdf.addPage();
    pdf.addImage(imgData, "JPEG", MARGIN_MM, MARGIN_MM, CONTENT_W_MM, imgH);
  }
  return pdf;
}

export async function exportPdf(reportEl, fileName, preset = EXPORT_PRESETS.compact) {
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

  document.body.appendChild(_probe);

  try {
    // Await every <img> in the report — including the cross-origin Mapbox static map.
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

    // Capture all pages first (expensive) — the PDF build (cheap) may repeat if we
    // need to step down JPEG quality to hit the email size target.
    const canvases = [];
    for (let i = 0; i < pages.length; i++) {
      const restoreColors = preResolveColors(pages[i]);
      try {
        canvases.push(await html2canvas(pages[i], {
          scale:           preset.scale,
          useCORS:         true,
          allowTaint:      false,
          backgroundColor: "#ffffff",
          logging:         false,
        }));
      } catch (e) {
        throw new Error(`Export failed on page ${i + 1}: ${e.message}`);
      } finally {
        restoreColors();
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

      pdf.save(fileName);
      break;
    }
  } finally {
    if (_probe.parentNode) _probe.parentNode.removeChild(_probe);
    Object.assign(reportEl.style, prev);
  }
}
