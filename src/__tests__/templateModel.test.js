import { describe, it, expect } from "vitest";
import {
  columnFields, createTemplateContent, rollTemplateContent, startTemplateReport,
  renderTitle, templateChecklist, templateFigureNumbers, templateImagePaths, rowCells,
} from "../reports/templateModel.js";

const project = {
  id: "p1",
  name: "Thomas Jack Park",
  budgetHealth: "green",
  milestones: [
    { id: "m1", name: "Design to 90%", date: "2026-10-14", code: "C" },
    { id: "m2", name: "Tender award", date: "2026-11-20", code: "P" },
  ],
  keyRisks: [{ id: "r1", item: "Latent ground conditions", treatment: "Geotech investigation" }],
  approvals: [
    { id: "a1", name: "DA approval", status: "approved" },
    { id: "a2", name: "Building approval", status: "in_progress" },
  ],
  actions: [{ id: "x1", text: "Issue tender", closed: false, dueDate: "2026-11-10", urgency: "high" }],
};

const template = {
  id: "t1",
  name: "Client PSR",
  title: { pattern: "{{projectTitle}} – Status Report – {{month}}" },
  sections: [
    { id: "cover", kind: "cover", carry: true },
    { id: "hl", kind: "bullets", heading: "Highlights", source: "suggest", carry: false },
    { id: "photos", kind: "photos", heading: "Site Images", perRow: 2, carry: false },
    { id: "map", kind: "image", heading: "Site Plan", carry: true },
    { id: "prog", kind: "text", heading: "Progress", source: "none", carry: true },
    { id: "ach", kind: "table", heading: "Milestones Achieved", source: "milestones_achieved", columns: ["Milestone", "Start Date", "Status"] },
    { id: "fc", kind: "table", heading: "Forecast", source: "milestones_forecast", columns: ["Milestone", "Forecast Date"] },
    { id: "fin", kind: "text", heading: "Financial", source: "financial" },
    { id: "risk", kind: "table", heading: "Risks", source: "risks", columns: ["No.", "Risk", "Rating", "Controls", "Residual Rating", "Acceptable?"] },
    { id: "appr", kind: "bullets", heading: "Approvals Completed", source: "approvals_completed", carry: false },
    { id: "next", kind: "bullets", heading: "Next Month", source: "next_focus", carry: false },
  ],
};

describe("columnFields", () => {
  it("maps headers to dashboard fields without reusing a field", () => {
    expect(columnFields(["No.", "Risk", "Rating", "Controls", "Residual Rating", "Acceptable?"], "risks"))
      .toEqual(["no", "description", "rating", "controls", "residual", "acceptable"]);
    expect(columnFields(["Milestone", "Start Date", "Status"], "milestones_achieved")).toEqual(["milestone", "start", "status"]);
    expect(columnFields(["Activity", "Forecast Date", "Notes"], "milestones_forecast")).toEqual(["milestone", "date", null]);
  });
});

describe("template content", () => {
  it("prefills dashboard-backed sections for a first report", () => {
    const c = createTemplateContent(template, project, "2026-11-01");
    expect(c.projectTitle).toBeTruthy();
    expect(rowCells(c.values.ach.rows[0], template.sections[5].columns)[0]).toBe("Design to 90%");
    expect(rowCells(c.values.fc.rows[0], ["a", "b"])[0]).toBe("Tender award");
    expect(rowCells(c.values.risk.rows[0], template.sections[8].columns).slice(0, 2)).toEqual(["1", "Latent ground conditions."]);
    expect(c.values.appr.text).toContain("DA approval");
    expect(c.values.next.text).toContain("Issue tender");
    expect(renderTitle(template, { projectTitle: "TJP" }, "2026-11-01")).toBe("TJP – Status Report – November 2026");
  });

  it("rolls forward: carries, clears, refreshes, and confirms last forecast", () => {
    const nov = createTemplateContent(template, project, "2026-11-01");
    nov.values.cover.image = { path: "c.jpg" };
    nov.values.map.image = { path: "m.jpg" };
    nov.values.prog.text = "Works progressing in 2026.";
    nov.values.hl.text = "Something happened";
    nov.values.photos.items = [{ id: "ph", image: { path: "p.jpg" }, caption: "x" }];
    const dec = rollTemplateContent(nov, template, { ...project, milestones: [] }, "2027-01-01", "2026-12-01");
    expect(dec.values.cover.image.path).toBe("c.jpg");
    expect(dec.values.map.image.path).toBe("m.jpg");
    expect(dec.values.prog.text).toBe("Works progressing in 2027.");
    expect(dec.values.hl.text).toBe("");
    expect(dec.values.photos.items).toEqual([]);
    expect(dec.values.risk.rows.length).toBe(1);
    // Last month's forecast becomes an achieved row to confirm.
    expect(dec.values.ach.rows.some((r) => r.c0 === "Tender award" && /confirm/.test(r.source))).toBe(true);
    // Already-reported approvals don't repeat.
    expect(dec.values.appr.text).toBe("");
    expect(dec.carriedFrom.period).toBe("2026-12-01");
  });

  it("starts from the imported sample only on the project it came from", () => {
    const seed = createTemplateContent(template, project, "2026-10-01");
    seed.projectTitle = "Thomas Jack Park Revitalisation";
    seed.values.prog.text = "Sample progress";
    seed.values.risk.intro = "Top risks are:";
    const t = { ...template, seed, sourceProjectId: "p1" };
    expect(startTemplateReport(t, project, "2026-11-01").values.prog.text).toBe("Sample progress");
    const other = startTemplateReport(t, { ...project, id: "p2", name: "Dalby" }, "2026-11-01");
    expect(other.values.prog.text).toBe("");
    expect(other.values.risk.intro).toBe("Top risks are:");
  });

  it("numbers figures, lists images and builds a checklist", () => {
    const c = createTemplateContent(template, project, "2026-11-01");
    c.values.photos.items = [{ id: "a", image: { path: "1" } }, { id: "b", image: null }, { id: "c", image: { path: "2" } }];
    c.values.map.image = { path: "3" };
    expect(templateFigureNumbers(template, c)).toEqual({ a: 1, c: 2, map: 3 });
    expect(templateImagePaths(template, c)).toEqual(["1", "2", "3"]);
    const list = templateChecklist(template, c);
    expect(list.find((x) => x.label === "Cover image").done).toBe(false);
    expect(list.find((x) => x.label === "Site Plan").done).toBe(true);
  });
});
