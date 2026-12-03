// Project Status Report (PSR) — content model, dashboard prefills and the
// month-to-month roll-forward. Pure functions only (no React, no Supabase), so
// everything here is unit-tested in src/__tests__/psrModel.test.js.
//
// The aim is "least input": a new month's report starts from last month's
// report (everything that rarely changes is carried forward) plus whatever the
// dashboard already knows (milestones, approvals, risks, open actions). What's
// left for the user is the genuinely new narrative: highlights, progress,
// stakeholder notes and this month's photos.
//
// Reporting period convention (matches the WDRC PSRs): the "November 2026"
// report covers activity during October 2026 ("achieved this period") and
// forecasts November 2026 ("upcoming reporting period").

export const PSR_TYPE = "psr";

/** Visual/stationery settings per client. Only WDRC exists today; a new client
 *  is a new entry here plus its header/footer images in src/assets/. */
export const PSR_TEMPLATES = {
  wdrc: {
    key: "wdrc",
    label: "Western Downs Regional Council",
    font: "Univers Condensed Light",
    cssFont: "'Univers Condensed Light', 'Univers LT Std 47 Cn Lt', 'Arial Narrow', Arial, sans-serif",
    tableHeaderFill: "546421",
    captionColor: "0E2841",
    titlePrefix: "Monthly Project Status Report",
  },
};

export const RISK_RATINGS = ["Extreme", "High", "Medium", "Low"];

export function makeId(prefix = "id") {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ---------- period helpers (period = "YYYY-MM-01") ---------- */

export function periodFromDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}
function periodParts(period) {
  const m = /^(\d{4})-(\d{2})/.exec(period ?? "");
  if (!m) throw new Error(`Bad period: ${period}`);
  return { y: Number(m[1]), m: Number(m[2]) - 1 };
}
export function shiftPeriod(period, months) {
  const { y, m } = periodParts(period);
  return periodFromDate(new Date(y, m + months, 1));
}
export function periodLabel(period) {
  const { y, m } = periodParts(period);
  return new Date(y, m, 1).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
}
/** The month whose activity a report describes — the month before the report month. */
export function activityPeriod(period) {
  return shiftPeriod(period, -1);
}
function periodYear(period) {
  return periodParts(period).y;
}
function inPeriod(isoDate, period) {
  return typeof isoDate === "string" && isoDate.slice(0, 7) === period.slice(0, 7);
}
function isIsoDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s);
}

/* ---------- text helpers ---------- */

export function lines(text) {
  return String(text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}
function norm(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
/** Capitalise and end with a full stop, as every bullet in the PSRs does. */
export function sentence(text) {
  const t = String(text ?? "").trim();
  if (!t) return "";
  const cap = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(cap) ? cap : `${cap}.`;
}
function uniqueLines(list) {
  const seen = new Set();
  return list.filter((l) => {
    const k = norm(l);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function defaultProjectTitle(projectName) {
  const n = String(projectName ?? "").trim() || "Project";
  return /\bproject$/i.test(n) ? n : `${n} Project`;
}

export function reportTitle(content, period, template = PSR_TEMPLATES.wdrc) {
  return `${template.titlePrefix} - ${content.projectTitle} ${periodLabel(period)}`;
}

function riskIntro(year) {
  return `The project team continues to hold risk workshops monthly in line with the reporting calendar that has been approved for the project throughout ${year}.\n\nThe top 5 risks from the risk workshop are as follows:`;
}

/* ---------- dashboard prefills ---------- */

const URGENCY_RANK = { critical: 3, high: 2, medium: 1, low: 0 };

/** Milestones marked Completed (code C) whose date falls in the activity month. */
export function dashboardAchieved(project, period) {
  const act = activityPeriod(period);
  return (project?.milestones ?? [])
    .filter((m) => m.code === "C" && (m.name ?? "").trim() && inPeriod(m.date, act))
    .map((m) => ({
      id: makeId("ach"),
      milestone: m.name.trim(),
      start: "",
      status: `Completed during ${periodLabel(act)}.`,
      source: "Dashboard milestone",
    }));
}

/** Incomplete milestones dated from the start of the activity month to the end
 *  of the report month (so overdue items from last month still show). */
export function dashboardForecast(project, period) {
  const act = activityPeriod(period);
  return (project?.milestones ?? [])
    .filter((m) => m.code !== "C" && m.code !== "V" && (m.name ?? "").trim() && isIsoDate(m.date)
      && m.date.slice(0, 7) >= act.slice(0, 7) && m.date.slice(0, 7) <= period.slice(0, 7))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m) => ({
      id: makeId("fc"),
      milestone: m.name.trim(),
      date: periodLabel(periodFromDate(new Date(m.date.slice(0, 10) + "T00:00:00"))),
      source: "Dashboard milestone",
    }));
}

/** Top 5 key risks from the project's Risks page. The dashboard doesn't record
 *  ratings, so these start at the values most PSR rows use (High → Medium, Yes). */
export function dashboardRisks(project) {
  return (project?.keyRisks ?? [])
    .filter((r) => (r.item ?? "").trim())
    .slice(0, 5)
    .map((r) => ({
      id: makeId("risk"),
      description: sentence(r.item),
      rating: "High",
      controls: sentence(r.treatment ?? ""),
      residual: "Medium",
      acceptable: "Yes",
    }));
}

export function dashboardApprovals(project) {
  const list = project?.approvals ?? [];
  return {
    completed: list.filter((a) => a.status === "approved" && (a.name ?? "").trim()).map((a) => sentence(a.name)),
    underway: list.filter((a) => a.status === "in_progress" && (a.name ?? "").trim()).map((a) => sentence(a.name)),
  };
}

/** Open actions worth listing as next month's focus: anything due by the end of
 *  the report month (incl. overdue) or marked high/critical, most urgent first. */
export function dashboardNextFocus(project, period, limit = 8) {
  const end = shiftPeriod(period, 1); // first day of the following month
  return (project?.actions ?? [])
    .filter((a) => !a.closed && (a.text ?? "").trim())
    .filter((a) => (isIsoDate(a.dueDate) && a.dueDate < end) || (URGENCY_RANK[a.urgency] ?? 1) >= 2)
    .sort((a, b) => {
      const u = (URGENCY_RANK[b.urgency] ?? 1) - (URGENCY_RANK[a.urgency] ?? 1);
      if (u) return u;
      return (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
    })
    .slice(0, limit)
    .map((a) => sentence(a.text));
}

/** One-click suggestions for the narrative sections (highlights, progress). */
export function narrativeSuggestions(project, period, content) {
  const out = [];
  for (const m of dashboardAchieved(project, period)) {
    out.push({ id: makeId("sg"), text: sentence(`${m.milestone} was completed`), source: "Milestone completed" });
  }
  const prevApproved = new Set(lines(content?.carriedFrom?.approvalsCompleted ?? "").map(norm));
  for (const a of dashboardApprovals(project).completed) {
    if (!prevApproved.has(norm(a))) out.push({ id: makeId("sg"), text: sentence(`${a.replace(/\.$/, "")} was approved`), source: "Approval granted" });
  }
  for (const l of lines(content?.carriedFrom?.nextFocus ?? "")) {
    out.push({ id: makeId("sg"), text: l, source: "Last month's focus" });
  }
  for (const a of (project?.actions ?? []).filter((x) => x.closed && (x.text ?? "").trim())) {
    out.push({ id: makeId("sg"), text: sentence(a.text), source: "Closed action" });
  }
  const seen = new Set();
  return out.filter((s) => {
    const k = norm(s.text);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ---------- creating and rolling reports ---------- */

export function createInitialPsr(project, period, templateKey = "wdrc") {
  const projectTitle = defaultProjectTitle(project?.name);
  const approvals = dashboardApprovals(project);
  return {
    v: 1,
    template: templateKey,
    projectTitle,
    cover: { image: null },
    highlights: "",
    photos: { intro: `The images below show progress across the ${projectTitle.replace(/ Project$/, "")} site.`, perRow: 2, items: [] },
    siteMap: { enabled: false, intro: `The below image shows a site plan for the ${projectTitle}. The following zones correspond to:`, zones: "", image: null, caption: `${projectTitle} site plan.` },
    progress: [{ id: makeId("prog"), heading: "Construction & Delivery", text: "" }],
    stakeholder: "",
    achieved: dashboardAchieved(project, period),
    forecast: dashboardForecast(project, period),
    financial: { enabled: true, text: defaultFinancialText(project) },
    risks: { intro: riskIntro(periodYear(period)), rows: dashboardRisks(project), note: "" },
    approvals: { completed: approvals.completed.join("\n"), underway: approvals.underway.join("\n") },
    nextFocus: dashboardNextFocus(project, period).join("\n"),
    pageBreakBeforeRisks: false,
    carriedFrom: null,
  };
}

/** Next month's report: keep what rarely changes, clear the monthly narrative,
 *  roll last month's forecast into "achieved" candidates, refresh from the dashboard. */
export function rollPsr(prev, project, period, prevPeriod = null) {
  const prevYear = String(prev?.risks?.intro ?? "").match(/\b(20\d{2})\b/)?.[1];
  const year = String(periodYear(period));
  const dash = dashboardApprovals(project);
  const prevCompleted = new Set(lines(prev?.approvals?.completed).map(norm));

  const achieved = dashboardAchieved(project, period);
  const have = new Set(achieved.map((a) => norm(a.milestone)));
  for (const f of prev?.forecast ?? []) {
    if (!f.milestone?.trim() || have.has(norm(f.milestone))) continue;
    have.add(norm(f.milestone));
    achieved.push({ id: makeId("ach"), milestone: f.milestone.trim(), start: "", status: "", source: "Last month's forecast — confirm status" });
  }

  return {
    ...prev,
    projectTitle: prev?.projectTitle?.trim() ? prev.projectTitle : defaultProjectTitle(project?.name),
    v: 1,
    cover: { ...(prev?.cover ?? { image: null }) },
    highlights: "",
    photos: { ...(prev?.photos ?? {}), items: [] },
    siteMap: { ...(prev?.siteMap ?? {}) },
    progress: (prev?.progress ?? []).map((p) => ({ ...p, text: "" })),
    stakeholder: "",
    achieved,
    forecast: dashboardForecast(project, period),
    financial: { ...(prev?.financial ?? { enabled: true, text: "" }) },
    risks: {
      ...(prev?.risks ?? {}),
      intro: prevYear && prevYear !== year ? String(prev.risks.intro).replaceAll(prevYear, year) : (prev?.risks?.intro ?? riskIntro(year)),
      rows: (prev?.risks?.rows?.length ? prev.risks.rows : dashboardRisks(project)).map((r) => ({ ...r })),
    },
    approvals: {
      completed: dash.completed.filter((a) => !prevCompleted.has(norm(a))).join("\n"),
      underway: (dash.underway.length ? dash.underway : lines(prev?.approvals?.underway)).join("\n"),
    },
    nextFocus: dashboardNextFocus(project, period).join("\n"),
    carriedFrom: {
      period: prevPeriod,
      nextFocus: prev?.nextFocus ?? "",
      highlights: prev?.highlights ?? "",
      approvalsCompleted: prev?.approvals?.completed ?? "",
    },
  };
}

export function defaultFinancialText(project) {
  const health = project?.budgetHealth ?? "green";
  if (health === "red") {
    return "Budget pressures have been identified and are under active review by the project team. Cost mitigation options and contingency impacts are being assessed with Council to bring expenditure back in line with the approved budget.";
  }
  if (health === "amber") {
    return "The project budget is being closely monitored, with potential cost pressures and pending variations currently under review. Ongoing tracking of construction activities and contingency provisions continues to maintain alignment with the approved budget.";
  }
  return "The project remains financially on track, with sufficient contingency still available. Ongoing monitoring of all construction activities and cost items is being undertaken by the project team to ensure expenditure remains aligned with the approved budget.";
}

/* ---------- figures & completeness ---------- */

/** Figure numbers run in document order: site photos, then the site map. */
export function figureNumbers(content) {
  const map = {};
  let n = 1;
  for (const p of content?.photos?.items ?? []) if (p.image) map[p.id] = n++;
  if (content?.siteMap?.enabled && content.siteMap.image) map.siteMap = n++;
  return map;
}

/** Non-blocking checklist shown before issuing. */
export function psrChecklist(content) {
  const items = [
    ["Cover image", Boolean(content?.cover?.image)],
    ["Key highlights", lines(content?.highlights).length > 0],
    ["Site photos", (content?.photos?.items ?? []).some((p) => p.image)],
    ["Project progress", (content?.progress ?? []).some((p) => lines(p.text).length > 0)],
    ["Milestones achieved", (content?.achieved ?? []).some((r) => r.milestone?.trim() && r.status?.trim())],
    ["Forecast milestones", (content?.forecast ?? []).some((r) => r.milestone?.trim())],
    ["Key risks", (content?.risks?.rows ?? []).some((r) => r.description?.trim())],
    ["Next period focus", lines(content?.nextFocus).length > 0],
  ];
  if (content?.siteMap?.enabled) items.splice(3, 0, ["Site map image", Boolean(content.siteMap.image)]);
  if (content?.financial?.enabled) items.splice(-2, 0, ["Financial status", Boolean(content.financial.text?.trim())]);
  return items.map(([label, done]) => ({ label, done }));
}

/** Every storage path an export needs to fetch. */
export function imagePaths(content) {
  const out = [];
  if (content?.cover?.image?.path) out.push(content.cover.image.path);
  for (const p of content?.photos?.items ?? []) if (p.image?.path) out.push(p.image.path);
  if (content?.siteMap?.enabled && content.siteMap.image?.path) out.push(content.siteMap.image.path);
  return out;
}
