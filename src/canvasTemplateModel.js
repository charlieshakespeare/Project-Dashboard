// Visual A4 document template model (794 x 1123 px at 96 DPI = exact A4 ratio).
// Every element has fixed (x, y, w, h) coordinates so filling text or uploading
// images NEVER alters the template's layout.

export const PAGE_W = 794;
export const PAGE_H = 1123;
export const ACCENT = "#92D050";

export const FONT_FAMILIES = [
  { label: "Segoe UI (Brand)", value: "'Segoe UI', system-ui, sans-serif" },
  { label: "Clean Sans", value: "Inter, -apple-system, Helvetica, Arial, sans-serif" },
  { label: "Editorial Serif", value: "Georgia, 'Times New Roman', serif" },
  { label: "Monospace", value: "ui-monospace, SFMono-Regular, Menlo, monospace" },
];

export function makeId(prefix = "el") {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function createTextElement(overrides = {}) {
  return {
    id: makeId("txt"),
    type: "text",
    x: 48,
    y: 120,
    w: 320,
    h: 110,
    label: "Text Field",
    placeholder: "Enter text…",
    text: "",
    editable: true, // true = fillable input when using template; false = static locked text
    required: false,
    fontFamily: FONT_FAMILIES[0].value,
    fontSize: 13,
    lineHeight: 1.4,
    bold: false,
    italic: false,
    underline: false,
    uppercase: false,
    align: "left",
    color: "#111827",
    bg: "#FFFFFF",
    borderColor: "#E5E7EB",
    borderWidth: 1,
    borderRadius: 3,
    padding: 10,
    shadow: false,
    opacity: 1,
    ...overrides,
  };
}

export function createImageElement(overrides = {}) {
  return {
    id: makeId("img"),
    type: "image",
    x: 48,
    y: 120,
    w: 340,
    h: 220,
    label: "Image Box",
    editable: true, // true = uploadable placeholder when using template; false = static image (e.g. logo)
    required: false,
    src: "",        // dataUrl (static image or default)
    borderRadius: 4,
    borderColor: "transparent",
    borderWidth: 0,
    shadow: false,
    opacity: 1,
    ...overrides,
  };
}

export function createRectElement(overrides = {}) {
  return {
    id: makeId("box"),
    type: "rect",
    x: 0,
    y: 0,
    w: PAGE_W,
    h: 6,
    bg: ACCENT,
    borderColor: "transparent",
    borderWidth: 0,
    borderRadius: 0,
    shadow: false,
    opacity: 1,
    ...overrides,
  };
}

export function createTableElement(overrides = {}) {
  return {
    id: makeId("tbl"),
    type: "table",
    x: 40,
    y: 160,
    w: 714,
    h: 200,
    label: "Table",
    editable: true,
    required: false,
    headerBg: "#111827",
    headerColor: "#FFFFFF",
    stripeBg: "#F9FAFB",
    borderColor: "#E5E7EB",
    fontSize: 11,
    headers: ["Item", "Status", "Owner", "Target Date"],
    rows: [
      ["", "", "", ""],
      ["", "", "", ""],
      ["", "", "", ""],
    ],
    ...overrides,
  };
}

export function createCalloutElement(overrides = {}) {
  return createTextElement({
    w: 226,
    h: 88,
    label: "KPI / Callout",
    placeholder: "On Track",
    text: "KPI / Metric\nValue",
    editable: true,
    fontSize: 14,
    bold: true,
    color: "#111827",
    bg: "#F8FAFC",
    borderColor: ACCENT,
    borderWidth: 2,
    borderRadius: 6,
    padding: 12,
    shadow: true,
    ...overrides,
  });
}

export function createBlankPage() {
  return {
    id: makeId("pg"),
    elements: [
      createRectElement({ x: 0, y: 0, w: PAGE_W, h: 64, bg: "#111827" }),
      createRectElement({ x: 0, y: 64, w: PAGE_W, h: 5, bg: ACCENT }),
      createTextElement({
        x: 40, y: 16, w: 560, h: 36,
        label: "Header Title",
        text: "Project Status Report",
        editable: false,
        fontSize: 18,
        bold: true,
        color: "#FFFFFF",
        bg: "transparent",
        borderColor: "transparent",
        padding: 4,
      }),
    ],
  };
}

export function createBlankCanvasTemplate() {
  return {
    id: makeId("tpl"),
    kind: "canvas",
    name: "",
    description: "",
    pages: [createBlankPage()],
  };
}

/** Built-in starter 2-page visual Monthly Project Status Report template. */
export function createDefaultCanvasTemplates() {
  return [
    {
      id: "tpl-canvas-monthly",
      kind: "canvas",
      name: "Monthly Project Status Report",
      description: "2-page visual A4 report with cover photo, key highlights, progress photos, project progress, financial status, and key risks.",
      pages: [
        {
          id: "pg-1",
          elements: [
            createRectElement({ id: "p1-hdr", x: 0, y: 0, w: PAGE_W, h: 74, bg: "#111827" }),
            createRectElement({ id: "p1-bar", x: 0, y: 74, w: PAGE_W, h: 5, bg: ACCENT }),
            createTextElement({
              id: "p1-title", x: 40, y: 14, w: 520, h: 32,
              label: "Report Title", placeholder: "Monthly Project Status Report - Project Name",
              text: "Monthly Project Status Report",
              editable: true, required: true, fontSize: 19, bold: true,
              color: "#FFFFFF", bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createTextElement({
              id: "p1-month", x: 570, y: 20, w: 184, h: 32,
              label: "Reporting Month", placeholder: "e.g. November 2026",
              text: "",
              editable: true, required: true, fontSize: 13, bold: false, align: "right",
              color: "#D1D5DB", bg: "transparent", borderColor: "transparent", padding: 4,
            }),
            createImageElement({
              id: "p1-hero", x: 40, y: 98, w: 714, h: 260,
              label: "Cover / Hero Image", editable: true, required: false, borderRadius: 4,
            }),
            createTextElement({
              id: "p1-hl-lbl", x: 40, y: 374, w: 714, h: 28,
              label: "Section Heading", text: "Project Snapshot & Key Highlights",
              editable: false, fontSize: 15, bold: true, color: "#111827",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createRectElement({ id: "p1-hl-line", x: 40, y: 402, w: 714, h: 2, bg: ACCENT }),
            createTextElement({
              id: "p1-highlights", x: 40, y: 412, w: 714, h: 220,
              label: "Key Highlights", placeholder: "• Enter key highlights for this reporting period…",
              text: "", editable: true, required: true, fontSize: 12,
              color: "#1F2937", bg: "#FAFAFA", borderColor: "#E5E7EB", padding: 10,
            }),
            createTextElement({
              id: "p1-img-lbl", x: 40, y: 650, w: 714, h: 28,
              label: "Section Heading", text: "Site Images",
              editable: false, fontSize: 15, bold: true, color: "#111827",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createRectElement({ id: "p1-img-line", x: 40, y: 678, w: 714, h: 2, bg: ACCENT }),
            createImageElement({
              id: "p1-photo-1", x: 40, y: 692, w: 348, h: 260,
              label: "Site Photo 1", editable: true, required: false, borderRadius: 4,
            }),
            createTextElement({
              id: "p1-cap-1", x: 40, y: 958, w: 348, h: 52,
              label: "Figure 1 Caption", placeholder: "Figure 1: Enter photo caption…",
              text: "", editable: true, fontSize: 11, italic: true, color: "#4B5563",
              bg: "transparent", borderColor: "#E5E7EB", padding: 6,
            }),
            createImageElement({
              id: "p1-photo-2", x: 406, y: 692, w: 348, h: 260,
              label: "Site Photo 2", editable: true, required: false, borderRadius: 4,
            }),
            createTextElement({
              id: "p1-cap-2", x: 406, y: 958, w: 348, h: 52,
              label: "Figure 2 Caption", placeholder: "Figure 2: Enter photo caption…",
              text: "", editable: true, fontSize: 11, italic: true, color: "#4B5563",
              bg: "transparent", borderColor: "#E5E7EB", padding: 6,
            }),
          ],
        },
        {
          id: "pg-2",
          elements: [
            createRectElement({ id: "p2-hdr", x: 0, y: 0, w: PAGE_W, h: 52, bg: "#111827" }),
            createRectElement({ id: "p2-bar", x: 0, y: 52, w: PAGE_W, h: 4, bg: ACCENT }),
            createTextElement({
              id: "p2-hdr-txt", x: 40, y: 12, w: 714, h: 28,
              label: "Running Header", text: "Monthly Project Status Report — Progress, Risks & Next Period Focus",
              editable: false, fontSize: 13, bold: true, color: "#FFFFFF",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createTextElement({
              id: "p2-prog-lbl", x: 40, y: 76, w: 714, h: 28,
              label: "Section Heading", text: "Project Progress — Construction & Delivery",
              editable: false, fontSize: 15, bold: true, color: "#111827",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createRectElement({ id: "p2-prog-line", x: 40, y: 104, w: 714, h: 2, bg: ACCENT }),
            createTextElement({
              id: "p2-progress", x: 40, y: 114, w: 714, h: 240,
              label: "Construction & Delivery", placeholder: "• Enter construction & delivery updates…",
              text: "", editable: true, required: false, fontSize: 12,
              color: "#1F2937", bg: "#FAFAFA", borderColor: "#E5E7EB", padding: 10,
            }),
            createTextElement({
              id: "p2-fin-lbl", x: 40, y: 374, w: 714, h: 28,
              label: "Section Heading", text: "Financial Status",
              editable: false, fontSize: 15, bold: true, color: "#111827",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createRectElement({ id: "p2-fin-line", x: 40, y: 402, w: 714, h: 2, bg: ACCENT }),
            createTextElement({
              id: "p2-financial", x: 40, y: 412, w: 714, h: 120,
              label: "Financial Status", placeholder: "Enter financial status summary…",
              text: "The project remains financially on track, with sufficient contingency still available.",
              editable: true, required: false, fontSize: 12,
              color: "#1F2937", bg: "#FAFAFA", borderColor: "#E5E7EB", padding: 10,
            }),
            createTextElement({
              id: "p2-risk-lbl", x: 40, y: 552, w: 714, h: 28,
              label: "Section Heading", text: "Key Risks & Focus Areas",
              editable: false, fontSize: 15, bold: true, color: "#111827",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createRectElement({ id: "p2-risk-line", x: 40, y: 580, w: 714, h: 2, bg: ACCENT }),
            createTextElement({
              id: "p2-risks", x: 40, y: 590, w: 714, h: 220,
              label: "Key Risks", placeholder: "• Enter top risks and control measures…",
              text: "", editable: true, required: false, fontSize: 12,
              color: "#1F2937", bg: "#FEF6F6", borderColor: "#FECACA", padding: 10,
            }),
            createTextElement({
              id: "p2-next-lbl", x: 40, y: 830, w: 714, h: 28,
              label: "Section Heading", text: "Next Reporting Period Focus",
              editable: false, fontSize: 15, bold: true, color: "#111827",
              bg: "transparent", borderColor: "transparent", padding: 2,
            }),
            createRectElement({ id: "p2-next-line", x: 40, y: 858, w: 714, h: 2, bg: ACCENT }),
            createTextElement({
              id: "p2-next", x: 40, y: 868, w: 714, h: 195,
              label: "Next Period Focus", placeholder: "• Enter upcoming focus items…",
              text: "", editable: true, required: false, fontSize: 12,
              color: "#1F2937", bg: "#FAFAFA", borderColor: "#E5E7EB", padding: 10,
            }),
          ],
        },
      ],
    },
  ];
}

/**
 * Pure geometry helper: compute source-crop rectangle (sx, sy, sw, sh) to center-crop
 * an image of (imgW, imgH) into a target box of (boxW, boxH) with zero distortion.
 */
export function computeCoverCrop(imgW, imgH, boxW, boxH) {
  const safeImgW = Math.max(1, imgW);
  const safeImgH = Math.max(1, imgH);
  const safeBoxW = Math.max(1, boxW);
  const safeBoxH = Math.max(1, boxH);

  const imgRatio = safeImgW / safeImgH;
  const boxRatio = safeBoxW / safeBoxH;

  if (imgRatio > boxRatio) {
    // Source is wider than target box — crop left/right equally
    const sw = safeImgH * boxRatio;
    return { sx: (safeImgW - sw) / 2, sy: 0, sw, sh: safeImgH };
  }
  // Source is taller than target box — crop top/bottom equally
  const sh = safeImgW / boxRatio;
  return { sx: 0, sy: (safeImgH - sh) / 2, sw: safeImgW, sh };
}

/**
 * Auto-crop an uploaded image File to fit the exact aspect ratio of (boxW x boxH)
 * at 2x retina resolution (capped at 1600px) so the template layout never shifts
 * and PDF export renders crisp, undistorted imagery.
 */
export function cropImageFileToBox(file, boxW, boxH, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const scale = Math.min(2, 1600 / Math.max(boxW, boxH, 1));
        const outW = Math.max(1, Math.round(boxW * scale));
        const outH = Math.max(1, Math.round(boxH * scale));
        const { sx, sy, sw, sh } = computeCoverCrop(img.naturalWidth, img.naturalHeight, outW, outH);

        const canvas = document.createElement("canvas");
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/** Validate required fillable elements across all pages of a canvas template. */
export function validateCanvasDraft(template, values) {
  const missing = [];
  for (const page of template?.pages ?? []) {
    for (const el of page.elements ?? []) {
      if (!el.editable || !el.required) continue;
      if (el.type === "text") {
        const val = values?.[el.id] !== undefined ? values[el.id] : (el.text ?? "");
        if (!String(val).trim()) missing.push({ id: el.id, label: el.label || "Text field" });
      } else if (el.type === "image") {
        const src = values?.[el.id] !== undefined ? values[el.id] : (el.src ?? "");
        if (!src) missing.push({ id: el.id, label: el.label || "Image box" });
      }
    }
  }
  return missing;
}
