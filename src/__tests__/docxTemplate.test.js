import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun, AlignmentType, LevelFormat, Header } from "docx";
import { importDocxTemplate, parseTitle, guessSource } from "../reports/docxTemplateImport.js";
import { startTemplateReport } from "../reports/templateModel.js";
import { buildTemplateDocx } from "../reports/templateDocx.js";

// 1×1 white JPEG
const JPEG = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k="), (c) => c.charCodeAt(0));

const bold = (t, size) => new Paragraph({ children: [new TextRun({ text: t, bold: true, size })] });
const bullet = (t) => new Paragraph({ numbering: { reference: "dots", level: 0 }, children: [new TextRun(t)] });
const cell = (t) => new TableCell({ children: [new Paragraph(t)] });

async function clientDocx() {
  const doc = new Document({
    numbering: { config: [{ reference: "dots", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT }] }] },
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ children: [new ImageRun({ type: "jpg", data: JPEG, transformation: { width: 794, height: 100 } })] })] }) },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Monthly Report – Riverside Park November 2026", bold: true, size: 32 })] }),
        bold("Key Highlights"),
        bullet("Footings poured."),
        bullet("Steel delivered."),
        bold("Site Plan"),
        new Paragraph("The plan below shows the site."),
        new Paragraph({ children: [new ImageRun({ type: "jpg", data: JPEG, transformation: { width: 400, height: 300 } })] }),
        new Paragraph({ children: [new TextRun({ text: "Figure 1: Site plan.", italics: true })] }),
        bold("Forecast Milestones for the upcoming period"),
        new Table({ rows: [new TableRow({ children: [cell("Milestone"), cell("Forecast Date")] }), new TableRow({ children: [cell("Roof on"), cell("December 2026")] })] }),
        bold("Approvals"),
        bold("Completed"),
        bullet("Building approval."),
        bold("Next Reporting Period Focus"),
        bullet("Lock up."),
      ],
    }],
  });
  return new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
}

describe("docx template import", () => {
  it("preserves consecutive tables and a following list under the same heading", async () => {
    const table = (header, value) => new Table({ rows: [header, value].map((text) => new TableRow({ children: [cell(text)] })) });
    const document = new Document({
      numbering: { config: [{ reference: "dots", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•" }] }] },
      sections: [{ children: [
        new Paragraph("Monthly Report – Riverside Park November 2026"),
        bold("Delivery summary"),
        table("Milestone", "Roof on"),
        table("Risk", "Late supply"),
        bullet("Confirm delivery."),
      ] }],
    });
    const { template } = await importDocxTemplate(await (await Packer.toBlob(document)).arrayBuffer());
    expect(template.sections.map(({ kind, heading, columns }) => [kind, heading, columns])).toEqual([
      ["table", "Delivery summary", ["Milestone"]],
      ["table", "", ["Risk"]],
      ["bullets", "", undefined],
    ]);
    const [, risk, list] = template.sections;
    expect(risk.parentHeading).toBe("Delivery summary");
    expect(template.seed.values[risk.id].rows[0].c0).toBe("Late supply");
    expect(template.seed.values[list.id].text).toBe("Confirm delivery.");
  });

  it("parses titles into a pattern and a project title", () => {
    expect(parseTitle("Monthly Project Status Report - Thomas Jack Park Project November 2026"))
      .toMatchObject({ pattern: "Monthly Project Status Report - {{projectTitle}} {{month}}", projectTitle: "Thomas Jack Park Project" });
    expect(guessSource("table", "Key Risk & Focus Areas")).toBe("risks");
    expect(guessSource("bullets", "Underway", "Approvals/Certification")).toBe("approvals_underway");
  });

  it("detects sections, sources and seed content, then exports into the client's document", async () => {
    const { template, base, seedImages } = await importDocxTemplate(await clientDocx(), { projectId: "p1" });
    expect(template.title.pattern).toBe("Monthly Report – {{projectTitle}} {{month}}");
    const kinds = template.sections.map((s) => [s.kind, s.heading, s.source, s.level]);
    expect(kinds).toEqual([
      ["bullets", "Key Highlights", "suggest", 1],
      ["image", "Site Plan", "none", 1],
      ["table", "Forecast Milestones for the upcoming period", "milestones_forecast", 1],
      ["heading", "Approvals", "none", 1],
      ["bullets", "Completed", "approvals_completed", 2],
      ["bullets", "Next Reporting Period Focus", "next_focus", 1],
    ]);
    expect(template.header?.media).toMatch(/^word\/media\//);
    const plan = template.sections[1];
    expect(template.seed.values[plan.id]).toMatchObject({ intro: "The plan below shows the site.", caption: "Site plan." });
    expect(seedImages.size).toBe(1);

    // The stored base keeps the header but none of the body.
    const baseZip = await JSZip.loadAsync(base);
    const baseDoc = await baseZip.file("word/document.xml").async("string");
    expect(baseDoc).toContain("<!--BODY-->");
    expect(baseDoc).not.toContain("Footings poured");

    // First report on the same project rolls forward from the document itself.
    template.seed.values[plan.id].image = { path: "seed.jpg", width: 400, height: 300 };
    const project = { id: "p1", name: "Riverside Park", milestones: [], keyRisks: [], approvals: [], actions: [{ id: "a", text: "Order glazing", closed: false, urgency: "critical" }] };
    const content = startTemplateReport(template, project, "2026-12-01");
    expect(content.projectTitle).toBe("Riverside Park");
    expect(content.values[plan.id].image.path).toBe("seed.jpg");

    const out = await buildTemplateDocx({ template, base, content, period: "2026-12-01", images: { [plan.id]: { bytes: JPEG, w: 400, h: 300 } }, asBuffer: true });
    const zip = await JSZip.loadAsync(out);
    const xml = await zip.file("word/document.xml").async("string");
    expect(new DOMParser().parseFromString(xml, "application/xml").querySelector("parsererror")).toBeNull();
    expect(xml).toContain("Monthly Report – Riverside Park December 2026");
    expect(xml).toContain("Figure 1: Site plan.");
    expect(xml).toContain("Order glazing");
    expect(xml).not.toContain("Footings poured"); // highlights start empty each month
    const rels = await zip.file("word/_rels/document.xml.rels").async("string");
    for (const [, id] of xml.matchAll(/r:(?:id|embed)="([^"]+)"/g)) expect(rels).toContain(`Id="${id}"`);
    expect(Object.keys(zip.files).some((n) => n.startsWith("word/media/tplimg"))).toBe(true);
  });
});
