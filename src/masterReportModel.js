// Master Page + Flowing Sections Report Template model.
// - Fixed Master Page chrome (Header + Footer) repeats automatically on every page,
//   including continuation pages created when text or tables overflow.
// - Supports cropping exact Header & Footer strips directly from an uploaded client PDF.
// - Ordered flowing sections (Text, Bullets, Fixed-Ratio Image, Photo Grid, Table, Page Break)
//   keep headings & formatting locked while allowing body text & tables to flow cleanly across pages.

import { FONT_FAMILIES, ACCENT, makeId, computeCoverCrop, cropImageFileToBox } from "./canvasTemplateModel.js";
import { currentMonthLabel, extractDashboardSnapshot, draftFinancialStatus } from "./monthlyReportExport.js";
import { groupPdfTextItems } from "./documentTemplateImport.js";

export { FONT_FAMILIES, ACCENT, makeId, computeCoverCrop, cropImageFileToBox };

export const SECTION_TYPES = [
  { key: "cover_title", label: "Cover Title", desc: "Centered bold report title for Page 1 (supports {{project}} & {{month}})" },
  { key: "text", label: "Heading + Paragraph", desc: "Fixed heading with flowing text that wraps cleanly across pages" },
  { key: "bullets", label: "Heading + Bullet List", desc: "Fixed heading with flowing bullet points (one per line)" },
  { key: "image", label: "Single Image Frame", desc: "Fixed-aspect-ratio image (Cover photo or Site Map) — auto-crops to fit" },
  { key: "photo_grid", label: "Site Photos", desc: "Fixed-ratio progress photos (full-width or 2-up) with auto-numbered Figure captions" },
  { key: "table", label: "Flowing Table", desc: "Multi-column table that repeats headers if it flows onto the next page" },
  { key: "page_break", label: "Page Break", desc: "Start the next section at the top of a new page" },
];

export const IMAGE_ASPECTS = [
  { key: "wide", label: "Wide Banner (16:7)", w: 688, h: 280 },
  { key: "landscape", label: "Landscape (16:9)", w: 688, h: 386 },
  { key: "standard", label: "Standard (4:3)", w: 688, h: 516 },
  { key: "card", label: "Grid Photo (4:3)", w: 334, h: 240 },
];

export function createMasterSection(type, overrides = {}) {
  const base = { id: makeId("sec"), type };
  if (type === "cover_title") {
    return {
      ...base,
      heading: "Cover Title",
      showHeading: false,
      editable: true,
      required: true,
      defaultValue: "Monthly Project Status Report - {{project}} {{month}}",
      placeholder: "Monthly Project Status Report - Project Name Month Year",
      ...overrides,
    };
  }
  if (type === "text") {
    return {
      ...base,
      heading: "Section Heading",
      showHeading: true,
      editable: true,
      required: false,
      placeholder: "Enter text…",
      defaultValue: "",
      ...overrides,
    };
  }
  if (type === "bullets") {
    return {
      ...base,
      heading: "Key Highlights",
      showHeading: true,
      editable: true,
      required: false,
      placeholder: "One bullet per line…",
      defaultValue: "",
      autoSource: "", // "" | "actions" | "approvals_completed" | "approvals_underway"
      ...overrides,
    };
  }
  if (type === "image") {
    return {
      ...base,
      heading: "Cover Image",
      showHeading: false,
      editable: true,
      required: false,
      aspect: "wide", // "wide" | "landscape" | "standard"
      caption: "",
      staticSrc: "",
      ...overrides,
    };
  }
  if (type === "photo_grid") {
    return {
      ...base,
      heading: "Site Images",
      showHeading: true,
      editable: true,
      required: false,
      layout: "grid", // "grid" (2-up) | "single" (full-width stacked like WDRC report)
      intro: "The images below show recent progress across the site.",
      ...overrides,
    };
  }
  if (type === "table") {
    return {
      ...base,
      heading: "Summary Table",
      showHeading: true,
      editable: true,
      required: false,
      autoSource: "", // "" | "risks" | "milestones_achieved" | "milestones_forecast"
      intro: "",
      note: "",
      headerBg: "#111827",
      headers: ["Item", "Status", "Owner", "Date"],
      defaultRows: [["", "", "", ""], ["", "", "", ""]],
      ...overrides,
    };
  }
  return { ...base, ...overrides }; // page_break
}

export function createDefaultMasterSettings() {
  return {
    headerMode: "built", // "built" | "image"
    headerImage: "",
    headerTitle: "Monthly Project Status Report - {{project}}",
    headerSubtitle: "{{month}}",
    headerBg: "#111827",
    headerColor: "#FFFFFF",
    accentColor: ACCENT,
    showLogos: true,
    footerMode: "built", // "built" | "image"
    footerImage: "",
    footerLeft: "{{project}} · Confidential",
    footerRight: "Page {{page}} of {{pages}}",
  };
}

export function createDefaultTypography() {
  return {
    fontFamily: FONT_FAMILIES[0].value,
    headingSize: 15,
    headingColor: "#111827",
    headingUnderline: true,
    bodySize: 11.5,
    bodyColor: "#1F2937",
    lineHeight: 1.5,
  };
}

export function createBlankMasterTemplate() {
  return {
    id: makeId("mtpl"),
    kind: "master",
    name: "",
    description: "",
    master: createDefaultMasterSettings(),
    typography: createDefaultTypography(),
    sections: [
      createMasterSection("text", { heading: "Executive Summary", required: true, placeholder: "Enter executive summary…" }),
      createMasterSection("bullets", { heading: "Key Highlights", required: false }),
    ],
  };
}

export function createWdrcMonthlyTemplate() {
  const WDRC_OLIVE = "#4E5B26";
  return {
    id: "mtpl-wdrc-monthly",
    kind: "master",
    name: "WDRC Monthly Project Status Report",
    description: "Official Western Downs Regional Council letterhead & geometric footer on every page, matching the 8-page monthly status report format.",
    master: {
      ...createDefaultMasterSettings(),
      headerMode: "wdrc",
      footerMode: "wdrc",
      accentColor: WDRC_OLIVE,
    },
    typography: {
      fontFamily: "'Arial Narrow', 'Segoe UI', Arial, sans-serif",
      headingSize: 14,
      headingColor: "#000000",
      headingUnderline: false,
      bodySize: 11.5,
      bodyColor: "#111827",
      lineHeight: 1.45,
    },
    sections: [
      createMasterSection("cover_title", {
        id: "wdrc-cover-title",
        heading: "Report Title",
        defaultValue: "Monthly Project Status Report - {{project}} {{month}}",
        required: true,
      }),
      createMasterSection("image", {
        id: "wdrc-hero",
        heading: "Cover / Aerial Image",
        showHeading: false,
        editable: true,
        aspect: "landscape",
      }),
      createMasterSection("page_break", { id: "wdrc-pb-1" }),

      createMasterSection("bullets", {
        id: "wdrc-highlights",
        heading: "Project Snapshot & Key Highlights",
        required: true,
        placeholder: "One key highlight per line…",
      }),
      createMasterSection("photo_grid", {
        id: "wdrc-photos",
        heading: "Site Images",
        layout: "single",
        intro: "The images below show progress across the {{project}} site, including excavation, footing reinforcement, structural works and site controls.",
      }),
      createMasterSection("page_break", { id: "wdrc-pb-2" }),

      createMasterSection("bullets", {
        id: "wdrc-sitemap-zones",
        heading: "Site Map",
        placeholder: "Zone A – Library and art gallery\nZone B – Pavilion\nZone C – Cinema and visitor information centre",
        defaultValue: "",
      }),
      createMasterSection("image", {
        id: "wdrc-sitemap-img",
        heading: "Site Map Plan",
        showHeading: false,
        editable: true,
        aspect: "landscape",
        caption: "{{project}} project site plan.",
      }),
      createMasterSection("page_break", { id: "wdrc-pb-3" }),

      createMasterSection("bullets", {
        id: "wdrc-construction",
        heading: "Project Progress — Construction & Delivery",
        placeholder: "Construction, shop drawing, and delivery updates (one per line)…",
      }),
      createMasterSection("bullets", {
        id: "wdrc-stakeholder",
        heading: "Stakeholder Engagement",
        placeholder: "Authority start-up meetings, workshops, stakeholder meetings (one per line)…",
      }),
      createMasterSection("page_break", { id: "wdrc-pb-4" }),

      createMasterSection("table", {
        id: "wdrc-achieved",
        heading: "Milestones/Activities achieved this period",
        autoSource: "milestones_achieved",
        headerBg: WDRC_OLIVE,
        headers: ["Milestone", "Start Date", "Completion Date/Status"],
        defaultRows: [["", "", ""]],
      }),
      createMasterSection("table", {
        id: "wdrc-forecast",
        heading: "Forecast Milestones/Activities for the upcoming reporting period",
        autoSource: "milestones_forecast",
        headerBg: WDRC_OLIVE,
        headers: ["Milestone", "Forecast Date"],
        defaultRows: [["", ""]],
      }),
      createMasterSection("text", {
        id: "wdrc-financial",
        heading: "Financial Status",
        defaultValue: "{{financial}}",
        placeholder: "Executive financial summary…",
      }),
      createMasterSection("page_break", { id: "wdrc-pb-5" }),

      createMasterSection("table", {
        id: "wdrc-risks",
        heading: "Key Risk & Focus Areas",
        autoSource: "risks",
        headerBg: WDRC_OLIVE,
        intro: `The project team continues to hold risk workshops monthly in line with the reporting calendar that has been approved for the project throughout ${new Date().getFullYear()}.\n\nThe top 5 risks from the risk workshop are as follows:`,
        note: "The ratings of risks 1, 2 and 3 will decrease when confidence is built as the project progresses.",
        headers: ["No", "Risk Description", "Rating", "Control Measures", "Residual Risk", "Risk Acceptable?"],
        defaultRows: [["1", "", "High", "", "Medium", "Yes"]],
      }),
      createMasterSection("page_break", { id: "wdrc-pb-6" }),

      createMasterSection("bullets", {
        id: "wdrc-approvals-done",
        heading: "Approvals/Certification — Completed",
        autoSource: "approvals_completed",
      }),
      createMasterSection("bullets", {
        id: "wdrc-approvals-wip",
        heading: "Approvals/Certification — Underway",
        autoSource: "approvals_underway",
      }),
      createMasterSection("bullets", {
        id: "wdrc-next",
        heading: "Next Reporting Period Focus",
        autoSource: "actions",
      }),
    ],
  };
}

export function createDefaultMasterTemplates() {
  return [
    createWdrcMonthlyTemplate(),
    {
      id: "mtpl-monthly-status",
      kind: "master",
      name: "Monthly Project Status Report",
      description: "Fixed header & footer on every page with flowing highlights, auto-cropped site photos, progress, milestones, financial status, and top 5 risks.",
      master: createDefaultMasterSettings(),
      typography: createDefaultTypography(),
      sections: [
        createMasterSection("image", {
          id: "ms-hero", heading: "Cover Image", showHeading: false, editable: true, aspect: "wide",
        }),
        createMasterSection("bullets", {
          id: "ms-highlights", heading: "Project Snapshot & Key Highlights", required: true,
          placeholder: "One key highlight per line…",
        }),
        createMasterSection("photo_grid", {
          id: "ms-photos", heading: "Site Images",
          intro: "The images below show recent progress across the site.",
        }),
        createMasterSection("bullets", {
          id: "ms-construction", heading: "Project Progress — Construction & Delivery",
          placeholder: "Construction & delivery updates (one per line)…",
        }),
        createMasterSection("bullets", {
          id: "ms-stakeholder", heading: "Project Progress — Stakeholder Engagement",
          placeholder: "Workshops, neighbour communications, authority meetings (one per line)…",
        }),
        createMasterSection("table", {
          id: "ms-achieved", heading: "Milestones / Activities Achieved This Period",
          autoSource: "milestones_achieved",
          headers: ["Milestone", "Start Date", "Completion Date / Status"],
          defaultRows: [["", "", ""]],
        }),
        createMasterSection("table", {
          id: "ms-forecast", heading: "Forecast Milestones / Activities",
          autoSource: "milestones_forecast",
          headers: ["Milestone", "Forecast Date"],
          defaultRows: [["", ""]],
        }),
        createMasterSection("text", {
          id: "ms-financial", heading: "Financial Status",
          defaultValue: "{{financial}}",
          placeholder: "Executive financial summary…",
        }),
        createMasterSection("table", {
          id: "ms-risks", heading: "Key Risk & Focus Areas",
          autoSource: "risks",
          headers: ["No", "Risk Description", "Rating", "Control Measures", "Residual Risk", "Acceptable?"],
          defaultRows: [["1", "", "High", "", "Medium", "Yes"]],
        }),
        createMasterSection("bullets", {
          id: "ms-approvals-done", heading: "Approvals / Certification — Completed",
          autoSource: "approvals_completed",
        }),
        createMasterSection("bullets", {
          id: "ms-approvals-wip", heading: "Approvals / Certification — Underway",
          autoSource: "approvals_underway",
        }),
        createMasterSection("bullets", {
          id: "ms-next", heading: "Next Reporting Period Focus",
          autoSource: "actions",
        }),
      ],
    },
  ];
}

export function resolveMasterTokens(text, { projectName, month } = {}) {
  return String(text ?? "")
    .replace(/\{\{project\}\}/gi, projectName || "Project")
    .replace(/\{\{month\}\}/gi, month || currentMonthLabel());
}

/** Build initial draft values for a master template, auto-populating any dashboard-linked sections. */
export function buildMasterDraft(template, project) {
  const snap = extractDashboardSnapshot(project);
  const month = currentMonthLabel();
  const values = { __month: month };

  for (const sec of template?.sections ?? []) {
    if (sec.type === "page_break") continue;
    if (sec.type === "image") {
      values[sec.id] = {
        src: sec.staticSrc || "",
        caption: resolveMasterTokens(sec.caption || "", { projectName: project?.name, month }),
      };
    } else if (sec.type === "photo_grid") {
      values[sec.id] = {
        intro: resolveMasterTokens(sec.intro || "", { projectName: project?.name, month }),
        photos: [],
      };
    } else if (sec.type === "table") {
      if (sec.autoSource === "risks" && snap.topRisks.length > 0) {
        values[sec.id] = snap.topRisks.map((r, i) => [
          String(i + 1), r.description, r.rating || "High", r.controls, r.residualRisk || "Medium", r.acceptable || "Yes",
        ]);
      } else if (sec.autoSource === "milestones_achieved" && snap.achievedMilestones.length > 0) {
        values[sec.id] = snap.achievedMilestones.map((m) => [m.milestone, m.startDate, m.completionStatus]);
      } else if (sec.autoSource === "milestones_forecast" && snap.forecastMilestones.length > 0) {
        values[sec.id] = snap.forecastMilestones.map((m) => [m.milestone, m.forecastDate]);
      } else {
        values[sec.id] = (sec.defaultRows ?? []).map((r) => [...r]);
      }
    } else if (sec.type === "bullets") {
      if (sec.autoSource === "actions") values[sec.id] = snap.nextPeriodFocus.join("\n");
      else if (sec.autoSource === "approvals_completed") values[sec.id] = snap.approvalsCompleted.join("\n");
      else if (sec.autoSource === "approvals_underway") values[sec.id] = snap.approvalsUnderway.join("\n");
      else values[sec.id] = sec.defaultValue || "";
    } else {
      let def = sec.defaultValue || "";
      if (def.includes("{{financial}}")) def = def.replace(/\{\{financial\}\}/gi, draftFinancialStatus(project));
      if (def.includes("{{month}}")) def = def.replace(/\{\{month\}\}/gi, month);
      if (def.includes("{{project}}")) def = def.replace(/\{\{project\}\}/gi, project?.name || "");
      values[sec.id] = def;
    }
  }
  return values;
}

/** Validate required sections before PDF export. Returns array of missing { id, label }. */
export function validateMasterDraft(template, values) {
  const missing = [];
  for (const sec of template?.sections ?? []) {
    if (!sec.editable || !sec.required || sec.type === "page_break") continue;
    const val = values?.[sec.id];
    if (sec.type === "image") {
      if (!val?.src) missing.push({ id: sec.id, label: sec.heading || "Image" });
    } else if (sec.type === "photo_grid") {
      if (!Array.isArray(val?.photos) || val.photos.length === 0) {
        missing.push({ id: sec.id, label: sec.heading || "Photos" });
      }
    } else if (sec.type === "table") {
      const hasContent = Array.isArray(val) && val.some((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
      if (!hasContent) missing.push({ id: sec.id, label: sec.heading || "Table" });
    } else {
      if (!String(val ?? "").trim()) missing.push({ id: sec.id, label: sec.heading || "Text" });
    }
  }
  return missing;
}

/**
 * Pure helper: slice top header strip and bottom footer strip from a rendered PDF page canvas.
 * `headerPct` and `footerPct` are percentages (0..35) of the page height.
 */
export function sliceHeaderFooterFromCanvas(sourceCanvas, headerPct, footerPct) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;

  const sliceBand = (sy, sh) => {
    const safeH = Math.max(1, Math.round(sh));
    if (safeH < 4) return "";
    const out = document.createElement("canvas");
    out.width = w;
    out.height = safeH;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, safeH);
    ctx.drawImage(sourceCanvas, 0, Math.round(sy), w, safeH, 0, 0, w, safeH);
    return out.toDataURL("image/jpeg", 0.9);
  };

  const headerH = Math.round((h * Math.max(0, Math.min(35, headerPct))) / 100);
  const footerH = Math.round((h * Math.max(0, Math.min(35, footerPct))) / 100);

  return {
    headerImage: headerH > 4 ? sliceBand(0, headerH) : "",
    footerImage: footerH > 4 ? sliceBand(h - footerH, footerH) : "",
  };
}

/**
 * Convert grouped PDF text blocks (across pages, excluding header/footer bands)
 * into clean flowing master template sections (headings + text/bullet sections).
 */
export function buildSectionsFromPdfBlocks(blocks, { headerMaxY = 95, footerMinY = 1040 } = {}) {
  const bodyBlocks = (blocks ?? []).filter((b) => b.y >= headerMaxY && b.y + b.h <= footerMinY);
  if (bodyBlocks.length === 0) return [];

  // Determine median body font size so larger/short lines are recognized as section headings
  const sizes = bodyBlocks.map((b) => b.fontSize || 11).sort((a, b) => a - b);
  const medianSize = sizes[Math.floor(sizes.length / 2)] || 11;

  const sections = [];
  let pendingHeading = null;

  for (const b of bodyBlocks) {
    const clean = String(b.text || "").trim();
    if (!clean) continue;
    const isShortSingleLine = !clean.includes("\n") && clean.length <= 75;
    const isHeading = isShortSingleLine && (b.fontSize >= medianSize + 1.5 || /^(project|site|financial|key risk|approvals|next reporting|milestones|summary|overview)/i.test(clean));

    if (isHeading) {
      if (pendingHeading) {
        sections.push(createMasterSection("text", { heading: pendingHeading, defaultValue: "" }));
      }
      pendingHeading = clean;
    } else {
      const hasBullets = clean.includes("\n") && clean.split("\n").length >= 2;
      const secType = hasBullets ? "bullets" : "text";
      sections.push(
        createMasterSection(secType, {
          heading: pendingHeading || "Section",
          showHeading: Boolean(pendingHeading),
          defaultValue: clean,
        })
      );
      pendingHeading = null;
    }
  }
  if (pendingHeading) {
    sections.push(createMasterSection("text", { heading: pendingHeading, defaultValue: "" }));
  }

  return sections.slice(0, 18);
}

/** Load an uploaded PDF via pdfjs-dist, render Page 1 for the Header/Footer cropper, and extract text blocks. */
export async function inspectPdfForMasterTemplate(file) {
  const [pdfjsLib, workerMod] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;

  // Render Page 1 at crisp 1.5x A4 width for cropping
  const page1 = await pdf.getPage(1);
  const baseVp = page1.getViewport({ scale: 1 });
  const targetW = Math.round(794 * 1.5);
  const vp = page1.getViewport({ scale: targetW / baseVp.width });

  const page1Canvas = document.createElement("canvas");
  page1Canvas.width = Math.round(vp.width);
  page1Canvas.height = Math.round(vp.height);
  const ctx = page1Canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, page1Canvas.width, page1Canvas.height);
  await page1.render({ canvasContext: ctx, viewport: vp }).promise;

  // Extract text blocks from first up to 6 pages for section auto-detection
  const allBlocks = [];
  const scanPages = Math.min(pdf.numPages, 6);
  for (let p = 1; p <= scanPages; p++) {
    try {
      const pg = p === 1 ? page1 : await pdf.getPage(p);
      const bvp = pg.getViewport({ scale: 1 });
      const a4Scale = Math.min(794 / bvp.width, 1123 / bvp.height);
      const offsetX = (794 - bvp.width * a4Scale) / 2;
      const a4Vp = pg.getViewport({ scale: a4Scale });
      const tc = await pg.getTextContent();
      const rawItems = (tc.items ?? []).map((item) => {
        const tx = pdfjsLib.Util.transform(a4Vp.transform, item.transform);
        const fontSize = Math.hypot(tx[2], tx[3]) || (item.height * a4Scale) || 11;
        return {
          x: tx[4] + offsetX,
          y: tx[5] - fontSize,
          w: (item.width || 0) * a4Scale,
          h: Math.max(fontSize * 1.15, (item.height || 0) * a4Scale),
          fontSize,
          text: item.str || "",
        };
      });
      allBlocks.push(...groupPdfTextItems(rawItems));
    } catch { /* skip unreadable page */ }
  }

  return {
    fileName: file.name,
    numPages: pdf.numPages,
    page1Canvas,
    page1PreviewUrl: page1Canvas.toDataURL("image/jpeg", 0.82),
    allBlocks,
  };
}
