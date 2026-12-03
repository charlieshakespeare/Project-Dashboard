import { describe, it, expect } from "vitest";
import {
  periodLabel, shiftPeriod, activityPeriod, defaultProjectTitle, reportTitle, sentence,
  dashboardAchieved, dashboardForecast, dashboardNextFocus, dashboardRisks,
  createInitialPsr, rollPsr, figureNumbers, psrChecklist, narrativeSuggestions,
} from "../reports/psrModel.js";

const project = {
  name: "Wandoan Aquatic Centre Revitalisation",
  budgetHealth: "green",
  milestones: [
    { id: "m1", name: "Complete design to 90%", date: "2026-10-14", code: "C" },
    { id: "m2", name: "Superstructures demolition", date: "2026-11-20", code: "IP" },
    { id: "m3", name: "Old completed thing", date: "2026-08-01", code: "C" },
    { id: "m4", name: "Far future", date: "2027-03-01", code: "P" },
    { id: "m5", name: "Overdue from October", date: "2026-10-30", code: "P" },
  ],
  keyRisks: [
    { id: "r1", item: "the condition of the existing pool shell is unknown", treatment: "structural assessment" },
    { id: "r2", item: "", treatment: "ignored" },
  ],
  approvals: [
    { id: "a1", name: "Anti Wave Superblock 750", status: "approved" },
    { id: "a2", name: "Heat pump variation", status: "in_progress" },
  ],
  actions: [
    { id: "x1", text: "submit 100% design", closed: false, dueDate: "2026-11-15", urgency: "medium" },
    { id: "x2", text: "Review structural engineer advice", closed: false, dueDate: null, urgency: "critical" },
    { id: "x3", text: "Someday thing", closed: false, dueDate: "2027-02-01", urgency: "low" },
    { id: "x4", text: "Issued neighbour letter", closed: true, dueDate: "2026-10-10", urgency: "medium" },
  ],
};

describe("periods", () => {
  it("labels and shifts months, rolling over years", () => {
    expect(periodLabel("2026-11-01")).toBe("November 2026");
    expect(shiftPeriod("2026-12-01", 1)).toBe("2027-01-01");
    expect(activityPeriod("2027-01-01")).toBe("2026-12-01");
  });
});

describe("text", () => {
  it("builds the WDRC title and sentence-cases bullets", () => {
    expect(defaultProjectTitle("Thomas Jack Park")).toBe("Thomas Jack Park Project");
    expect(defaultProjectTitle("Dalby Cultural Centre Project")).toBe("Dalby Cultural Centre Project");
    expect(reportTitle({ projectTitle: "Thomas Jack Park Project" }, "2026-11-01"))
      .toBe("Monthly Project Status Report - Thomas Jack Park Project November 2026");
    expect(sentence("submit design")).toBe("Submit design.");
    expect(sentence("Done!")).toBe("Done!");
  });
});

describe("dashboard prefills", () => {
  it("achieved = milestones completed during the activity month", () => {
    const rows = dashboardAchieved(project, "2026-11-01");
    expect(rows.map((r) => r.milestone)).toEqual(["Complete design to 90%"]);
    expect(rows[0].status).toBe("Completed during October 2026.");
  });
  it("forecast = incomplete milestones from activity month to report month", () => {
    const rows = dashboardForecast(project, "2026-11-01");
    expect(rows.map((r) => [r.milestone, r.date])).toEqual([
      ["Overdue from October", "October 2026"],
      ["Superstructures demolition", "November 2026"],
    ]);
  });
  it("next focus = open actions due by month end or urgent, most urgent first", () => {
    expect(dashboardNextFocus(project, "2026-11-01")).toEqual([
      "Review structural engineer advice.",
      "Submit 100% design.",
    ]);
  });
  it("risks skip blanks and get default ratings", () => {
    const rows = dashboardRisks(project);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ description: "The condition of the existing pool shell is unknown.", rating: "High", residual: "Medium", acceptable: "Yes" });
  });
});

describe("create and roll", () => {
  it("first report is prefilled from the dashboard", () => {
    const c = createInitialPsr(project, "2026-11-01");
    expect(c.projectTitle).toBe("Wandoan Aquatic Centre Revitalisation Project");
    expect(c.approvals.completed).toBe("Anti Wave Superblock 750.");
    expect(c.approvals.underway).toBe("Heat pump variation.");
    expect(c.risks.intro).toContain("throughout 2026");
    expect(c.financial.text).toMatch(/financially on track/);
  });

  it("rolling carries stable parts, clears narrative, and turns last forecast into achieved candidates", () => {
    const nov = createInitialPsr(project, "2026-11-01");
    nov.highlights = "Something happened";
    nov.photos.items = [{ id: "p1", image: { path: "x.jpg" }, caption: "c" }];
    nov.progress[0].text = "Lots of progress";
    nov.cover.image = { path: "cover.jpg", width: 10, height: 10 };
    nov.financial.text = "Custom financial words.";
    nov.risks.rows[0].rating = "Extreme";
    const dec = rollPsr(nov, project, "2026-12-01", "2026-11-01");

    expect(dec.highlights).toBe("");
    expect(dec.photos.items).toEqual([]);
    expect(dec.progress[0]).toMatchObject({ heading: "Construction & Delivery", text: "" });
    expect(dec.cover.image.path).toBe("cover.jpg");
    expect(dec.financial.text).toBe("Custom financial words.");
    expect(dec.risks.rows[0].rating).toBe("Extreme");
    // November's forecast rows come back as "confirm status" achieved rows.
    expect(dec.achieved.map((r) => r.milestone)).toEqual(["Overdue from October", "Superstructures demolition"]);
    expect(dec.achieved[0].status).toBe("");
    // Already-reported approvals aren't repeated.
    expect(dec.approvals.completed).toBe("");
    expect(dec.carriedFrom.period).toBe("2026-11-01");
    // Rolling the source must not mutate it.
    expect(nov.highlights).toBe("Something happened");
  });

  it("updates the year in the risk intro when rolling into January", () => {
    const dec = createInitialPsr(project, "2026-12-01");
    const jan = rollPsr(dec, project, "2027-01-01", "2026-12-01");
    expect(jan.risks.intro).toContain("throughout 2027");
  });
});

describe("figures, checklist, suggestions", () => {
  it("numbers photos then the site map, skipping empty slots", () => {
    const c = {
      photos: { items: [{ id: "a", image: { path: "1" } }, { id: "b", image: null }, { id: "c", image: { path: "2" } }] },
      siteMap: { enabled: true, image: { path: "m" } },
    };
    expect(figureNumbers(c)).toEqual({ a: 1, c: 2, siteMap: 3 });
  });
  it("checklist includes optional sections only when enabled", () => {
    const c = createInitialPsr(project, "2026-11-01");
    expect(psrChecklist(c).map((i) => i.label)).not.toContain("Site map image");
    c.siteMap.enabled = true;
    expect(psrChecklist(c).map((i) => i.label)).toContain("Site map image");
  });
  it("suggests completed milestones, closed actions and last month's focus", () => {
    const nov = createInitialPsr(project, "2026-11-01");
    const dec = rollPsr(nov, project, "2026-12-01", "2026-11-01");
    const texts = narrativeSuggestions(project, "2026-11-01", dec).map((s) => s.text);
    expect(texts).toContain("Complete design to 90% was completed.");
    expect(texts).toContain("Issued neighbour letter.");
    expect(texts).toContain("Review structural engineer advice.");
  });
});

describe("word export", () => {
  it("builds a .docx containing every section, with header/footer and figures", async () => {
    const { buildPsrDocx } = await import("../reports/psrDocx.js");
    const JSZip = (await import("jszip")).default;
    // 1×1 white JPEG
    const jpg = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKAA/9k="), (c) => c.charCodeAt(0));
    const im = (w, h) => ({ bytes: jpg, w, h });
    const c = createInitialPsr(project, "2026-11-01");
    c.highlights = "Design approved\nPool shell stripped";
    c.photos.items = [{ id: "p1", image: { path: "a" }, caption: "Shell stripped" }, { id: "p2", image: { path: "b" }, caption: "Fencing" }, { id: "p3", image: { path: "c" }, caption: "Odd one" }];
    c.siteMap = { ...c.siteMap, enabled: true, image: { path: "m" }, zones: "Zone A – Pool" };
    c.progress[0].text = "Demolition complete";
    c.stakeholder = "Letter to neighbours";
    c.pageBreakBeforeRisks = true;
    const buf = await buildPsrDocx({
      content: c, period: "2026-11-01", asBuffer: true,
      images: { cover: im(794, 688), p1: im(303, 357), p2: im(303, 357), p3: im(303, 357), siteMap: im(697, 400) },
      header: { bytes: jpg }, footer: { bytes: jpg },
    });
    const zip = await JSZip.loadAsync(buf);
    const xml = await zip.file("word/document.xml").async("string");
    for (const t of [
      "Monthly Project Status Report - Wandoan Aquatic Centre Revitalisation Project November 2026",
      "Project Snapshot &amp; Key Highlights", "Site Images", "Figure 3: Odd one", "Figure 4", "Site Map",
      "Project Progress", "Construction &amp; Delivery", "Stakeholder Engagement",
      "Milestones/Activities achieved this period", "Completed during October 2026.",
      "Forecast Milestones/Activities for the upcoming reporting period", "Financial Status",
      "Key Risk &amp; Focus Areas", "Approvals/Certification", "Next Reporting Period Focus", "546421",
    ]) expect(xml).toContain(t);
    expect(Object.keys(zip.files).some((n) => /word\/header\d*\.xml/.test(n))).toBe(true);
    expect(Object.keys(zip.files).some((n) => /word\/footer\d*\.xml/.test(n))).toBe(true);
    expect((xml.match(/<a:blip /g) ?? []).length).toBe(5); // cover + 3 photos + site map
  });
});
