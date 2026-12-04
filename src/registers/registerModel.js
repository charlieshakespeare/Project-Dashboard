import { parseMoneyInput } from "../format.js";

/** Pure register definitions, row factories, and summary calculations.
 *  Single source of truth for register categories so adding new register
 *  types later only requires extending REGISTER_CATEGORIES and its view. */

export const REGISTER_CATEGORIES = [
  {
    key: "rfi",
    label: "RFI register",
    shortLabel: "RFIs",
    description: "Requests for information, assignees, due dates, and responses.",
  },
  {
    key: "variations",
    label: "Variation register",
    shortLabel: "Variations",
    description: "Contract variations, claimed vs approved cost, and EOT impacts.",
  },
  {
    key: "decisions",
    label: "Decisions & approvals",
    shortLabel: "Decisions & approvals",
    description: "Key project decisions and statutory or client approvals.",
  },
  {
    key: "shop-drawings",
    label: "Shop drawing register",
    shortLabel: "Shop drawings",
    description: "Drawing packages, submission revisions, review outcomes, and due dates.",
  },
];

export function isValidRegisterCategory(key) {
  return REGISTER_CATEGORIES.some((c) => c.key === key);
}

export const RFI_STATUSES = [
  { value: "open", label: "Open", bg: "#FEF3E2", fg: "#B45309" },
  { value: "in_review", label: "In review", bg: "#F3F4F6", fg: "#6B7280" },
  { value: "answered", label: "Answered", bg: "#EAF6DA", fg: "#4F7A1F" },
  { value: "closed", label: "Closed", bg: "#F3F4F6", fg: "#6B7280" },
];

export const VARIATION_STATUSES = [
  { value: "draft", label: "Draft", bg: "#F3F4F6", fg: "#6B7280" },
  { value: "submitted", label: "Submitted", bg: "#FEF3E2", fg: "#B45309" },
  { value: "under_review", label: "Under review", bg: "#FEF3E2", fg: "#B45309" },
  { value: "approved", label: "Approved", bg: "#EAF6DA", fg: "#4F7A1F" },
  { value: "rejected", label: "Rejected", bg: "#FDECEC", fg: "#C81E1E" },
  { value: "withdrawn", label: "Withdrawn", bg: "#F3F4F6", fg: "#6B7280" },
];

export function statusMeta(statuses, value) {
  return statuses.find((s) => s.value === value) ?? statuses[0];
}

export function todayISODate(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Auto-increments `<PREFIX>-001` references from existing rows, ignoring
 *  custom/unparseable refs so deletions never cause duplicate numbers. */
export function nextRegisterRef(rows = [], prefix = "REG") {
  const re = new RegExp(`^${prefix}-(\\d+)$`, "i");
  let max = 0;
  for (const r of rows) {
    const match = re.exec(String(r?.ref ?? "").trim());
    if (match) {
      const n = Number(match[1]);
      if (n > max) max = n;
    }
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

export function createRfiRow(existing = [], todayISO = todayISODate()) {
  return {
    id: crypto.randomUUID(),
    ref: nextRegisterRef(existing, "RFI"),
    subject: "",
    raisedBy: "",
    raisedById: null,
    assignedTo: "",
    assignedToId: null,
    dateRaised: todayISO,
    dateDue: "",
    status: "open",
    dateAnswered: "",
    response: "",
  };
}

export function createVariationRow(existing = [], todayISO = todayISODate()) {
  return {
    id: crypto.randomUUID(),
    ref: nextRegisterRef(existing, "VAR"),
    description: "",
    source: "",
    sourceId: null,
    assignedTo: "",
    assignedToId: null,
    dateRaised: todayISO,
    dateDue: "",
    claimedAmount: null,
    approvedAmount: null,
    timeImpactDays: "",
    status: "submitted",
    dateApproved: "",
    notes: "",
  };
}

function parseLocalDateStartMs(iso) {
  if (!iso || typeof iso !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  }
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function isRfiOverdue(rfi, nowMs = Date.now()) {
  if (!rfi || (rfi.status !== "open" && rfi.status !== "in_review")) return false;
  const dueMs = parseLocalDateStartMs(rfi.dateDue);
  if (dueMs == null) return false;
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return dueMs < startOfToday;
}

export function summarizeRfis(list = [], nowMs = Date.now()) {
  let open = 0;
  let inReview = 0;
  let answered = 0;
  let closed = 0;
  let overdue = 0;
  for (const r of list) {
    if (r.status === "open") open += 1;
    else if (r.status === "in_review") inReview += 1;
    else if (r.status === "answered") answered += 1;
    else if (r.status === "closed") closed += 1;
    if (isRfiOverdue(r, nowMs)) overdue += 1;
  }
  return { total: list.length, open, inReview, answered, closed, overdue };
}

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function summarizeVariations(list = []) {
  let draft = 0;
  let pending = 0;
  let approved = 0;
  let rejected = 0;
  let withdrawn = 0;
  let approvedValue = 0;
  let pendingValue = 0;
  let approvedDays = 0;

  for (const v of list) {
    if (v.status === "draft") draft += 1;
    else if (v.status === "submitted" || v.status === "under_review") {
      pending += 1;
      pendingValue += toFiniteNumber(v.claimedAmount) ?? 0;
    } else if (v.status === "approved") {
      approved += 1;
      approvedValue += toFiniteNumber(v.approvedAmount) ?? toFiniteNumber(v.claimedAmount) ?? 0;
      approvedDays += toFiniteNumber(v.timeImpactDays) ?? 0;
    } else if (v.status === "rejected") rejected += 1;
    else if (v.status === "withdrawn") withdrawn += 1;
  }

  return {
    total: list.length,
    draft,
    pending,
    approved,
    rejected,
    withdrawn,
    approvedValue,
    pendingValue,
    approvedDays,
  };
}

export function summarizeDecisionsApprovals(decisions = [], approvals = []) {
  const completedDecisions = decisions.filter((d) => d.code === "C").length;
  const approvedApprovals = approvals.filter((a) => a.status === "approved").length;
  return {
    totalDecisions: decisions.length,
    completedDecisions,
    pendingDecisions: decisions.length - completedDecisions,
    totalApprovals: approvals.length,
    approvedApprovals,
    outstandingApprovals: approvals.length - approvedApprovals,
    total: decisions.length + approvals.length,
  };
}

export function summarizeAllRegisters(project, nowMs = Date.now()) {
  const rfiLegacy = summarizeRfis(project?.rfiRegister ?? [], nowMs);
  const variationsLegacy = summarizeVariations(project?.variationRegister ?? []);
  const decisionsLegacy = summarizeDecisionsApprovals(project?.decisions ?? [], project?.approvals ?? []);

  const rfiSheet = summarizeRegisterSheet(project?.registerSheets?.rfi, nowMs);
  const variationsSheet = summarizeRegisterSheet(project?.registerSheets?.variations, nowMs);
  const decisionsSheet = summarizeRegisterSheet(project?.registerSheets?.decisions, nowMs);
  const shopDrawingWorkbook = project?.registerSheets?.["shop-drawings"];
  const shopDrawingSheet = summarizeRegisterSheet(shopDrawingWorkbook, nowMs, "shop-drawings", getShopDrawingSheetIndex(shopDrawingWorkbook));

  const rfi = rfiSheet.hasSheet
    ? {
        ...rfiLegacy,
        sheet: rfiSheet,
        total: rfiSheet.dataRowCount,
        open: rfiSheet.openCount,
        inReview: 0,
        answered: rfiSheet.approvedCount,
        closed: rfiSheet.closedCount,
        overdue: rfiSheet.overdueCount,
        statusCounts: rfiSheet.statusCounts,
        firstOutstanding: rfiSheet.firstOutstanding,
      }
    : { ...rfiLegacy, sheet: rfiSheet, statusCounts: [], firstOutstanding: "" };

  const variations = variationsSheet.hasSheet
    ? {
        ...variationsLegacy,
        sheet: variationsSheet,
        total: variationsSheet.dataRowCount,
        draft: variationsSheet.draftCount,
        pending: variationsSheet.openCount,
        approved: variationsSheet.approvedCount,
        rejected: variationsSheet.rejectedCount,
        withdrawn: variationsSheet.closedCount,
        approvedValue: variationsSheet.approvedValue,
        pendingValue: variationsSheet.pendingValue,
        statusCounts: variationsSheet.statusCounts,
        firstOutstanding: variationsSheet.firstOutstanding,
      }
    : { ...variationsLegacy, sheet: variationsSheet, statusCounts: [], firstOutstanding: "" };

  const decisions = decisionsSheet.hasSheet
    ? {
        ...decisionsLegacy,
        sheet: decisionsSheet,
        total: decisionsSheet.dataRowCount,
        totalApprovals: decisionsSheet.dataRowCount,
        approvedApprovals: decisionsSheet.approvedCount + decisionsSheet.closedCount,
        outstandingApprovals: decisionsSheet.openCount,
        statusCounts: decisionsSheet.statusCounts,
        firstOutstanding: decisionsSheet.firstOutstanding,
      }
    : { ...decisionsLegacy, sheet: decisionsSheet, statusCounts: [], firstOutstanding: "" };

  const shopDrawings = {
    sheet: shopDrawingSheet,
    total: shopDrawingSheet.dataRowCount,
    open: shopDrawingSheet.openCount,
    overdue: shopDrawingSheet.overdueCount,
    statusCounts: shopDrawingSheet.statusCounts,
  };

  return {
    rfi,
    variations,
    decisions,
    shopDrawings,
    byCategory: { rfi, variations, decisions, "shop-drawings": shopDrawings },
  };
}

/* ---------------- Excel-like register sheets & reusable templates ---------------- */

const STARTER_SPECS = {
  rfi: {
    sheetName: "RFI Register",
    fileSuffix: "RFI-Register",
    headers: ["RFI #", "Subject / Question", "Raised by", "Assigned to", "Date raised", "Due date", "Status", "Date answered", "Response / Notes"],
    colWidths: [90, 260, 140, 140, 110, 110, 110, 110, 260],
  },
  variations: {
    sheetName: "Variation Register",
    fileSuffix: "Variation-Register",
    headers: ["Var #", "Description", "Source / Raised by", "Assigned to", "Date raised", "Due date", "Claimed ($)", "Approved ($)", "EOT (days)", "Status", "Approved date", "Notes"],
    colWidths: [90, 260, 140, 140, 110, 110, 110, 110, 95, 115, 115, 220],
  },
  decisions: {
    sheetName: "Decisions & Approvals",
    fileSuffix: "Decisions-Approvals",
    headers: ["Ref", "Decision / Approval", "Type", "Owner", "Date required", "Status", "Approved / Decided date", "Notes"],
    colWidths: [90, 260, 115, 140, 115, 115, 145, 240],
  },
  "shop-drawings": {
    sheetName: "Shop Drawing Register",
    fileSuffix: "Shop-Drawing-Register",
    headers: ["Ref", "Package", "Item", "Programme ID", "Baseline Submission", "Baseline Approval", "Review Period (working days)", "No. of Submissions", "Latest Rev", "First Received", "Latest Received", "Latest Returned", "Latest Outcome", "Next Action Due", "Status", "Approved Date", "Assigned to", "Notes"],
    colWidths: [90, 160, 240, 120, 135, 135, 155, 145, 95, 125, 125, 125, 175, 130, 160, 115, 140, 220],
    additionalSheet: {
      sheetName: "Submission Log",
      headers: ["Ref", "Package", "Item", "Submission Rev", "Date Received", "Date Returned", "Review Outcome", "Transmittal / Ref", "Review Due", "Comments"],
      colWidths: [90, 160, 240, 125, 125, 125, 175, 185, 120, 240],
    },
  },
};

const DEFAULT_STARTER_SPEC = {
  sheetName: "Register",
  fileSuffix: "Register",
  headers: ["Ref", "Item", "Owner", "Due date", "Status", "Notes"],
  colWidths: [90, 260, 140, 115, 115, 240],
};

function sanitizeFilePart(name, fallback = "Project") {
  return String(name || "").replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || fallback;
}

function createStarterSheet(spec) {
  const blankRow = () => spec.headers.map(() => "");
  const rows = [spec.headers.slice(), ...Array.from({ length: 8 }, blankRow)];
  const styles = {};
  for (let c = 0; c < spec.headers.length; c++) {
    styles[`0,${c}`] = { bold: true, bg: "#F3F4F6" };
  }
  return { name: spec.sheetName, frozenHeader: true, colWidths: spec.colWidths.slice(), styles, rows };
}

export function createStarterWorkbook(category, projectName = "Project") {
  const spec = STARTER_SPECS[category] ?? DEFAULT_STARTER_SPEC;
  const sheetSpecs = spec.additionalSheet ? [spec, spec.additionalSheet] : [spec];
  return {
    fileName: `${sanitizeFilePart(projectName)}-${spec.fileSuffix}.xlsx`,
    importedAt: new Date().toISOString(),
    activeSheet: 0,
    sheets: sheetSpecs.map(createStarterSheet),
  };
}

function cloneSheet(sheet) {
  return {
    ...sheet,
    colWidths: Array.isArray(sheet?.colWidths) ? [...sheet.colWidths] : [],
    styles: sheet?.styles ? JSON.parse(JSON.stringify(sheet.styles)) : {},
    rowHeights: sheet?.rowHeights ? { ...sheet.rowHeights } : undefined,
    merges: Array.isArray(sheet?.merges) ? sheet.merges.map((m) => ({ ...m })) : undefined,
    rows: Array.isArray(sheet?.rows) ? sheet.rows.map((r) => (Array.isArray(r) ? [...r] : [])) : [[""]],
  };
}

export function extractTemplateWorkbook(workbook, { includeDataRows = false, blankRowCount = 8, category } = {}) {
  const sheets = (workbook?.sheets ?? []).map((s) => {
    const cloned = cloneSheet(s);
    if (includeDataRows) return cloned;

    const headerIndex = getRegisterHeaderIndex(cloned.rows, category);
    const headerRow = cloned.rows[headerIndex]?.length ? cloned.rows[headerIndex] : [""];
    const colCount = Math.max(1, headerRow.length);
    const blankRow = () => Array.from({ length: colCount }, () => "");
    const nextRows = [headerRow, ...Array.from({ length: blankRowCount }, blankRow)];

    const nextStyles = {};
    for (const [key, val] of Object.entries(cloned.styles ?? {})) {
      const [row, col] = key.split(",");
      if (Number(row) === headerIndex) nextStyles[`0,${col}`] = val;
    }

    const headerHeight = cloned.rowHeights?.[headerIndex];
    const nextMerges = Array.isArray(cloned.merges)
      ? cloned.merges.filter((m) => m && m.r1 === headerIndex && m.r2 === headerIndex)
        .map((m) => ({ ...m, r1: 0, r2: 0 }))
      : undefined;

    return {
      ...cloned,
      rows: nextRows,
      styles: nextStyles,
      rowHeights: headerHeight ? { 0: headerHeight } : undefined,
      ...(nextMerges?.length ? { merges: nextMerges } : { merges: undefined }),
    };
  });

  return {
    fileName: workbook?.fileName || "Register-Template.xlsx",
    activeSheet: Math.min(workbook?.activeSheet ?? 0, Math.max(0, sheets.length - 1)),
    sheets,
  };
}

export function instantiateTemplateWorkbook(template, projectName = "Project") {
  const wb = template?.workbook ?? { sheets: [] };
  const sheets = (wb.sheets ?? []).map(cloneSheet);
  const safeProj = sanitizeFilePart(projectName, "Project");
  const safeTpl = sanitizeFilePart(template?.name, "Register");
  return {
    fileName: `${safeProj}-${safeTpl}.xlsx`,
    importedAt: new Date().toISOString(),
    activeSheet: Math.min(wb.activeSheet ?? 0, Math.max(0, sheets.length - 1)),
    sheets,
  };
}

export const STATUS_PRESETS_BY_CATEGORY = {
  rfi: ["Open", "In review", "Answered", "Closed"],
  variations: ["Draft", "Submitted", "Under review", "Approved", "Rejected", "Withdrawn"],
  decisions: ["Pending", "In progress", "Pending approval", "Approved", "Completed", "Void"],
  "shop-drawings": ["Awaiting submission", "Under review", "Awaiting resubmission", "Returned – outcome TBC", "Closed"],
  risk: ["Open", "Mitigating", "Monitoring", "Closed"],
};

export const DEFAULT_STATUS_PRESETS = ["Open", "In progress", "Pending", "Approved", "Closed"];

const STATUS_HEADER_RE = /\b(status|state|stage)\b/i;

export function isStatusHeader(headerText) {
  return STATUS_HEADER_RE.test(String(headerText ?? "").trim());
}

export const SHOP_DRAWING_OUTCOMES = ["Approved", "Approved with Comments", "Revise & Resubmit", "Rejected"];

export function isShopDrawingOutcomeHeader(header) {
  return /^(latest|review)\s+outcome$/i.test(String(header ?? "").trim());
}

export function getRegisterHeaderIndex(rows = [], category) {
  if (category !== "shop-drawings") return 0;
  const index = rows.findIndex((row) => {
    if (!Array.isArray(row)) return false;
    const headers = row.map((value) => String(value ?? "").trim().toLowerCase());
    return headers.includes("ref") && headers.includes("package") && headers.includes("item")
      && headers.some((header) => isStatusHeader(header) || isShopDrawingOutcomeHeader(header));
  });
  return Math.max(0, index);
}

export function getShopDrawingSheetIndex(workbook) {
  const sheets = workbook?.sheets ?? [];
  const namedIndex = sheets.findIndex((sheet) => /^(sd|shop\s+drawing)\s+register$/i.test(sheet.name?.trim()));
  if (namedIndex >= 0) return namedIndex;
  const tableIndex = sheets.findIndex((sheet) => {
    const index = getRegisterHeaderIndex(sheet.rows, "shop-drawings");
    return sheet.rows?.[index]?.some(isStatusHeader);
  });
  return Math.max(0, tableIndex);
}

const GREEN_STATUS_RE = /^(approved(?: with comments)?|answered|completed|complete|done|resolved|low)$/i;
const AMBER_STATUS_RE = /^(open|in\s*progress|in\s*review|under\s*review|submitted|pending|pending\s*approval|awaiting(?: (?:re)?submission)?|mitigating|medium|revise & resubmit|(?:(?:re)?submission|review) due this week)$/i;
const RED_STATUS_RE = /^(?:overdue\b|(?:rejected|critical|high|blocked|escalated|off\s*track)$)/i;

export function getStatusPillStyle(rawStatus) {
  const s = String(rawStatus ?? "").trim();
  if (GREEN_STATUS_RE.test(s)) return { bg: "#EAF6DA", fg: "#4F7A1F", tone: "green" };
  if (RED_STATUS_RE.test(s)) return { bg: "#FDECEC", fg: "#C81E1E", tone: "red" };
  if (AMBER_STATUS_RE.test(s)) return { bg: "#FEF3E2", fg: "#B45309", tone: "amber" };
  return { bg: "#F3F4F6", fg: "#6B7280", tone: "gray" };
}

export function classifyStatusBucket(rawStatus) {
  const s = String(rawStatus ?? "").trim().toLowerCase();
  if (!s) return "open";
  if (/^(approved(?: with comments)?|answered|completed|complete|done|resolved)$/.test(s)) return "approved";
  if (/^(closed|withdrawn|void|cancelled|canceled)$/.test(s)) return "closed";
  if (/^(rejected|declined|denied)$/.test(s)) return "rejected";
  if (/^(draft|not\s*started)$/.test(s)) return "draft";
  return "open";
}

function parseSheetMoney(raw) {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/,/g, "").trim();
  if (!cleaned) return null;
  return parseMoneyInput(cleaned);
}

export function summarizeRegisterSheet(workbook, nowMs = Date.now(), category, sheetIndex = workbook?.activeSheet ?? 0) {
  const sheets = workbook?.sheets ?? [];
  if (!sheets.length) {
    return {
      hasSheet: false,
      sheetCount: 0,
      columnCount: 0,
      dataRowCount: 0,
      headers: [],
      previewRows: [],
      statusCol: -1,
      titleCol: -1,
      statusCounts: [],
      openCount: 0,
      approvedCount: 0,
      closedCount: 0,
      rejectedCount: 0,
      draftCount: 0,
      overdueCount: 0,
      approvedValue: 0,
      pendingValue: 0,
      firstOutstanding: "",
    };
  }

  const activeIdx = Math.min(sheetIndex, sheets.length - 1);
  const sheet = sheets[activeIdx] ?? sheets[0];
  const rows = Array.isArray(sheet?.rows) ? sheet.rows : [];
  const headerIndex = getRegisterHeaderIndex(rows, category);
  const rawHeaders = Array.isArray(rows[headerIndex]) ? rows[headerIndex] : [];
  const headerStrings = rawHeaders.map((h) => String(h ?? "").trim());
  const headers = headerStrings.filter(Boolean);
  const columnCount = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);

  const findCol = (re) => headerStrings.findIndex((h) => re.test(h));
  const statusCol = findRegisterStatusColumn(headerStrings, category);
  const dueCol = findCol(/\b(due|required|target|need\s*by)\b/i);
  const claimedCol = findCol(/\b(claimed|submitted|proposed)\b/i);
  const approvedAmtCol = headerStrings.findIndex((h) => /\bapproved\b/i.test(h) && !/\bdate\b/i.test(h));
  const refCol = findCol(/\b(ref|id|number|no\.?)\b|#/i);
  const titleCol = findCol(/\b(subject|question|description|decision|approval|item|title|name|summary)\b/i);

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const dataRows = [];
  const statusMap = new Map();
  let openCount = 0;
  let approvedCount = 0;
  let closedCount = 0;
  let rejectedCount = 0;
  let draftCount = 0;
  let overdueCount = 0;
  let approvedValue = 0;
  let pendingValue = 0;
  let firstOutstanding = "";

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    if (!r.some((cell) => String(cell ?? "").trim() !== "")) continue;
    dataRows.push(r);

    const rawStatus = statusCol >= 0 ? String(r[statusCol] ?? "").trim() : "";
    const bucket = classifyStatusBucket(rawStatus);

    if (rawStatus) {
      const key = rawStatus.toLowerCase();
      const prev = statusMap.get(key);
      if (prev) prev.count += 1;
      else statusMap.set(key, { label: rawStatus, count: 1, ...getStatusPillStyle(rawStatus) });
    }

    if (bucket === "approved") {
      approvedCount += 1;
      const amt = (approvedAmtCol >= 0 ? parseSheetMoney(r[approvedAmtCol]) : null)
        ?? (claimedCol >= 0 ? parseSheetMoney(r[claimedCol]) : null);
      if (amt !== null) approvedValue += amt;
    } else if (bucket === "closed") {
      closedCount += 1;
    } else if (bucket === "rejected") {
      rejectedCount += 1;
    } else if (bucket === "draft") {
      draftCount += 1;
    } else {
      openCount += 1;
      const claimed = claimedCol >= 0 ? parseSheetMoney(r[claimedCol]) : null;
      if (claimed !== null) pendingValue += claimed;

      if (!firstOutstanding) {
        const refVal = refCol >= 0 ? String(r[refCol] ?? "").trim() : "";
        const titleVal = titleCol >= 0
          ? String(r[titleCol] ?? "").trim()
          : String(r.find((c, idx) => idx !== refCol && String(c ?? "").trim() !== "") ?? "").trim();
        firstOutstanding = refVal && titleVal ? `${refVal}: ${titleVal}` : (titleVal || refVal || `Row ${i + 1}`);
      }

      if (dueCol >= 0) {
        const dueIso = parseSheetDateToISO(r[dueCol]);
        const dueMs = parseLocalDateStartMs(dueIso);
        if (dueMs !== null && dueMs < startOfToday) overdueCount += 1;
      }
    }
  }

  const statusCounts = [...statusMap.values()].sort((a, b) => b.count - a.count);

  return {
    hasSheet: true,
    sheetCount: sheets.length,
    columnCount,
    dataRowCount: dataRows.length,
    headers,
    previewRows: dataRows.slice(0, 3),
    statusCol,
    titleCol,
    statusCounts,
    openCount,
    approvedCount,
    closedCount,
    rejectedCount,
    draftCount,
    overdueCount,
    approvedValue,
    pendingValue,
    firstOutstanding,
  };
}

const PERSON_HEADER_RE = /\b(owner|assign(?:ed)?(?:\s*to)?|assignee|raised\s*by|responsible|action\s*by|source)\b/i;

export function isPersonHeader(headerText) {
  return PERSON_HEADER_RE.test(String(headerText ?? "").trim());
}

function parseSheetDateToISO(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoMatch) return s;
  const dmyMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, "0");
    const month = dmyMatch[2].padStart(2, "0");
    const year = dmyMatch[3];
    return `${year}-${month}-${day}`;
  }
  return null;
}

const SHEET_KIND_BY_CATEGORY = {
  rfi: { kind: "rfi", label: "RFI register" },
  variations: { kind: "variation", label: "variation register" },
  decisions: { kind: "approval", label: "decisions & approvals" },
  "shop-drawings": { kind: "shop-drawing", label: "shop drawing register" },
};

const CLOSED_SHEET_STATUS_RE = /^(answered|closed|approved(?: with comments)?|rejected|withdrawn|complete|completed|done)$/i;

function findRegisterStatusColumn(headers, category) {
  const statusCol = headers.findIndex(isStatusHeader);
  return statusCol < 0 && category === "shop-drawings" ? headers.findIndex(isShopDrawingOutcomeHeader) : statusCol;
}

export function extractSheetCalendarRows(workbook, { category, projectId, projectName, nowMs = Date.now() }) {
  const sheets = workbook?.sheets ?? [];
  if (!sheets.length) return [];
  const activeIdx = category === "shop-drawings"
    ? getShopDrawingSheetIndex(workbook)
    : Math.min(workbook?.activeSheet ?? 0, sheets.length - 1);
  const sheet = sheets[activeIdx] ?? sheets[0];
  const rows = Array.isArray(sheet?.rows) ? sheet.rows : [];
  if (rows.length < 2) return [];

  const headerIndex = getRegisterHeaderIndex(rows, category);
  const headers = (rows[headerIndex] ?? []).map((h) => String(h ?? "").trim());
  const findCol = (re) => headers.findIndex((h) => re.test(h));

  const assigneeCol = findCol(/\b(assigned\s*to|assignee|owner|responsible|action\s*by)\b/i);
  const dueCol = findCol(/\b(due|required|target|need\s*by)\b/i);
  const statusCol = findCol(/\b(status|state|stage)\b/i);
  const refCol = findCol(/\b(ref|id|number|no\.?)\b|#/i);
  const titleCol = findCol(/\b(subject|question|description|decision|approval|item|title|name|summary)\b/i);

  const meta = SHEET_KIND_BY_CATEGORY[category] ?? { kind: "rfi", label: "registers" };
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const items = [];

  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const hasAnyValue = row.some((c) => String(c ?? "").trim() !== "");
    if (!hasAnyValue) continue;

    const assigneeName = assigneeCol >= 0 ? String(row[assigneeCol] ?? "").trim() : "";
    const dueDate = dueCol >= 0 ? parseSheetDateToISO(row[dueCol]) : null;
    if (!assigneeName && !dueDate) continue;

    const refVal = refCol >= 0 ? String(row[refCol] ?? "").trim() : "";
    let titleVal = titleCol >= 0 ? String(row[titleCol] ?? "").trim() : "";
    if (!titleVal) {
      titleVal = row.find((cell, idx) => idx !== refCol && String(cell ?? "").trim() !== "") ?? "";
      titleVal = String(titleVal).trim();
    }
    const title = refVal && titleVal ? `${refVal}: ${titleVal}` : (titleVal || refVal || `Row ${r + 1}`);
    const statusLabel = statusCol >= 0 ? String(row[statusCol] ?? "").trim() : "";
    const closed = CLOSED_SHEET_STATUS_RE.test(statusLabel);
    const dueMs = parseLocalDateStartMs(dueDate);
    const overdue = !closed && dueMs !== null && dueMs < startOfToday;

    items.push({
      uid: `sheet:${category}:${projectId}:${r}`,
      id: `${category}-${r}`,
      kind: meta.kind,
      projectId,
      projectName: projectName || "Untitled project",
      title,
      dueDate,
      dueText: "",
      assigneeId: null,
      assigneeName,
      closed,
      urgency: overdue ? "high" : "medium",
      statusLabel: statusLabel || (closed ? "Closed" : "Open"),
      destination: { page: "registers", subPage: category, label: meta.label },
      raw: row,
    });
  }

  return items;
}
