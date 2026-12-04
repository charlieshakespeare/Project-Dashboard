// Generic, template-driven reports — the engine behind client templates
// imported from .docx (see docxTemplateImport.js). A template is an ordered list
// of sections; a report's content holds one value per section id. Pure
// functions only; tested in src/__tests__/templateModel.test.js.
//
// Reuses the PSR's dashboard prefills (psrModel.js) so an imported template
// gets the same "least input" behaviour: carry forward what rarely changes,
// refresh what the dashboard knows, clear the month-specific narrative.

import {
  makeId, lines, sentence, periodLabel, shiftPeriod,
  dashboardAchieved, dashboardForecast, dashboardRisks, dashboardApprovals, dashboardNextFocus,
  narrativeSuggestions, defaultFinancialText, defaultProjectTitle,
} from "./psrModel.js";

export const TEMPLATE_REPORT_PREFIX = "tpl:";
export const templateReportType = (templateId) => `${TEMPLATE_REPORT_PREFIX}${templateId}`;

export const SECTION_KINDS = {
  title: { label: "Report title" },
  cover: { label: "Cover image" },
  heading: { label: "Group heading" },
  bullets: { label: "Bullet list" },
  text: { label: "Paragraphs" },
  photos: { label: "Site photos" },
  image: { label: "Single image" },
  table: { label: "Table" },
  page_break: { label: "Page break" },
};

/** Where a section's content comes from each month. */
export const SOURCES = {
  none: { label: "Typed each month", kinds: ["bullets", "text", "table"] },
  suggest: { label: "Typed, with dashboard suggestions", kinds: ["bullets", "text"] },
  next_focus: { label: "Open actions (most urgent first)", kinds: ["bullets"] },
  approvals_completed: { label: "Approvals granted", kinds: ["bullets"] },
  approvals_underway: { label: "Approvals in progress", kinds: ["bullets"] },
  financial: { label: "Financial status wording", kinds: ["text"] },
  milestones_achieved: { label: "Milestones achieved last month", kinds: ["table"] },
  milestones_forecast: { label: "Milestones due this month", kinds: ["table"] },
  risks: { label: "Key risks", kinds: ["table"] },
};

/** The same monthly choices are available to reviewers and AI import. */
export const MONTHLY_OPTIONS = {
  bullets: [
    ["none|false", "Empty"],
    ["suggest|false", "Empty, with suggestions"],
    ["none|true", "Last month's content"],
    ["next_focus|false", "Open actions"],
    ["approvals_completed|false", "Approvals granted"],
    ["approvals_underway|false", "Approvals in progress"],
  ],
  text: [
    ["none|false", "Empty"],
    ["none|true", "Last month's content"],
    ["financial|true", "Standard financial wording"],
  ],
  table: [
    ["none|false", "Empty"],
    ["none|true", "Last month's content"],
    ["milestones_achieved|false", "Milestones done last month"],
    ["milestones_forecast|false", "Milestones due this month"],
    ["risks|true", "Key risks, then last month's"],
  ],
  image: [
    ["none|true", "Last month's content"],
    ["none|false", "Empty"],
  ],
};

export function monthlyOption(section) {
  const options = MONTHLY_OPTIONS[section.kind] ?? [];
  const source = section.source ?? "none";
  const exact = `${source}|${section.carry !== false}`;
  if (options.some(([option]) => option === exact)) return exact;
  return options.find(([option]) => option.startsWith(`${source}|`))?.[0] ?? options[0]?.[0];
}

/* ---------- table column ↔ dashboard field mapping ---------- */

const FIELD_PATTERNS = [
  ["no", /^(no\.?|#|number|ref\.?|item no\.?)$/i],
  ["residual", /residual/i],
  ["acceptable", /accept/i],
  ["controls", /control|mitigat|treatment|response/i],
  ["rating", /rating|inherent|initial|level|score/i],
  ["description", /risk|description|issue/i],
  ["start", /start/i],
  ["status", /status|complet|comment|progress|outcome/i],
  ["date", /date|forecast|due|when|timing/i],
  ["milestone", /milestone|activit|item|task|deliverable|description|name/i],
];

export const SOURCE_FIELDS = {
  milestones_achieved: ["milestone", "start", "status"],
  milestones_forecast: ["milestone", "date"],
  risks: ["no", "description", "rating", "controls", "residual", "acceptable"],
};

/** For each column header, the dashboard field it shows (or null). */
export function columnFields(columns, source) {
  const allowed = new Set(SOURCE_FIELDS[source] ?? []);
  const used = new Set();
  return columns.map((col) => {
    for (const [field, re] of FIELD_PATTERNS) {
      if (allowed.has(field) && !used.has(field) && re.test(String(col ?? "").trim())) {
        used.add(field);
        return field;
      }
    }
    return null;
  });
}

function sourceObjects(source, project, period) {
  if (source === "milestones_achieved") return dashboardAchieved(project, period);
  if (source === "milestones_forecast") return dashboardForecast(project, period);
  if (source === "risks") return dashboardRisks(project);
  return [];
}

function objectToRow(obj, fields, index) {
  const row = { id: makeId("row") };
  if (obj.source) row.source = obj.source;
  fields.forEach((f, i) => {
    const map = { no: String(index + 1), controls: obj.controls, residual: obj.residual, date: obj.date };
    row[`c${i}`] = f == null ? "" : String((f in map && map[f] != null ? map[f] : obj[f]) ?? "");
  });
  return row;
}

export function tableRowsFromSource(section, project, period) {
  const fields = columnFields(section.columns ?? [], section.source);
  return sourceObjects(section.source, project, period).map((o, i) => objectToRow(o, fields, i));
}

export function emptyTableRow(section) {
  const row = { id: makeId("row") };
  (section.columns ?? []).forEach((_, i) => { row[`c${i}`] = ""; });
  return row;
}

export function rowCells(row, columns) {
  return (columns ?? []).map((_, i) => String(row?.[`c${i}`] ?? ""));
}

function cellOf(row, section, field) {
  const idx = columnFields(section.columns ?? [], section.source).indexOf(field);
  return idx < 0 ? "" : String(row?.[`c${idx}`] ?? "");
}

/* ---------- title ---------- */

export function renderTitle(template, content, period) {
  return String(template?.title?.pattern ?? "{{projectTitle}} {{month}}")
    .replace(/\{\{projectTitle\}\}/g, content?.projectTitle ?? "")
    .replace(/\{\{month\}\}/g, periodLabel(period))
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- creating / rolling content ---------- */

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function defaultValue(sec, project, period) {
  switch (sec.kind) {
    case "cover": return { image: null };
    case "image": return { image: null, caption: sec.caption ?? "", intro: sec.intro ?? "" };
    case "photos": return { intro: sec.intro ?? "", perRow: sec.perRow ?? 2, items: [] };
    case "bullets": {
      let text = "";
      if (sec.source === "next_focus") text = dashboardNextFocus(project, period).join("\n");
      else if (sec.source === "approvals_completed") text = dashboardApprovals(project).completed.join("\n");
      else if (sec.source === "approvals_underway") text = dashboardApprovals(project).underway.join("\n");
      return { intro: sec.intro ?? "", text };
    }
    case "text": return { text: sec.source === "financial" ? defaultFinancialText(project) : "" };
    case "table": return { intro: sec.intro ?? "", note: sec.note ?? "", rows: sec.source && sec.source !== "none" ? tableRowsFromSource(sec, project, period) : [] };
    default: return null;
  }
}

/** A brand-new report with no previous month to carry from. */
export function createTemplateContent(template, project, period) {
  const values = {};
  for (const sec of template.sections) {
    const v = defaultValue(sec, project, period);
    if (v) values[sec.id] = v;
  }
  return {
    v: 2,
    templateId: template.id,
    projectTitle: template.title?.projectTitle || defaultProjectTitle(project?.name),
    values,
    carriedFrom: null,
  };
}

/** Next month's content from the previous report (or from the imported seed). */
export function rollTemplateContent(prev, template, project, period, prevPeriod = null) {
  const pv = prev?.values ?? {};
  const prevYear = prevPeriod ? prevPeriod.slice(0, 4) : null;
  const year = period.slice(0, 4);
  const bumpYear = (s) => (prevYear && prevYear !== year ? String(s ?? "").replace(new RegExp(`\\b${prevYear}\\b`, "g"), year) : String(s ?? ""));

  const forecastSec = template.sections.find((s) => s.kind === "table" && s.source === "milestones_forecast");
  const lastForecast = forecastSec ? (pv[forecastSec.id]?.rows ?? []).map((r) => cellOf(r, forecastSec, "milestone")).filter((m) => m.trim()) : [];
  const completedSec = template.sections.find((s) => s.source === "approvals_completed");
  const prevCompleted = new Set(lines(completedSec ? pv[completedSec.id]?.text : "").map(norm));
  const focusSec = template.sections.find((s) => s.source === "next_focus");

  const values = {};
  for (const sec of template.sections) {
    const old = pv[sec.id];
    const fresh = defaultValue(sec, project, period);
    if (!fresh) continue;
    const carry = sec.carry !== false;
    switch (sec.kind) {
      case "cover":
        values[sec.id] = { image: carry ? old?.image ?? null : null };
        break;
      case "image":
        values[sec.id] = carry && old ? { ...old, intro: bumpYear(old.intro) } : fresh;
        break;
      case "photos":
        values[sec.id] = { intro: bumpYear(old?.intro ?? fresh.intro), perRow: old?.perRow ?? fresh.perRow, items: [] };
        break;
      case "bullets": {
        const intro = bumpYear(old?.intro ?? fresh.intro);
        if (sec.source === "next_focus") values[sec.id] = { intro, text: fresh.text };
        else if (sec.source === "approvals_completed") {
          values[sec.id] = { intro, text: dashboardApprovals(project).completed.filter((a) => !prevCompleted.has(norm(a))).join("\n") };
        } else if (sec.source === "approvals_underway") {
          values[sec.id] = { intro, text: fresh.text || old?.text || "" };
        } else values[sec.id] = { intro, text: carry ? old?.text ?? "" : "" };
        break;
      }
      case "text":
        values[sec.id] = { text: sec.source === "financial" ? (old?.text?.trim() ? old.text : fresh.text) : carry ? bumpYear(old?.text) : "" };
        break;
      case "table": {
        const base = { intro: bumpYear(old?.intro ?? fresh.intro), note: old?.note ?? fresh.note };
        if (sec.source === "risks") {
          values[sec.id] = { ...base, rows: (old?.rows?.length ? old.rows : fresh.rows).map((r) => ({ ...r })) };
        } else if (sec.source === "milestones_achieved") {
          const rows = [...fresh.rows];
          const have = new Set(rows.map((r) => norm(cellOf(r, sec, "milestone"))));
          const fields = columnFields(sec.columns ?? [], sec.source);
          for (const m of lastForecast) {
            if (have.has(norm(m))) continue;
            have.add(norm(m));
            rows.push(objectToRow({ milestone: m, start: "", status: "", source: "Last month's forecast — confirm status" }, fields, rows.length));
          }
          values[sec.id] = { ...base, rows };
        } else if (sec.source === "milestones_forecast") {
          values[sec.id] = { ...base, rows: fresh.rows };
        } else {
          values[sec.id] = { ...base, rows: carry ? (old?.rows ?? []).map((r) => ({ ...r })) : [] };
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    v: 2,
    templateId: template.id,
    projectTitle: prev?.projectTitle ?? template.title?.projectTitle ?? defaultProjectTitle(project?.name),
    values,
    carriedFrom: {
      period: prevPeriod,
      nextFocus: focusSec ? pv[focusSec.id]?.text ?? "" : "",
      approvalsCompleted: completedSec ? pv[completedSec.id]?.text ?? "" : "",
    },
  };
}

/** First report for a project: roll from the template's imported sample when it
 *  has one (so carried sections start from the client's last real report). */
export function startTemplateReport(template, project, period, prev = null) {
  if (prev) return rollTemplateContent(prev.content, template, project, period, prev.period);
  if (template.seed) {
    const seed = { ...template.seed, projectTitle: template.seed.projectTitle };
    // The sample belongs to whichever project it was imported from — only reuse its
    // project-specific text (title, images, narrative) on that same project.
    const sameProject = template.sourceProjectId && template.sourceProjectId === project?.id;
    if (sameProject) return rollTemplateContent(seed, template, project, period, shiftPeriod(period, -1));
    const blank = createTemplateContent(template, project, period);
    // Other projects still inherit the boilerplate intros/notes from the sample.
    for (const sec of template.sections) {
      const sv = template.seed.values?.[sec.id];
      const bv = blank.values[sec.id];
      if (!sv || !bv) continue;
      if ("intro" in bv && sv.intro) bv.intro = sv.intro;
      if ("note" in bv && sv.note) bv.note = sv.note;
      if (sec.kind === "photos" && sv.perRow) bv.perRow = sv.perRow;
      if (sec.kind === "text" && sec.source === "financial") continue;
    }
    return blank;
  }
  return createTemplateContent(template, project, period);
}

export function templateSuggestions(template, project, period, content) {
  return narrativeSuggestions(project, period, content);
}

/* ---------- figures, checklist, images ---------- */

export function templateFigureNumbers(template, content) {
  const map = {};
  let n = 1;
  for (const sec of template.sections) {
    const v = content.values?.[sec.id];
    if (sec.kind === "photos") for (const p of v?.items ?? []) if (p.image) map[p.id] = n++;
    if (sec.kind === "image" && v?.image) map[sec.id] = n++;
  }
  return map;
}

export function templateChecklist(template, content) {
  const out = [];
  for (const sec of template.sections) {
    const v = content.values?.[sec.id];
    const label = sec.heading || SECTION_KINDS[sec.kind]?.label;
    const secId = sec.id;
    if (sec.kind === "cover") out.push({ secId, label: "Cover image", done: Boolean(v?.image) });
    else if (sec.kind === "image") out.push({ secId, label: label || "Image", done: Boolean(v?.image) });
    else if (sec.kind === "photos") out.push({ secId, label: label || "Photos", done: (v?.items ?? []).some((p) => p.image) });
    else if (sec.kind === "bullets" || sec.kind === "text") out.push({ secId, label, done: lines(v?.text).length > 0 });
    else if (sec.kind === "table") out.push({ secId, label, done: (v?.rows ?? []).some((r) => rowCells(r, sec.columns).some((c) => c.trim())) });
  }
  return out;
}

export function templateImagePaths(template, content) {
  const out = [];
  for (const sec of template.sections) {
    const v = content.values?.[sec.id];
    if ((sec.kind === "cover" || sec.kind === "image") && v?.image?.path) out.push(v.image.path);
    if (sec.kind === "photos") for (const p of v?.items ?? []) if (p.image?.path) out.push(p.image.path);
  }
  return out;
}

/** A blank section to add in the template builder. */
export function newSection(kind) {
  const base = { id: makeId("sec"), kind, heading: "", level: 1, source: "none", carry: kind !== "bullets", exemplar: null };
  if (kind === "table") return { ...base, heading: "New table", columns: ["Item", "Status"], carry: true };
  if (kind === "bullets") return { ...base, heading: "New section", carry: false };
  if (kind === "text") return { ...base, heading: "New section" };
  if (kind === "photos") return { ...base, heading: "Site Images", perRow: 2, carry: false };
  if (kind === "image") return { ...base, caption: "" };
  if (kind === "heading") return { ...base, heading: "New heading" };
  return base;
}

export { sentence };
