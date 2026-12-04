import { describe, it, expect } from "vitest";
import {
  REGISTER_CATEGORIES,
  isValidRegisterCategory,
  nextRegisterRef,
  createRfiRow,
  createVariationRow,
  isRfiOverdue,
  summarizeRfis,
  summarizeVariations,
  summarizeDecisionsApprovals,
  summarizeAllRegisters,
  createStarterWorkbook,
  extractTemplateWorkbook,
  instantiateTemplateWorkbook,
  summarizeRegisterSheet,
  isPersonHeader,
  isStatusHeader,
  getStatusPillStyle,
  classifyStatusBucket,
  extractSheetCalendarRows,
} from "../registers/registerModel.js";

describe("register categories", () => {
  it("exposes RFI, Variation, Decisions & approvals, and Shop drawing categories", () => {
    expect(REGISTER_CATEGORIES.map((c) => c.key)).toEqual(["rfi", "variations", "decisions", "shop-drawings"]);
    expect(isValidRegisterCategory("rfi")).toBe(true);
    expect(isValidRegisterCategory("variations")).toBe(true);
    expect(isValidRegisterCategory("decisions")).toBe(true);
    expect(isValidRegisterCategory("shop-drawings")).toBe(true);
    expect(isValidRegisterCategory("unknown")).toBe(false);
    expect(isValidRegisterCategory(null)).toBe(false);
  });
});

describe("shop drawing register", () => {
  const category = "shop-drawings";

  it("starts with a blank drawing register and submission log", () => {
    const workbook = createStarterWorkbook(category, "Test Project");
    expect(workbook.fileName).toBe("Test Project-Shop-Drawing-Register.xlsx");
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Shop Drawing Register", "Submission Log"]);
    expect(workbook.sheets[0].rows[0]).toContain("Next Action Due");
    expect(workbook.sheets[1].rows[0]).toContain("Review Outcome");
    expect(summarizeAllRegisters({ registerSheets: { [category]: workbook } }).shopDrawings.total).toBe(0);
  });

  it("uses the drawing table below an imported preamble even while the submission log is open", () => {
    const workbook = {
      activeSheet: 0,
      sheets: [
        { name: "Submission Log", rows: [["Submission Log"], ["Ref", "Package", "Item", "Review Outcome"], ["SD-01", "Steel", "Frame", "Approved"]] },
        {
          name: "SD Register",
          rows: [
            ["Project title"],
            ["Report date", "2026-12-04"],
            ["Ref", "Package", "Item", "Next Action Due", "Status"],
            ["SD-01", "Steel", "Frame", "2026-12-03", "Overdue – In Review"],
            ["SD-02", "Steel", "Stairs", "2026-12-03", "Approved with Comments"],
          ],
          styles: { "2,0": { bold: true } },
        },
      ],
    };
    const nowMs = new Date(2026, 11, 4, 12).getTime();
    const summary = summarizeAllRegisters({ registerSheets: { [category]: workbook } }, nowMs);
    expect(summary.byCategory[category]).toMatchObject({ total: 2, open: 1, overdue: 1 });

    const calendarRows = extractSheetCalendarRows(workbook, { category, projectId: "p1", nowMs });
    expect(calendarRows).toMatchObject([
      { kind: "shop-drawing", title: "SD-01: Frame", dueDate: "2026-12-03", closed: false, urgency: "high", destination: { subPage: category } },
      { kind: "shop-drawing", title: "SD-02: Stairs", closed: true },
    ]);

    const template = extractTemplateWorkbook(workbook, { category, blankRowCount: 1 });
    expect(template.sheets[1].rows).toEqual([["Ref", "Package", "Item", "Next Action Due", "Status"], ["", "", "", "", ""]]);
    expect(template.sheets[1].styles).toEqual({ "0,0": { bold: true } });
  });
});

describe("ref numbering and row factories", () => {
  it("starts at 001 on empty lists", () => {
    expect(nextRegisterRef([], "RFI")).toBe("RFI-001");
    expect(nextRegisterRef([], "VAR")).toBe("VAR-001");
  });

  it("increments from highest existing numeric suffix even with gaps", () => {
    const existing = [{ ref: "RFI-001" }, { ref: "rfi-005" }, { ref: "custom" }];
    expect(nextRegisterRef(existing, "RFI")).toBe("RFI-006");
  });

  it("creates RFI and Variation rows with defaults and sequential refs", () => {
    const rfi = createRfiRow([{ ref: "RFI-002" }], "2026-12-03");
    expect(rfi).toMatchObject({
      ref: "RFI-003",
      subject: "",
      status: "open",
      dateRaised: "2026-12-03",
    });
    expect(typeof rfi.id).toBe("string");

    const variation = createVariationRow([{ ref: "VAR-009" }], "2026-12-03");
    expect(variation).toMatchObject({
      ref: "VAR-010",
      description: "",
      status: "submitted",
      dateRaised: "2026-12-03",
      claimedAmount: null,
      approvedAmount: null,
    });
  });
});

describe("isRfiOverdue", () => {
  const now = new Date(2026, 11, 3, 14, 0, 0).getTime(); // 2026-12-03 14:00 local

  it("flags open or in_review RFIs whose due date is strictly before today", () => {
    expect(isRfiOverdue({ status: "open", dateDue: "2026-12-02" }, now)).toBe(true);
    expect(isRfiOverdue({ status: "in_review", dateDue: "2026-11-30" }, now)).toBe(true);
  });

  it("does not flag due today, future, empty, or answered/closed RFIs", () => {
    expect(isRfiOverdue({ status: "open", dateDue: "2026-12-03" }, now)).toBe(false);
    expect(isRfiOverdue({ status: "open", dateDue: "2026-12-10" }, now)).toBe(false);
    expect(isRfiOverdue({ status: "open", dateDue: "" }, now)).toBe(false);
    expect(isRfiOverdue({ status: "answered", dateDue: "2026-11-01" }, now)).toBe(false);
    expect(isRfiOverdue({ status: "closed", dateDue: "2026-11-01" }, now)).toBe(false);
  });
});

describe("register summaries", () => {
  it("summarizes RFIs including overdue count", () => {
    const now = new Date(2026, 11, 3, 12, 0, 0).getTime();
    const rfis = [
      { status: "open", dateDue: "2026-12-01" },
      { status: "in_review", dateDue: "2026-12-05" },
      { status: "answered", dateDue: "2026-11-15" },
      { status: "closed", dateDue: "" },
    ];
    expect(summarizeRfis(rfis, now)).toEqual({
      total: 4,
      open: 1,
      inReview: 1,
      answered: 1,
      closed: 1,
      overdue: 1,
    });
  });

  it("summarizes variations with approved fallback, credits, pending exposure, and EOT days", () => {
    const variations = [
      { status: "approved", claimedAmount: 50000, approvedAmount: 42000, timeImpactDays: "5" },
      { status: "approved", claimedAmount: -10000, approvedAmount: null, timeImpactDays: 2 },
      { status: "submitted", claimedAmount: 25000, approvedAmount: null, timeImpactDays: "3" },
      { status: "under_review", claimedAmount: 15000, approvedAmount: null, timeImpactDays: "" },
      { status: "rejected", claimedAmount: 80000, approvedAmount: 0, timeImpactDays: "10" },
      { status: "draft", claimedAmount: 5000, approvedAmount: null, timeImpactDays: "" },
    ];
    expect(summarizeVariations(variations)).toEqual({
      total: 6,
      draft: 1,
      pending: 2,
      approved: 2,
      rejected: 1,
      withdrawn: 0,
      approvedValue: 32000,
      pendingValue: 40000,
      approvedDays: 7,
    });
  });

  it("summarizes decisions & approvals and aggregates all registers", () => {
    const project = {
      rfiRegister: [{ status: "open", dateDue: "2026-12-01" }],
      variationRegister: [{ status: "approved", claimedAmount: 10000, approvedAmount: 9000, timeImpactDays: "1" }],
      decisions: [{ id: "1", code: "C" }, { id: "2", code: "IP" }],
      approvals: [{ id: "a", status: "approved" }, { id: "b", status: "in_progress" }],
    };
    const now = new Date(2026, 11, 3, 12, 0, 0).getTime();
    expect(summarizeDecisionsApprovals(project.decisions, project.approvals)).toEqual({
      totalDecisions: 2,
      completedDecisions: 1,
      pendingDecisions: 1,
      totalApprovals: 2,
      approvedApprovals: 1,
      outstandingApprovals: 1,
      total: 4,
    });

    const all = summarizeAllRegisters(project, now);
    expect(all.byCategory.rfi.total).toBe(1);
    expect(all.byCategory.variations.total).toBe(1);
    expect(all.byCategory.decisions.total).toBe(4);
  });
});

describe("Excel-like register sheets and templates", () => {
  it("creates starter workbooks for rfi, variations, and decisions", () => {
    const rfi = createStarterWorkbook("rfi", "Water Plant");
    expect(rfi.fileName).toBe("Water Plant-RFI-Register.xlsx");
    expect(rfi.sheets[0].rows[0]).toContain("Assigned to");
    expect(rfi.sheets[0].styles["0,0"]).toEqual({ bold: true, bg: "#F3F4F6" });

    const vars = createStarterWorkbook("variations", "Water Plant");
    expect(vars.sheets[0].rows[0]).toContain("Claimed ($)");

    const decs = createStarterWorkbook("decisions", "Water Plant");
    expect(decs.sheets[0].rows[0]).toContain("Decision / Approval");
  });

  it("extracts structure-only vs data-included templates and instantiates deep clones", () => {
    const wb = {
      fileName: "Source.xlsx",
      activeSheet: 0,
      sheets: [
        {
          name: "Custom RFI",
          frozenHeader: true,
          colWidths: [100, 200],
          styles: { "0,0": { bold: true }, "1,1": { bg: "#FEE2E2" } },
          rows: [
            ["RFI #", "Subject"],
            ["RFI-001", "Slab thickness"],
            ["RFI-002", "Door hardware"],
          ],
        },
      ],
    };

    const structureOnly = extractTemplateWorkbook(wb, { includeDataRows: false, blankRowCount: 3 });
    expect(structureOnly.sheets[0].rows).toHaveLength(4);
    expect(structureOnly.sheets[0].rows[0]).toEqual(["RFI #", "Subject"]);
    expect(structureOnly.sheets[0].rows[1]).toEqual(["", ""]);
    expect(structureOnly.sheets[0].styles).toEqual({ "0,0": { bold: true } });

    const withData = extractTemplateWorkbook(wb, { includeDataRows: true });
    expect(withData.sheets[0].rows).toHaveLength(3);
    expect(withData.sheets[0].styles["1,1"]).toEqual({ bg: "#FEE2E2" });

    const instance = instantiateTemplateWorkbook({ name: "WDRC RFI", workbook: structureOnly }, "Solar Farm");
    expect(instance.fileName).toBe("Solar Farm-WDRC RFI.xlsx");
    instance.sheets[0].rows[1][0] = "RFI-999";
    expect(structureOnly.sheets[0].rows[1][0]).toBe("");
  });

  it("summarizes register sheets and uses live sheet row count in summarizeAllRegisters", () => {
    const empty = summarizeRegisterSheet(null);
    expect(empty.hasSheet).toBe(false);

    const wb = {
      activeSheet: 0,
      sheets: [
        {
          name: "RFIs",
          rows: [
            ["RFI #", "Subject", "Owner"],
            ["RFI-001", "Question A", "Alice"],
            ["", "", ""],
            ["RFI-002", "Question B", "Bob"],
          ],
        },
      ],
    };
    expect(summarizeRegisterSheet(wb)).toMatchObject({
      hasSheet: true,
      sheetCount: 1,
      columnCount: 3,
      dataRowCount: 2,
      headers: ["RFI #", "Subject", "Owner"],
      previewRows: [
        ["RFI-001", "Question A", "Alice"],
        ["RFI-002", "Question B", "Bob"],
      ],
    });

    const summary = summarizeAllRegisters({ registerSheets: { rfi: wb } });
    expect(summary.byCategory.rfi.total).toBe(2);
  });

  it("classifies statuses, pill tones, and computes live status rollups across sheets", () => {
    expect(isStatusHeader("Status")).toBe(true);
    expect(isStatusHeader("Approval stage")).toBe(true);
    expect(isStatusHeader("Claimed ($)")).toBe(false);

    expect(getStatusPillStyle("Approved").tone).toBe("green");
    expect(getStatusPillStyle("Open").tone).toBe("amber");
    expect(getStatusPillStyle("Rejected").tone).toBe("red");
    expect(getStatusPillStyle("Draft").tone).toBe("gray");

    expect(classifyStatusBucket("Answered")).toBe("approved");
    expect(classifyStatusBucket("Closed")).toBe("closed");
    expect(classifyStatusBucket("Under review")).toBe("open");

    const now = new Date(2026, 11, 3, 12, 0, 0).getTime(); // 2026-12-03
    const rfiWb = {
      activeSheet: 0,
      sheets: [{
        name: "RFIs",
        rows: [
          ["RFI #", "Subject", "Due date", "Status"],
          ["RFI-001", "Late slab query", "2026-12-01", "Open"],
          ["RFI-002", "Door spec", "2026-12-10", "Answered"],
        ],
      }],
    };
    const varWb = {
      activeSheet: 0,
      sheets: [{
        name: "Variations",
        rows: [
          ["Var #", "Description", "Claimed ($)", "Approved ($)", "Status"],
          ["VAR-001", "Trenching", "25k", "20k", "Approved"],
          ["VAR-002", "Switchboard", "15k", "", "Submitted"],
        ],
      }],
    };
    const decWb = {
      activeSheet: 0,
      sheets: [{
        name: "Decisions",
        rows: [
          ["Ref", "Decision / Approval", "Status"],
          ["DEC-001", "DA Approval", "Approved"],
          ["DEC-002", "BA Approval", "Pending approval"],
        ],
      }],
    };

    const all = summarizeAllRegisters({ registerSheets: { rfi: rfiWb, variations: varWb, decisions: decWb } }, now);
    expect(all.rfi.open).toBe(1);
    expect(all.rfi.overdue).toBe(1);
    expect(all.rfi.answered).toBe(1);
    expect(all.variations.approved).toBe(1);
    expect(all.variations.pending).toBe(1);
    expect(all.variations.approvedValue).toBe(20000);
    expect(all.variations.pendingValue).toBe(15000);
    expect(all.decisions.approvedApprovals).toBe(1);
    expect(all.decisions.totalApprovals).toBe(2);
    expect(all.decisions.firstOutstanding).toBe("DEC-002: BA Approval");

    const calItems = extractSheetCalendarRows(rfiWb, { category: "rfi", projectId: "p1", projectName: "Plant", nowMs: now });
    expect(calItems[0].urgency).toBe("high");
    expect(calItems[1].urgency).toBe("medium");
  });

  it("detects person headers and extracts calendar items from sheet rows", () => {
    expect(isPersonHeader("Assigned to")).toBe(true);
    expect(isPersonHeader("Owner")).toBe(true);
    expect(isPersonHeader("Raised by")).toBe(true);
    expect(isPersonHeader("Claimed ($)")).toBe(false);

    const wb = {
      activeSheet: 0,
      sheets: [
        {
          name: "RFIs",
          rows: [
            ["RFI #", "Subject", "Assigned to", "Due date", "Status"],
            ["RFI-001", "Check footing", "Alice Smith", "2026-12-15", "Open"],
            ["RFI-002", "Window spec", "Bob Jones", "05/12/2026", "Answered"],
            ["RFI-003", "Unassigned undated", "", "", "Open"],
          ],
        },
      ],
    };

    const items = extractSheetCalendarRows(wb, {
      category: "rfi",
      projectId: "p1",
      projectName: "Town Hall",
    });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      kind: "rfi",
      title: "RFI-001: Check footing",
      assigneeName: "Alice Smith",
      dueDate: "2026-12-15",
      closed: false,
      destination: { page: "registers", subPage: "rfi" },
    });
    expect(items[1]).toMatchObject({
      title: "RFI-002: Window spec",
      assigneeName: "Bob Jones",
      dueDate: "2026-12-05",
      closed: true,
    });
  });
});
