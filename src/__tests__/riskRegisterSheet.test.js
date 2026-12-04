import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import {
  colIndexToLetter,
  normalizeRows,
  parseClipboardGrid,
  parseWorkbookToRegister,
  registerToWorkbook,
  createBlankRegister,
  shiftStyles,
} from "../RiskRegisterSheet.jsx";
import { evaluateCell } from "../sheetFormulas.js";
import {
  importExcelFile,
  exportRegisterToXlsxBuffer,
  resolveExcelColor,
  parseA1Range,
} from "../excelCodec.js";
import {
  detectRiskSheet,
  getDistinctLevels,
  extractMatchingRisks,
} from "../riskExtraction.js";

describe("RiskRegisterSheet helpers", () => {
  it("converts 0-based column indices to Excel letters", () => {
    expect(colIndexToLetter(0)).toBe("A");
    expect(colIndexToLetter(25)).toBe("Z");
    expect(colIndexToLetter(26)).toBe("AA");
    expect(colIndexToLetter(27)).toBe("AB");
    expect(colIndexToLetter(701)).toBe("ZZ");
  });

  it("normalizes ragged rows into a rectangular string grid", () => {
    expect(normalizeRows([["A", 1], ["B"]])).toEqual([
      ["A", "1"],
      ["B", ""],
    ]);
    expect(normalizeRows([])).toEqual([[""]]);
  });

  it("parses multi-cell tab/newline clipboard text", () => {
    expect(parseClipboardGrid("R-01\tHigh\tOpen\r\nR-02\tLow\tClosed\r\n")).toEqual([
      ["R-01", "High", "Open"],
      ["R-02", "Low", "Closed"],
    ]);
  });

  it("shifts cell styles on row/column insert and delete", () => {
    const styles = { "0,0": { bold: true }, "2,1": { bg: "#FEE2E2" } };
    expect(shiftStyles(styles, "row", 1, 1)).toEqual({
      "0,0": { bold: true },
      "3,1": { bg: "#FEE2E2" },
    });
    expect(shiftStyles(styles, "row", 2, -1)).toEqual({
      "0,0": { bold: true },
    });
    expect(shiftStyles(styles, "col", 1, 1)).toEqual({
      "0,0": { bold: true },
      "2,2": { bg: "#FEE2E2" },
    });
  });

  it("round-trips a multi-sheet workbook through .xlsx without data loss", () => {
    const initial = {
      fileName: "WDRC-Risks.xlsx",
      importedAt: "2026-12-01T00:00:00.000Z",
      activeSheet: 0,
      sheets: [
        {
          name: "Risk Register",
          frozenHeader: true,
          colWidths: [100, 240, 120],
          rows: [
            ["ID", "Risk", "Owner"],
            ["R-01", "Wet weather delay", "Site PM"],
            ["R-02", "Long lead switchgear", "Design Lead"],
          ],
        },
        {
          name: "Closed",
          frozenHeader: true,
          colWidths: [100, 200],
          rows: [
            ["ID", "Resolution"],
            ["R-00", "Mitigated"],
          ],
        },
      ],
    };

    const wb = registerToWorkbook(initial, XLSX);
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    const parsed = parseWorkbookToRegister(bytes, "WDRC-Risks.xlsx", XLSX);

    expect(parsed.fileName).toBe("WDRC-Risks.xlsx");
    expect(parsed.sheets.map((s) => s.name)).toEqual(["Risk Register", "Closed"]);
    expect(parsed.sheets[0].rows).toEqual(initial.sheets[0].rows);
    expect(parsed.sheets[1].rows).toEqual(initial.sheets[1].rows);
  });

  it("creates a starter blank register with standard headers", () => {
    const reg = createBlankRegister("Dalby Cultural Centre");
    expect(reg.fileName).toBe("Dalby Cultural Centre-Risk-Register.xlsx");
    expect(reg.sheets).toHaveLength(1);
    expect(reg.sheets[0].rows[0][0]).toBe("Risk ID");
    expect(reg.sheets[0].rows.length).toBeGreaterThan(1);
  });
});

describe("sheetFormulas (Excel text functions)", () => {
  const rows = [
    ["ID", "Risk", "Rating", "Owner"],
    ["R-01", "  wet weather delay  ", "High", "Jane Smith"],
    ["R-02", "Switchgear lead time", "Medium", "Bob Lee"],
    ["R-03", "Permit approval", "High", ""],
  ];

  it("passes plain text through unchanged", () => {
    expect(evaluateCell("Plain text", rows)).toBe("Plain text");
  });

  it("evaluates CONCAT, TEXTJOIN, and & concatenation", () => {
    expect(evaluateCell('=CONCAT(A2, ": ", D2)', rows)).toBe("R-01: Jane Smith");
    expect(evaluateCell('=A2 & " - " & C2', rows)).toBe("R-01 - High");
    expect(evaluateCell('=TEXTJOIN(", ", TRUE, D2:D4)', rows)).toBe("Jane Smith, Bob Lee");
  });

  it("evaluates case and whitespace text functions", () => {
    expect(evaluateCell("=TRIM(B2)", rows)).toBe("wet weather delay");
    expect(evaluateCell("=PROPER(TRIM(B2))", rows)).toBe("Wet Weather Delay");
    expect(evaluateCell("=UPPER(C2)", rows)).toBe("HIGH");
    expect(evaluateCell("=LOWER(D2)", rows)).toBe("jane smith");
  });

  it("evaluates LEFT, RIGHT, MID, LEN, SUBSTITUTE, FIND, SEARCH", () => {
    expect(evaluateCell("=LEFT(A2, 1)", rows)).toBe("R");
    expect(evaluateCell("=RIGHT(A2, 2)", rows)).toBe("01");
    expect(evaluateCell("=MID(D2, 6, 5)", rows)).toBe("Smith");
    expect(evaluateCell("=LEN(C2)", rows)).toBe("4");
    expect(evaluateCell('=SUBSTITUTE(B3, "lead time", "delivery")', rows)).toBe("Switchgear delivery");
    expect(evaluateCell('=SEARCH("weather", B2)', rows)).toBe("7");
  });

  it("evaluates IF, COUNTA, and COUNTIF", () => {
    expect(evaluateCell('=IF(C2="High", "Escalate", "Monitor")', rows)).toBe("Escalate");
    expect(evaluateCell('=IF(C3="High", "Escalate", "Monitor")', rows)).toBe("Monitor");
    expect(evaluateCell("=COUNTA(D2:D4)", rows)).toBe("2");
    expect(evaluateCell('=COUNTIF(C2:C4, "High")', rows)).toBe("2");
  });

  it("guards against circular references", () => {
    const loopRows = [["=B1", "=A1"]];
    expect(evaluateCell("=A1", loopRows)).toBe("#REF!");
  });
});

describe("excelCodec (styled .xlsx import & export)", () => {
  it("resolves ARGB and Office theme+tint colors", () => {
    expect(resolveExcelColor({ argb: "FFFF0000" })).toBe("#FF0000");
    expect(resolveExcelColor({ argb: "00FFFFFF" })).toBe("");
    expect(resolveExcelColor({ theme: 4, tint: 0 })).toBe("#4472C4");
    expect(resolveExcelColor({ theme: 4, tint: 0.5 })).toBe("#A2B9E2");
  });

  it("parses A1 merge ranges", () => {
    expect(parseA1Range("A1:D1")).toEqual({ r1: 0, c1: 0, r2: 0, c2: 3 });
    expect(parseA1Range("B2:C4")).toEqual({ r1: 1, c1: 1, r2: 3, c2: 2 });
  });

  it("imports cached Excel formula values and leaves formulas without a saved value blank", async () => {
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Submissions");
    sheet.addRow(["Count", "Check", "Review due", "Outcome", "Missing", "Error", "Title", "Link"]);
    sheet.addRow([
      { formula: "1-1", result: 0 },
      { formula: "1=2", result: false },
      { formula: "DATE(2026,12,4)", result: new Date("2026-12-04T00:00:00Z") },
      { formula: 'IF(B2,"Approved","")', result: "" },
      { formula: "SUM(A2:A2)" },
      { formula: "1/0", result: { error: "#DIV/0!" } },
      { richText: [{ text: "Shop " }, { text: "drawings", font: { bold: true } }] },
      { text: "Drawing PDF", hyperlink: "https://example.com/drawing.pdf" },
    ]);
    sheet.getCell("C2").numFmt = "dd/mm/yyyy";
    sheet.fillFormula("A3:A4", "A2+1", [1, 0]);

    const parsed = await importExcelFile(await workbook.xlsx.writeBuffer(), "Submissions.xlsx");
    expect(parsed.sheets[0].rows[1]).toEqual(["0", "false", "2026-12-04", "", "", "#DIV/0!", "Shop drawings", "Drawing PDF"]);
    expect(parsed.sheets[0].rows[3][0]).toBe("0");
  });

  it("preserves cell styles, colors, alignment, merges, and dimensions across .xlsx round-trip", async () => {
    const initial = {
      fileName: "Styled-Risks.xlsx",
      importedAt: "2026-12-01T00:00:00.000Z",
      activeSheet: 0,
      sheets: [
        {
          name: "Risks",
          frozenHeader: true,
          colWidths: [120, 260, 140],
          rowHeights: { 0: 40 },
          merges: [{ r1: 0, c1: 0, r2: 0, c2: 2 }],
          styles: {
            "0,0": { bold: true, fontSize: 14, color: "#FFFFFF", bg: "#1F2937", align: "center" },
            "1,2": { bold: true, italic: true, bg: "#FEE2E2", color: "#B91C1C", align: "center" },
          },
          rows: [
            ["PROJECT RISK REGISTER", "", ""],
            ["R-01", "Wet weather delay", "High"],
          ],
        },
      ],
    };

    const buf = await exportRegisterToXlsxBuffer(initial);
    const parsed = await importExcelFile(buf, "Styled-Risks.xlsx");

    expect(parsed.sheets).toHaveLength(1);
    const sheet = parsed.sheets[0];
    expect(sheet.rows).toEqual(initial.sheets[0].rows);
    expect(sheet.merges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 2 }]);
    expect(sheet.styles["0,0"]).toMatchObject({
      bold: true,
      fontSize: 14,
      color: "#FFFFFF",
      bg: "#1F2937",
      align: "center",
    });
    expect(sheet.styles["1,2"]).toMatchObject({
      bold: true,
      italic: true,
      bg: "#FEE2E2",
      color: "#B91C1C",
      align: "center",
    });
    expect(sheet.rowHeights[0]).toBeGreaterThanOrEqual(36);
  });
});

describe("riskExtraction (multi-sheet & varied template detection)", () => {
  it("detects the Risk Register sheet, row-3 header, and High risks from the WDRC multi-sheet template", () => {
    const register = {
      sheets: [
        {
          name: "Key Meetings",
          rows: [
            ["", "", "DCC - Key Meetings & Reporting Dates"],
            ["Rule", "Weekly team meeting", "Fortnightly meeting"],
          ],
        },
        {
          name: "Variation Register",
          rows: [
            ["", "", "Variation Register"],
            ["Aconex Ref", "Recipient", "Description", "Status"],
            ["N/A", "OMA", "Lead Consultant", "Approved"],
          ],
        },
        {
          name: "Risk Register",
          rows: [
            ["Risk Register Template", "", "", "", "", "", "", "", "", "", ""],
            ["Identification", "", "Category", "", "", "", "Analysis", "", "Mitigations", "", ""],
            ["Risk ID", "Risk Description", "Risk Category", "Risk Type", "Risk Owner", "Current Risk Level", "Proximity (Timing)", "Existing Controls", "Further Tasks", "Post Treatment Rating", "Owner"],
            ["1", "Escalation and market costs", "Construction", "Budget", "PD Team", "Medium", "Current", "Contingency", "VE workshops", "Medium", "PM"],
            ["3", "Sustainability elements of the design", "Design", "Program", "Design Team", "High", "Current", "Specify criteria", "Sustainability workshops", "Medium", "PM Team"],
            ["7", "Utility provider Ergon unaware of PV panels", "Utilities", "Program", "PD Team", "High", "Current", "Provide docs", "Open comms with Ergon", "Medium", "PM"],
            ["9", "Compliance with procurement policies", "Governance", "Reputational", "WDRC", "Low", "Current", "Templates", "Checklist", "Low", "WDRC"],
          ],
        },
      ],
    };

    const det = detectRiskSheet(register);
    expect(det.sheetIndex).toBe(2);
    expect(det.headerRow).toBe(2);
    expect(det.columns.item).toBe(1);      // Risk Description
    expect(det.columns.owner).toBe(4);     // Risk Owner
    expect(det.columns.level).toBe(5);     // Current Risk Level (not Post Treatment Rating!)
    expect(det.columns.treatment).toBe(8); // Further Tasks

    const rows = register.sheets[det.sheetIndex].rows;
    const levels = getDistinctLevels(rows, det.headerRow, det.columns.level);
    expect(levels.find((l) => l.key === "high")).toMatchObject({ count: 2, isHighDefault: true });

    const matches = extractMatchingRisks(rows, {
      headerRow: det.headerRow,
      columns: det.columns,
      selectedLevels: new Set(["high"]),
      existingKeyRisks: [{ id: "1", item: "Sustainability elements of the design" }],
    });
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({
      item: "Sustainability elements of the design",
      owner: "Design Team",
      treatment: "Sustainability workshops",
      alreadyExists: true,
    });
    expect(matches[1]).toMatchObject({
      item: "Utility provider Ergon unaware of PV panels",
      owner: "PD Team",
      treatment: "Open comms with Ergon",
      alreadyExists: false,
    });
  });

  it("handles a different template format (row-1 headers, alternate column names)", () => {
    const register = {
      sheets: [
        {
          name: "Project Risks",
          rows: [
            ["Ref", "Exposure", "Responsible", "Residual Risk", "Mitigation Strategy"],
            ["R1", "Site access blocked", "Site Lead", "Extreme", "Agree staging plan"],
            ["R2", "Minor finish defect", "Builder", "Low", "Defects list"],
          ],
        },
      ],
    };

    const det = detectRiskSheet(register);
    expect(det.sheetIndex).toBe(0);
    expect(det.headerRow).toBe(0);
    expect(det.columns.item).toBe(1);
    expect(det.columns.owner).toBe(2);
    expect(det.columns.level).toBe(3);
    expect(det.columns.treatment).toBe(4);

    const levels = getDistinctLevels(register.sheets[0].rows, det.headerRow, det.columns.level);
    expect(levels[0]).toMatchObject({ key: "extreme", isHighDefault: true });
  });
});
