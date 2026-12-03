// Report template schema, starter templates, draft initialization, and validation.

import { currentMonthLabel, extractDashboardSnapshot, draftFinancialStatus } from "./monthlyReportExport.js";

export const FIELD_TYPES = [
  { key: "text", label: "Short text", group: "Input fields", desc: "Single-line text input (e.g. Reporting Month, Prepared By)" },
  { key: "textarea", label: "Paragraph", group: "Input fields", desc: "Multi-line text block (e.g. Executive Summary, Financial Status)" },
  { key: "bullets", label: "Bullet list", group: "Input fields", desc: "One bullet per line (e.g. Key Highlights, Progress updates)" },
  { key: "images", label: "Photos / Images", group: "Input fields", desc: "Upload one or more images with auto-numbered Figure captions" },
  { key: "auto_milestones", label: "Milestones tables (Auto)", group: "Auto-filled from dashboard", desc: "Achieved & Forecast milestone tables pulled from the project" },
  { key: "auto_risks", label: "Key Risks table (Auto)", group: "Auto-filled from dashboard", desc: "Top 5 risks table pulled from Key risks / issues" },
  { key: "auto_approvals", label: "Approvals & Certification (Auto)", group: "Auto-filled from dashboard", desc: "Completed & Underway approvals pulled from the project" },
  { key: "auto_actions", label: "Next Period Focus (Auto)", group: "Auto-filled from dashboard", desc: "Bullet list pulled from open Actions" },
];

export function isAutoField(type) {
  return typeof type === "string" && type.startsWith("auto_");
}

export function createDefaultTemplates() {
  return [
    {
      id: "tpl-monthly-status",
      name: "Monthly Project Status Report",
      description: "Client-ready monthly status report with highlights, site photos, progress, milestones, financial status, top 5 risks, and approvals.",
      headerTitle: "Monthly Project Status Report - {{project}}",
      builtIn: true,
      fields: [
        {
          id: "f-month",
          type: "text",
          label: "Reporting Period",
          placeholder: "e.g. November 2026",
          defaultValue: "{{month}}",
          required: true,
        },
        {
          id: "f-hero",
          type: "images",
          label: "Cover Image",
          placeholder: "Upload cover render or aerial site photo",
          defaultValue: "",
          required: false,
          maxImages: 1,
          hideCaption: true,
        },
        {
          id: "f-highlights",
          type: "bullets",
          label: "Project Snapshot & Key Highlights",
          placeholder: "One key highlight per line…",
          defaultValue: "",
          required: true,
        },
        {
          id: "f-photos",
          type: "images",
          label: "Site Images",
          placeholder: "Drop progress photos here",
          defaultValue: "",
          required: false,
        },
        {
          id: "f-construction",
          type: "bullets",
          label: "Project Progress — Construction & Delivery",
          placeholder: "One progress update per line…",
          defaultValue: "",
          required: false,
        },
        {
          id: "f-stakeholder",
          type: "bullets",
          label: "Project Progress — Stakeholder Engagement",
          placeholder: "Meetings, workshops, community updates (one per line)…",
          defaultValue: "",
          required: false,
        },
        {
          id: "f-milestones",
          type: "auto_milestones",
          label: "Milestones / Activities",
          required: false,
        },
        {
          id: "f-financial",
          type: "textarea",
          label: "Financial Status",
          placeholder: "Executive financial summary…",
          defaultValue: "{{financial}}",
          required: false,
        },
        {
          id: "f-risks",
          type: "auto_risks",
          label: "Key Risk & Focus Areas",
          required: false,
        },
        {
          id: "f-approvals",
          type: "auto_approvals",
          label: "Approvals / Certification",
          required: false,
        },
        {
          id: "f-next",
          type: "auto_actions",
          label: "Next Reporting Period Focus",
          required: false,
        },
      ],
    },
  ];
}

export function createBlankTemplate() {
  return {
    id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
    name: "",
    description: "",
    headerTitle: "{{template}} - {{project}}",
    builtIn: false,
    fields: [
      {
        id: `f-${crypto.randomUUID().slice(0, 8)}`,
        type: "text",
        label: "Reporting Period",
        placeholder: "e.g. December 2026",
        defaultValue: "{{month}}",
        required: true,
      },
      {
        id: `f-${crypto.randomUUID().slice(0, 8)}`,
        type: "textarea",
        label: "Executive Summary",
        placeholder: "Enter summary…",
        defaultValue: "",
        required: true,
      },
    ],
  };
}

export function resolveTokens(str, { projectName, templateName, month } = {}) {
  return String(str ?? "")
    .replace(/\{\{project\}\}/gi, projectName || "Project")
    .replace(/\{\{template\}\}/gi, templateName || "Report")
    .replace(/\{\{month\}\}/gi, month || currentMonthLabel());
}

/** Build initial field values for a template, resolving {{month}}/{{financial}} defaults and auto-filling dashboard blocks. */
export function buildInitialDraft(template, project) {
  const snap = extractDashboardSnapshot(project);
  const month = currentMonthLabel();
  const values = {};
  for (const field of template?.fields ?? []) {
    if (field.type === "images") {
      values[field.id] = [];
    } else if (field.type === "auto_milestones") {
      values[field.id] = {
        achieved: snap.achievedMilestones,
        forecast: snap.forecastMilestones,
      };
    } else if (field.type === "auto_risks") {
      values[field.id] = snap.topRisks;
    } else if (field.type === "auto_approvals") {
      values[field.id] = {
        completed: snap.approvalsCompleted.join("\n"),
        underway: snap.approvalsUnderway.join("\n"),
      };
    } else if (field.type === "auto_actions") {
      values[field.id] = snap.nextPeriodFocus.join("\n");
    } else {
      let def = field.defaultValue ?? "";
      if (def.includes("{{month}}")) def = def.replace(/\{\{month\}\}/gi, month);
      if (def.includes("{{financial}}")) def = def.replace(/\{\{financial\}\}/gi, draftFinancialStatus(project));
      if (def.includes("{{project}}")) def = def.replace(/\{\{project\}\}/gi, project?.name || "");
      values[field.id] = def;
    }
  }
  return values;
}

/** Validate required fields on a template draft. Returns array of missing { id, label }. */
export function validateDraft(template, values) {
  const missing = [];
  for (const field of template?.fields ?? []) {
    if (!field.required) continue;
    const val = values?.[field.id];
    if (field.type === "images") {
      if (!Array.isArray(val) || val.length === 0) missing.push({ id: field.id, label: field.label });
    } else if (field.type === "auto_risks") {
      if (!Array.isArray(val) || val.filter((r) => (r.description || "").trim()).length === 0) {
        missing.push({ id: field.id, label: field.label });
      }
    } else if (field.type === "auto_milestones") {
      const hasAny = (val?.achieved?.length ?? 0) > 0 || (val?.forecast?.length ?? 0) > 0;
      if (!hasAny) missing.push({ id: field.id, label: field.label });
    } else if (field.type === "auto_approvals") {
      const hasAny = (val?.completed || "").trim() || (val?.underway || "").trim();
      if (!hasAny) missing.push({ id: field.id, label: field.label });
    } else {
      if (!String(val ?? "").trim()) missing.push({ id: field.id, label: field.label });
    }
  }
  return missing;
}
