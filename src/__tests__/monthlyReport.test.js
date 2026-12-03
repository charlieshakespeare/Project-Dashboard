import { describe, it, expect } from "vitest";
import {
  buildInitialMonthlyReport,
  rollReportToNewMonth,
  buildMonthlyReportDocxBuffer,
} from "../monthlyReportExport.js";
import {
  createDefaultTemplates,
  createBlankTemplate,
  buildInitialDraft,
  validateDraft,
  resolveTokens,
} from "../reportTemplates.js";
import {
  computeCoverCrop,
  createDefaultCanvasTemplates,
  createTableElement,
  createCalloutElement,
  validateCanvasDraft,
} from "../canvasTemplateModel.js";
import { importDocxAsCanvasTemplate, groupPdfTextItems } from "../documentTemplateImport.js";
import {
  createDefaultMasterTemplates,
  buildMasterDraft,
  validateMasterDraft,
  buildSectionsFromPdfBlocks,
} from "../masterReportModel.js";

const SAMPLE_PROJECT = {
  id: "p1",
  name: "Dalby Cultural Centre",
  budgetHealth: "green",
  nextMilestone: "Complete ground level slab",
  nextDate: "November 2026",
  milestones: [
    { id: "m1", name: "Basement slab completed", date: "October 2026", code: "C" },
    { id: "m2", name: "Submit roofing shop drawings", date: "November 2026", code: "IP" },
  ],
  keyRisks: [
    { id: "r1", item: "Head Contractor performance impacts programme", treatment: "Weekly baseline monitoring" },
    { id: "r2", item: "Design coordination omissions", treatment: "Structured design workshops" },
  ],
  approvals: [
    { id: "a1", name: "Zone A post-tensioning shop drawings", status: "approved" },
    { id: "a2", name: "Zone A precast concrete shop drawings", status: "in_progress" },
  ],
  actions: [
    { id: "ac1", text: "Progress structural design responses through Aconex", closed: false },
    { id: "ac2", text: "Closed action should not appear", closed: true },
  ],
};

describe("monthlyReportExport", () => {
  it("auto-populates report sections from live project dashboard data", () => {
    const report = buildInitialMonthlyReport(SAMPLE_PROJECT);
    expect(report.achievedMilestones).toHaveLength(1);
    expect(report.achievedMilestones[0].milestone).toBe("Basement slab completed");
    expect(report.forecastMilestones).toHaveLength(1);
    expect(report.forecastMilestones[0].milestone).toBe("Submit roofing shop drawings");
    expect(report.topRisks).toHaveLength(2);
    expect(report.topRisks[0].description).toBe("Head Contractor performance impacts programme");
    expect(report.approvalsCompleted).toEqual(["Zone A post-tensioning shop drawings"]);
    expect(report.approvalsUnderway).toEqual(["Zone A precast concrete shop drawings"]);
    expect(report.nextPeriodFocus).toEqual(["Progress structural design responses through Aconex"]);
    expect(report.financialStatus).toContain("financially on track");
  });

  it("rolls to a new month while preserving standing hero & site map assets", () => {
    const existing = {
      ...buildInitialMonthlyReport(SAMPLE_PROJECT),
      heroImage: { dataUrl: "data:image/jpeg;base64,AAAA", width: 800, height: 400 },
      includeSiteMap: true,
      siteMapImage: { dataUrl: "data:image/jpeg;base64,BBBB", width: 800, height: 600 },
      highlights: ["Old month highlight"],
      siteImages: [{ id: "s1", dataUrl: "data:image/jpeg;base64,CCCC", caption: "Old photo" }],
    };

    const next = rollReportToNewMonth(SAMPLE_PROJECT, existing);
    expect(next.heroImage).toEqual(existing.heroImage);
    expect(next.siteMapImage).toEqual(existing.siteMapImage);
    expect(next.includeSiteMap).toBe(true);
    expect(next.highlights).toEqual([]);
    expect(next.siteImages).toEqual([]);
    expect(next.topRisks).toHaveLength(2);
  });

  it("generates a valid .docx Blob containing ZIP magic bytes", async () => {
    const report = {
      ...buildInitialMonthlyReport(SAMPLE_PROJECT),
      reportMonth: "November 2026",
      highlights: ["Basement blockwork walls completed", "Ground level slab pours commenced"],
      progressConstruction: ["Zone A basement waterproofing completed"],
      progressStakeholder: ["Ergon Energy start-up meeting held"],
    };

    const blob = await buildMonthlyReportDocxBuffer(SAMPLE_PROJECT.name, report);
    expect(blob.size).toBeGreaterThan(2000);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // .docx files are ZIP archives starting with "PK" (0x50 0x4B)
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});

describe("reportTemplates", () => {
  it("provides the Monthly Project Status Report starter template and auto-fills draft values", () => {
    const templates = createDefaultTemplates();
    expect(templates).toHaveLength(1);
    const tpl = templates[0];
    expect(tpl.name).toBe("Monthly Project Status Report");

    const draft = buildInitialDraft(tpl, SAMPLE_PROJECT);
    expect(draft["f-month"]).toMatch(/\d{4}$/);
    expect(draft["f-financial"]).toContain("financially on track");
    expect(draft["f-risks"]).toHaveLength(2);
    expect(draft["f-milestones"].achieved).toHaveLength(1);
    expect(draft["f-approvals"].completed).toContain("Zone A post-tensioning");
    expect(draft["f-next"]).toContain("Progress structural design responses");
  });

  it("validates required fields before PDF export", () => {
    const tpl = createBlankTemplate();
    const draft = buildInitialDraft(tpl, SAMPLE_PROJECT);
    // Executive Summary is required and initially empty
    const missing = validateDraft(tpl, draft);
    expect(missing.map((m) => m.label)).toEqual(["Executive Summary"]);

    draft[tpl.fields[1].id] = "Project progressing well.";
    expect(validateDraft(tpl, draft)).toEqual([]);
  });

  it("resolves header title tokens", () => {
    expect(
      resolveTokens("{{template}} - {{project}} ({{month}})", {
        templateName: "PCG Update",
        projectName: "Dalby Cultural Centre",
        month: "December 2026",
      })
    ).toBe("PCG Update - Dalby Cultural Centre (December 2026)");
  });
});

describe("canvasTemplateModel", () => {
  it("computes center-crop rectangle for wider and taller source images", () => {
    // 2000x1000 image into 200x200 square box -> crops left/right 500px each
    expect(computeCoverCrop(2000, 1000, 200, 200)).toEqual({
      sx: 500, sy: 0, sw: 1000, sh: 1000,
    });
    // 1000x2000 image into 400x200 wide box -> crops top/bottom 750px each
    expect(computeCoverCrop(1000, 2000, 400, 200)).toEqual({
      sx: 0, sy: 750, sw: 1000, sh: 500,
    });
  });

  it("validates required fillable elements across pages", () => {
    const [tpl] = createDefaultCanvasTemplates();
    expect(tpl.pages).toHaveLength(2);
    // Reporting Month and Key Highlights are required and initially empty
    const missing = validateCanvasDraft(tpl, {});
    expect(missing.map((m) => m.label)).toEqual(["Reporting Month", "Key Highlights"]);

    const ok = validateCanvasDraft(tpl, {
      "p1-month": "December 2026",
      "p1-highlights": "Basement slab completed",
    });
    expect(ok).toEqual([]);
  });

  it("creates styled table and callout building blocks", () => {
    const tbl = createTableElement();
    expect(tbl.type).toBe("table");
    expect(tbl.headers).toHaveLength(4);
    expect(tbl.rows).toHaveLength(3);

    const callout = createCalloutElement();
    expect(callout.type).toBe("text");
    expect(callout.shadow).toBe(true);
    expect(callout.borderWidth).toBe(2);
  });

  it("imports a .docx report into an editable visual canvas template with text and tables", async () => {
    const report = {
      ...buildInitialMonthlyReport(SAMPLE_PROJECT),
      reportMonth: "November 2026",
      highlights: ["Basement slab completed", "Timber supports manufactured"],
      progressConstruction: ["Zone A waterproofing completed"],
    };
    const blob = await buildMonthlyReportDocxBuffer(SAMPLE_PROJECT.name, report);
    const buf = await blob.arrayBuffer();

    const tpl = await importDocxAsCanvasTemplate(buf, "Dalby-Monthly-Report.docx");
    expect(tpl.kind).toBe("canvas");
    expect(tpl.name).toBe("Dalby Monthly Report");
    expect(tpl.pages.length).toBeGreaterThanOrEqual(1);

    const allElements = tpl.pages.flatMap((pg) => pg.elements);
    expect(allElements.some((el) => el.type === "text" && el.text.includes("Basement slab completed"))).toBe(true);
    expect(allElements.some((el) => el.type === "table" && el.headers.includes("Risk Description"))).toBe(true);
  });

  it("groups PDF text items into clickable paragraph bounding boxes", () => {
    const blocks = groupPdfTextItems([
      { x: 40, y: 100, w: 120, h: 14, fontSize: 12, text: "Project Snapshot" },
      { x: 165, y: 100, w: 110, h: 14, fontSize: 12, text: "& Highlights" },
      { x: 40, y: 120, w: 260, h: 14, fontSize: 12, text: "Blockwork walls completed." },
      { x: 40, y: 240, w: 200, h: 18, fontSize: 16, text: "Site Images" },
    ]);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe("Project Snapshot & Highlights\nBlockwork walls completed.");
    expect(blocks[1].text).toBe("Site Images");
    expect(blocks[1].fontSize).toBe(16);
  });
});

describe("masterReportModel (Master Page + Flowing Sections)", () => {
  it("auto-populates dashboard sections and validates required sections on WDRC template", () => {
    const templates = createDefaultMasterTemplates();
    const wdrc = templates[0];
    expect(wdrc.name).toBe("WDRC Monthly Project Status Report");
    expect(wdrc.master.headerMode).toBe("wdrc");
    expect(wdrc.master.footerMode).toBe("wdrc");

    const draft = buildMasterDraft(wdrc, SAMPLE_PROJECT);

    expect(draft["wdrc-cover-title"]).toContain("Dalby Cultural Centre");
    expect(draft["wdrc-risks"]).toHaveLength(2);
    expect(draft["wdrc-achieved"]).toHaveLength(1);
    expect(draft["wdrc-forecast"]).toHaveLength(1);
    expect(draft["wdrc-approvals-done"]).toContain("Zone A post-tensioning");
    expect(draft["wdrc-next"]).toContain("Progress structural design responses");
    expect(draft["wdrc-financial"]).toContain("financially on track");

    // Highlights is required and initially empty
    const missing = validateMasterDraft(wdrc, draft);
    expect(missing.map((m) => m.label)).toEqual(["Project Snapshot & Key Highlights"]);

    draft["wdrc-highlights"] = "Basement slab completed";
    expect(validateMasterDraft(wdrc, draft)).toEqual([]);
  });

  it("extracts flowing sections from PDF blocks while excluding header/footer bands", () => {
    const blocks = [
      { x: 40, y: 20, w: 300, h: 20, fontSize: 10, text: "Client Header Logo Text" },
      { x: 40, y: 140, w: 300, h: 20, fontSize: 15, text: "Project Snapshot & Key Highlights" },
      { x: 40, y: 170, w: 600, h: 40, fontSize: 11, text: "Slab poured\nTimber manufactured" },
      { x: 40, y: 240, w: 200, h: 20, fontSize: 15, text: "Financial Status" },
      { x: 40, y: 270, w: 600, h: 30, fontSize: 11, text: "The project remains financially on track." },
      { x: 40, y: 1080, w: 300, h: 16, fontSize: 9, text: "Page 1 of 4" },
    ];
    const sections = buildSectionsFromPdfBlocks(blocks, { headerMaxY: 100, footerMinY: 1040 });
    expect(sections).toHaveLength(2);
    expect(sections[0]).toMatchObject({ type: "bullets", heading: "Project Snapshot & Key Highlights" });
    expect(sections[1]).toMatchObject({ type: "text", heading: "Financial Status" });
  });
});
