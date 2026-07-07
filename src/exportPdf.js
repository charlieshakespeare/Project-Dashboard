import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

const CAPTURE_SCALE = 3;
const A4_W_MM = 210;
const MARGIN_MM = 14;
const CONTENT_W_MM = A4_W_MM - MARGIN_MM * 2; // 182mm
const CONTENT_PX = Math.round((CONTENT_W_MM / 25.4) * 96); // ≈688px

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
// setting it on the probe and reading back the computed value. Returns the resolved
// rgb string, or null if val doesn't need fixing or can't be resolved.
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
        entry.prev[prop] = el.style[prop]; // preserve any existing inline value
        el.style[prop] = rgb;
        dirty = true;
      }
    }
    if (dirty) saved.push(entry);
  }
  return () => {
    for (const { el, prev } of saved) {
      for (const [prop, val] of Object.entries(prev)) {
        el.style[prop] = val; // restore (empty string removes the inline property)
      }
    }
  };
}

export async function exportPdf(reportEl, fileName) {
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

  // Insert the color-resolve probe once for the duration of the export.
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
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

    for (let i = 0; i < pages.length; i++) {
      // Pre-resolve oklch / color() computed values to rgb on this page's elements
      // so html2canvas never encounters an unsupported color function.
      const restoreColors = preResolveColors(pages[i]);
      let canvas;
      try {
        canvas = await html2canvas(pages[i], {
          scale:           CAPTURE_SCALE,
          useCORS:         true,
          allowTaint:      false,
          backgroundColor: "#ffffff",
          logging:         false,
        });
      } catch (e) {
        throw new Error(`Export failed on page ${i + 1}: ${e.message}`);
      } finally {
        restoreColors();
      }

      const imgData = canvas.toDataURL("image/png");
      const imgH = (canvas.height / canvas.width) * CONTENT_W_MM;
      if (i > 0) pdf.addPage();
      pdf.addImage(imgData, "PNG", MARGIN_MM, MARGIN_MM, CONTENT_W_MM, imgH);
    }

    pdf.save(fileName);
  } finally {
    if (_probe.parentNode) _probe.parentNode.removeChild(_probe);
    Object.assign(reportEl.style, prev);
  }
}
