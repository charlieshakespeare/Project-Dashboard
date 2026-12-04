import { useState, useRef, useMemo } from "react";
import {
  FileText, Plus, Pencil, Trash2, ArrowLeft, Download, Eye,
  ArrowUp, ArrowDown, X, Upload, Image as ImageIcon, RefreshCw,
  RotateCcw, Sparkles, Check, AlertCircle,
} from "lucide-react";
import {
  FIELD_TYPES,
  isAutoField,
  createDefaultTemplates,
  createBlankTemplate,
  resolveTokens,
  buildInitialDraft,
  validateDraft,
} from "./reportTemplates.js";
import { currentMonthLabel } from "./monthlyReportExport.js";

const ACCENT = "#92D050";

/** Compress an uploaded image to <=1200px JPEG dataUrl for fast persistence & sharp PDF rendering. */
function compressImageFile(file, maxWidth = 1200, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / (img.naturalWidth || maxWidth));
        const width = Math.max(1, Math.round((img.naturalWidth || maxWidth) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || maxWidth) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve({ dataUrl: canvas.toDataURL("image/jpeg", quality), width, height });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function nonEmptyLines(text) {
  return String(text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}

export default function ReportTemplatesHub({ project, program, onUpdateTemplates, onUpdateDrafts }) {
  const templates = useMemo(
    () => (Array.isArray(project.reportTemplates) && project.reportTemplates.length > 0
      ? project.reportTemplates
      : createDefaultTemplates()),
    [project.reportTemplates]
  );
  const drafts = project.reportDrafts ?? {};

  // Navigation within Reports tab: "landing" | "build" | "fill"
  const [mode, setMode] = useState("landing");
  const [activeTemplateId, setActiveTemplateId] = useState(null);
  const [editingTemplate, setEditingTemplate] = useState(null);

  const activeTemplate = templates.find((t) => t.id === activeTemplateId) ?? null;

  const openBuilderNew = () => {
    setEditingTemplate(createBlankTemplate());
    setMode("build");
  };

  const openBuilderEdit = (tpl) => {
    setEditingTemplate(JSON.parse(JSON.stringify(tpl)));
    setMode("build");
  };

  const openFiller = (tpl) => {
    setActiveTemplateId(tpl.id);
    setMode("fill");
  };

  const saveTemplate = (tpl, thenUse = false) => {
    const exists = templates.some((t) => t.id === tpl.id);
    const next = exists
      ? templates.map((t) => (t.id === tpl.id ? tpl : t))
      : [...templates, tpl];
    onUpdateTemplates(next);
    setEditingTemplate(null);
    if (thenUse) {
      setActiveTemplateId(tpl.id);
      setMode("fill");
    } else {
      setMode("landing");
    }
  };

  const deleteTemplate = (id) => {
    const next = templates.filter((t) => t.id !== id);
    onUpdateTemplates(next.length ? next : createDefaultTemplates());
    if (activeTemplateId === id) {
      setActiveTemplateId(null);
      setMode("landing");
    }
  };

  if (mode === "build" && editingTemplate) {
    return (
      <TemplateBuilder
        initial={editingTemplate}
        onSave={(tpl) => saveTemplate(tpl, false)}
        onSaveAndUse={(tpl) => saveTemplate(tpl, true)}
        onCancel={() => { setEditingTemplate(null); setMode("landing"); }}
      />
    );
  }

  if (mode === "fill" && activeTemplate) {
    return (
      <TemplateFiller
        template={activeTemplate}
        project={project}
        program={program}
        savedValues={drafts[activeTemplate.id] ?? null}
        onSaveValues={(vals) => onUpdateDrafts({ ...drafts, [activeTemplate.id]: vals })}
        onEditTemplate={() => openBuilderEdit(activeTemplate)}
        onBack={() => setMode("landing")}
      />
    );
  }

  // LANDING PAGE: Templates Hub
  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="xb-head text-lg text-black">Report Templates</h2>
          <p className="text-xs text-gray-500">
            Choose a template to fill out and export as a client-ready PDF, or create a custom template.
          </p>
        </div>
        <button
          type="button"
          onClick={openBuilderNew}
          className="flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs xb-head shadow-2xs"
          style={{ background: ACCENT, color: "#000" }}
        >
          <Plus size="0.9375rem" /> New template
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {templates.map((tpl) => {
          const reqCount = (tpl.fields ?? []).filter((f) => f.required).length;
          const autoCount = (tpl.fields ?? []).filter((f) => isAutoField(f.type)).length;
          const hasDraft = Boolean(drafts[tpl.id]);
          return (
            <div
              key={tpl.id}
              onClick={() => openFiller(tpl)}
              className="group relative flex cursor-pointer flex-col justify-between rounded-lg border border-gray-200 bg-white p-4 transition-all hover:border-[#92D050] hover:shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-md"
                    style={{ background: "#F1F8E6", color: "#4F7A1F" }}
                  >
                    <FileText size="1.125rem" />
                  </div>
                  <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openBuilderEdit(tpl); }}
                      title="Edit template"
                      className="rounded p-1.5 hover:bg-gray-100"
                      style={{ color: "#4b5563" }}
                    >
                      <Pencil size="0.8125rem" />
                    </button>
                    {templates.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); deleteTemplate(tpl.id); }}
                        title="Delete template"
                        className="rounded p-1.5 hover:bg-red-50"
                        style={{ color: "#9ca3af" }}
                      >
                        <Trash2 size="0.8125rem" />
                      </button>
                    )}
                  </div>
                </div>

                <h3 className="xb-head mt-3 text-sm text-black group-hover:text-[#3F6B16]">
                  {tpl.name || "Untitled template"}
                </h3>
                {tpl.description && (
                  <p className="mt-1 text-xs text-gray-500 line-clamp-3">{tpl.description}</p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-3 text-[0.6875rem] text-gray-500">
                <span className="rounded bg-gray-100 px-2 py-0.5">
                  {tpl.fields?.length ?? 0} field{(tpl.fields?.length ?? 0) === 1 ? "" : "s"}
                </span>
                {reqCount > 0 && (
                  <span className="rounded bg-red-50 px-2 py-0.5 text-red-700">
                    {reqCount} required
                  </span>
                )}
                {autoCount > 0 && (
                  <span className="rounded bg-[#F1F8E6] px-2 py-0.5 text-[#3F6B16]">
                    {autoCount} auto-filled
                  </span>
                )}
                {hasDraft && (
                  <span className="ml-auto text-[0.625rem] text-gray-400">Draft saved</span>
                )}
              </div>
            </div>
          );
        })}

        {/* Quick "+ Create template" card */}
        <button
          type="button"
          onClick={openBuilderNew}
          className="flex min-h-[11.25rem] flex-col items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50/50 p-6 text-center transition-colors hover:border-[#92D050] hover:bg-[#F1F8E6]/40"
        >
          <div className="grid h-9 w-9 place-items-center rounded-full bg-white border border-gray-200 mb-2">
            <Plus size="1.125rem" style={{ color: "#4F7A1F" }} />
          </div>
          <span className="xb-head text-xs text-gray-700">Create new template</span>
          <span className="mt-0.5 text-[0.6875rem] text-gray-400">Add custom text fields, photos &amp; auto sections</span>
        </button>
      </div>
    </div>
  );
}

/* ==================== TEMPLATE BUILDER ==================== */

function TemplateBuilder({ initial, onSave, onSaveAndUse, onCancel }) {
  const [tpl, setTpl] = useState(initial);
  const [nameError, setNameError] = useState("");

  const addField = (type) => {
    const meta = FIELD_TYPES.find((f) => f.key === type);
    const defaultLabel =
      type === "auto_milestones" ? "Milestones / Activities"
      : type === "auto_risks" ? "Key Risk & Focus Areas"
      : type === "auto_approvals" ? "Approvals / Certification"
      : type === "auto_actions" ? "Next Reporting Period Focus"
      : type === "images" ? "Site Images"
      : type === "bullets" ? "Key Highlights"
      : "";
    setTpl((prev) => ({
      ...prev,
      fields: [
        ...prev.fields,
        {
          id: `f-${crypto.randomUUID().slice(0, 8)}`,
          type,
          label: defaultLabel,
          placeholder: meta?.group === "Input fields" ? `Enter ${meta.label.toLowerCase()}…` : "",
          defaultValue: "",
          required: !isAutoField(type),
        },
      ],
    }));
  };

  const updateField = (id, patch) => {
    setTpl((prev) => ({
      ...prev,
      fields: prev.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }));
  };

  const removeField = (id) => {
    setTpl((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.id !== id),
    }));
  };

  const moveField = (idx, dir) => {
    setTpl((prev) => {
      const list = [...prev.fields];
      const target = idx + dir;
      if (target < 0 || target >= list.length) return prev;
      [list[idx], list[target]] = [list[target], list[idx]];
      return { ...prev, fields: list };
    });
  };

  const submit = (andUse) => {
    if (!tpl.name.trim()) {
      setNameError("Please enter a template name.");
      return;
    }
    const cleaned = {
      ...tpl,
      name: tpl.name.trim(),
      description: tpl.description.trim(),
      headerTitle: tpl.headerTitle.trim() || `${tpl.name.trim()} - {{project}}`,
      fields: tpl.fields.map((f, i) => ({
        ...f,
        label: f.label.trim() || `Field ${i + 1}`,
      })),
    };
    if (andUse) onSaveAndUse(cleaned);
    else onSave(cleaned);
  };

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-gray-100"
            style={{ color: "#4b5563" }}
          >
            <ArrowLeft size="0.875rem" /> Templates
          </button>
          <span className="text-gray-300">/</span>
          <span className="xb-head text-sm text-black">
            {initial.name ? `Edit: ${initial.name}` : "New report template"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => submit(false)}
            className="rounded border border-gray-200 bg-white px-3 py-1.5 text-xs hover:bg-gray-50"
          >
            Save template
          </button>
          <button
            type="button"
            onClick={() => submit(true)}
            className="flex items-center gap-1 rounded px-3.5 py-1.5 text-xs xb-head"
            style={{ background: ACCENT, color: "#000" }}
          >
            <Check size="0.8125rem" /> Save &amp; Use
          </button>
        </div>
      </div>

      {/* Template metadata */}
      <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block">
            <div className="mb-1 text-xs font-medium text-gray-700">
              Template name <span className="text-red-500">*</span>
            </div>
            <input
              type="text"
              value={tpl.name}
              onChange={(e) => { setTpl({ ...tpl, name: e.target.value }); setNameError(""); }}
              placeholder="e.g. Monthly Client Status Report"
              className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
            />
            {nameError && <p className="mt-1 text-[0.6875rem] text-red-600">{nameError}</p>}
          </label>
          <label className="block">
            <div className="mb-1 text-xs font-medium text-gray-700">PDF Header Title</div>
            <input
              type="text"
              value={tpl.headerTitle}
              onChange={(e) => setTpl({ ...tpl, headerTitle: e.target.value })}
              placeholder="Monthly Project Status Report - {{project}}"
              className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
            />
            <p className="mt-0.5 text-[0.625rem] text-gray-400">
              Tokens: <code>{"{{project}}"}</code>, <code>{"{{month}}"}</code>, <code>{"{{template}}"}</code>
            </p>
          </label>
        </div>
        <label className="block">
          <div className="mb-1 text-xs font-medium text-gray-700">Short description</div>
          <input
            type="text"
            value={tpl.description}
            onChange={(e) => setTpl({ ...tpl, description: e.target.value })}
            placeholder="Shown on the template card (e.g. Monthly executive update for Council)"
            className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
          />
        </label>
      </div>

      {/* Fields editor */}
      <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="xb-head text-xs uppercase tracking-wide text-gray-700">
            Template Fields &amp; Sections ({tpl.fields.length})
          </span>
          <span className="text-[0.6875rem] text-gray-400">Fields appear in this exact order when filling &amp; exporting</span>
        </div>

        {tpl.fields.length === 0 ? (
          <p className="rounded border border-dashed border-gray-200 py-6 text-center text-xs text-gray-400">
            No fields yet — add text fields, photo galleries, or auto-filled sections below.
          </p>
        ) : (
          <div className="space-y-2">
            {tpl.fields.map((field, idx) => {
              const auto = isAutoField(field.type);
              return (
                <div key={field.id} className="rounded-md border border-gray-200 bg-gray-50/50 p-3">
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-5">
                      <div className="mb-0.5 text-[0.625rem] text-gray-400">Field / Section Label</div>
                      <input
                        type="text"
                        value={field.label}
                        onChange={(e) => updateField(field.id, { label: e.target.value })}
                        placeholder="e.g. Executive Summary"
                        className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none focus:border-gray-400"
                      />
                    </div>
                    <div className="col-span-4">
                      <div className="mb-0.5 text-[0.625rem] text-gray-400">Field Type</div>
                      <select
                        value={field.type}
                        onChange={(e) => updateField(field.id, { type: e.target.value })}
                        className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none focus:border-gray-400"
                      >
                        {FIELD_TYPES.map((ft) => (
                          <option key={ft.key} value={ft.key}>{ft.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2 pt-3">
                      <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!field.required}
                          onChange={(e) => updateField(field.id, { required: e.target.checked })}
                        />
                        Required
                      </label>
                    </div>
                    <div className="col-span-1 flex items-center justify-end gap-0.5 pt-3">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveField(idx, -1)}
                        className="rounded p-1 hover:bg-gray-200 disabled:opacity-30"
                        style={{ color: "#4b5563" }}
                      >
                        <ArrowUp size="0.75rem" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === tpl.fields.length - 1}
                        onClick={() => moveField(idx, 1)}
                        className="rounded p-1 hover:bg-gray-200 disabled:opacity-30"
                        style={{ color: "#4b5563" }}
                      >
                        <ArrowDown size="0.75rem" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeField(field.id)}
                        className="rounded p-1 hover:bg-red-100"
                        style={{ color: "#9ca3af" }}
                      >
                        <X size="0.8125rem" />
                      </button>
                    </div>
                  </div>

                  {!auto && field.type !== "images" && (
                    <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={field.placeholder || ""}
                        onChange={(e) => updateField(field.id, { placeholder: e.target.value })}
                        placeholder="Placeholder hint (optional)"
                        className="rounded border border-gray-200 bg-white px-2 py-1 text-[0.6875rem] outline-none focus:border-gray-400"
                      />
                      <input
                        type="text"
                        value={field.defaultValue || ""}
                        onChange={(e) => updateField(field.id, { defaultValue: e.target.value })}
                        placeholder="Default value (optional, supports {{month}} / {{financial}})"
                        className="rounded border border-gray-200 bg-white px-2 py-1 text-[0.6875rem] outline-none focus:border-gray-400"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Quick-add field buttons */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-3">
          <span className="text-[0.6875rem] text-gray-500 mr-1">Add field:</span>
          {FIELD_TYPES.map((ft) => (
            <button
              key={ft.key}
              type="button"
              onClick={() => addField(ft.key)}
              title={ft.desc}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1 text-[0.6875rem] hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
            >
              <Plus size="0.6875rem" /> {ft.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ==================== FILL & EXPORT PDF ==================== */

function TemplateFiller({ template, project, program, savedValues, onSaveValues, onEditTemplate, onBack }) {
  const printRef = useRef(null);
  const [showPreview, setShowPreview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [missingIds, setMissingIds] = useState([]);
  const [notice, setNotice] = useState("");

  const values = useMemo(() => {
    const initial = buildInitialDraft(template, project);
    return savedValues ? { ...initial, ...savedValues } : initial;
  }, [template, project, savedValues]);

  const setFieldValue = (fieldId, val) => {
    const next = { ...values, [fieldId]: val };
    onSaveValues(next);
    if (missingIds.includes(fieldId)) {
      setMissingIds((prev) => prev.filter((id) => id !== fieldId));
    }
  };

  const handleSyncDashboard = () => {
    const fresh = buildInitialDraft(template, project);
    const merged = { ...values };
    for (const f of template.fields) {
      if (isAutoField(f.type)) merged[f.id] = fresh[f.id];
    }
    onSaveValues(merged);
    setNotice("Auto-filled sections refreshed from live dashboard data.");
    setTimeout(() => setNotice(""), 3500);
  };

  const handleReset = () => {
    onSaveValues(buildInitialDraft(template, project));
    setMissingIds([]);
    setNotice("Draft reset to template defaults.");
    setTimeout(() => setNotice(""), 3000);
  };

  const handleExportPdf = async () => {
    const missing = validateDraft(template, values);
    if (missing.length > 0) {
      setMissingIds(missing.map((m) => m.id));
      setShowPreview(false);
      setNotice(`Please fill in required field${missing.length === 1 ? "" : "s"}: ${missing.map((m) => m.label).join(", ")}`);
      return;
    }
    setMissingIds([]);
    setExporting(true);
    setNotice("");
    try {
      const { exportPdf } = await import("./exportPdf.js");
      const safeName = `${project.name || "Project"} - ${template.name || "Report"}`
        .replace(/[<>:"/\\|?*]+/g, "")
        .trim();
      await exportPdf(printRef.current, `${safeName}.pdf`, "standard");
    } catch (e) {
      setNotice(`PDF export failed: ${e.message || "unknown error"}`);
    } finally {
      setExporting(false);
    }
  };

  const hasAutoFields = (template.fields ?? []).some((f) => isAutoField(f.type));

  return (
    <div className="max-w-5xl space-y-4">
      {/* Sticky Top Action Bar */}
      <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-gray-100"
              style={{ color: "#4b5563" }}
            >
              <ArrowLeft size="0.875rem" /> Templates
            </button>
            <span className="text-gray-300">/</span>
            <h2 className="xb-head text-sm text-black truncate">{template.name}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onEditTemplate}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
            >
              <Pencil size="0.75rem" /> Customize
            </button>
            {hasAutoFields && (
              <button
                type="button"
                onClick={handleSyncDashboard}
                className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
                title="Refresh auto-filled risks, milestones, approvals and actions from dashboard"
              >
                <RefreshCw size="0.75rem" /> Sync dashboard
              </button>
            )}
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
              title="Reset draft to template defaults"
            >
              <RotateCcw size="0.75rem" /> Reset
            </button>
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className="flex items-center gap-1 rounded border px-2.5 py-1.5 text-xs"
              style={showPreview
                ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 }
                : { borderColor: "#e5e7eb", background: "#fff", color: "#374151" }}
            >
              <Eye size="0.75rem" /> {showPreview ? "Back to Form" : "Preview PDF"}
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportPdf}
              className="flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs xb-head disabled:opacity-50"
              style={{ background: ACCENT, color: "#000" }}
            >
              <Download size="0.8125rem" /> {exporting ? "Exporting PDF…" : "Export PDF"}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`mt-2.5 flex items-center gap-2 rounded px-3 py-1.5 text-xs ${
              missingIds.length > 0 ? "bg-red-50 text-red-700" : "bg-[#F1F8E6] text-[#3F6B16]"
            }`}
          >
            {missingIds.length > 0 && <AlertCircle size="0.8125rem" className="shrink-0" />}
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Form View */}
      {!showPreview ? (
        <div className="space-y-3">
          {template.fields.map((field) => {
            const isMissing = missingIds.includes(field.id);
            return (
              <div
                key={field.id}
                className={`rounded-lg border bg-white p-4 ${
                  isMissing ? "border-red-300 ring-1 ring-red-200" : "border-gray-200"
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="xb-head text-xs uppercase tracking-wide text-gray-700">
                    {field.label}
                    {field.required && <span className="ml-1 text-red-500">*</span>}
                  </label>
                  {isAutoField(field.type) && (
                    <span className="flex items-center gap-1 rounded bg-[#F1F8E6] px-2 py-0.5 text-[0.625rem] text-[#3F6B16]">
                      <Sparkles size="0.625rem" /> Auto-filled from dashboard
                    </span>
                  )}
                  {field.type === "bullets" && (
                    <span className="text-[0.6875rem] text-gray-400">One bullet per line</span>
                  )}
                </div>

                <FieldInput
                  field={field}
                  value={values[field.id]}
                  onChange={(v) => setFieldValue(field.id, v)}
                />
              </div>
            );
          })}
        </div>
      ) : (
        /* Live Visual Preview */
        <div className="rounded-lg border border-gray-200 bg-white p-8 shadow-xs">
          <PrintableTemplateDocument
            template={template}
            project={project}
            program={program}
            values={values}
            forExport={false}
          />
        </div>
      )}

      {/* Hidden A4 Export Container for exportPdf.js */}
      <div ref={printRef} className="hidden">
        <PrintableTemplateDocument
          template={template}
          project={project}
          program={program}
          values={values}
          forExport={true}
        />
      </div>
    </div>
  );
}

function FieldInput({ field, value, onChange }) {
  const inputRef = useRef(null);

  if (field.type === "text") {
    return (
      <input
        type="text"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder || ""}
        className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
      />
    );
  }

  if (field.type === "textarea") {
    return (
      <textarea
        rows={4}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder || ""}
        className="w-full rounded border border-gray-200 p-2.5 text-xs leading-relaxed outline-none focus:border-gray-400"
      />
    );
  }

  if (field.type === "bullets" || field.type === "auto_actions") {
    return (
      <textarea
        rows={4}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder || "One bullet per line…"}
        className="w-full rounded border border-gray-200 p-2.5 text-xs leading-relaxed outline-none focus:border-gray-400"
      />
    );
  }

  if (field.type === "images") {
    const list = Array.isArray(value) ? value : [];
    const handleFiles = async (files) => {
      const imgs = Array.from(files || []).filter((f) => f.type.startsWith("image/"));
      if (!imgs.length) return;
      const uploaded = await Promise.all(
        imgs.map(async (f) => ({ id: crypto.randomUUID(), ...(await compressImageFile(f)), caption: "" }))
      );
      if (field.maxImages === 1) onChange(uploaded.slice(0, 1));
      else onChange([...list, ...uploaded]);
    };
    return (
      <div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple={field.maxImages !== 1}
          className="hidden"
          onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
        />
        {list.length === 0 ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}
            onClick={() => inputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-gray-300 py-6 text-center hover:bg-gray-50"
          >
            <ImageIcon size="1.125rem" className="text-gray-400 mb-1" />
            <span className="text-xs text-gray-500">{field.placeholder || "Drop images here or click to upload"}</span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className={`grid gap-3 ${field.maxImages === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"}`}>
              {list.map((img, idx) => (
                <div key={img.id} className="rounded border border-gray-200 overflow-hidden bg-gray-50">
                  <div className="relative h-36 bg-gray-100">
                    <img src={img.dataUrl} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => onChange(list.filter((x) => x.id !== img.id))}
                      className="absolute right-1.5 top-1.5 rounded bg-black/60 p-1 hover:bg-red-600"
                      style={{ color: "#fff" }}
                    >
                      <X size="0.6875rem" />
                    </button>
                  </div>
                  {!field.hideCaption && (
                    <div className="p-2">
                      <input
                        type="text"
                        value={img.caption || ""}
                        onChange={(e) => onChange(list.map((x) => (x.id === img.id ? { ...x, caption: e.target.value } : x)))}
                        placeholder={`Caption for Figure ${idx + 1}…`}
                        className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
            {field.maxImages !== 1 && (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1 text-xs hover:bg-gray-50"
              >
                <Upload size="0.75rem" /> Add more photos
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (field.type === "auto_milestones") {
    const achieved = value?.achieved ?? [];
    const forecast = value?.forecast ?? [];
    return (
      <div className="space-y-3 text-xs">
        <div>
          <div className="mb-1 flex items-center justify-between text-[0.6875rem] text-gray-500">
            <span>Achieved this period</span>
            <button
              type="button"
              onClick={() => onChange({ ...value, achieved: [...achieved, { id: crypto.randomUUID(), milestone: "", startDate: "", completionStatus: "" }] })}
              className="flex items-center gap-0.5 hover:text-black"
            >
              <Plus size="0.6875rem" /> Add
            </button>
          </div>
          <div className="space-y-1">
            {achieved.map((m) => (
              <div key={m.id} className="grid grid-cols-12 gap-1.5">
                <input value={m.milestone} onChange={(e) => onChange({ ...value, achieved: achieved.map((x) => (x.id === m.id ? { ...x, milestone: e.target.value } : x)) })} placeholder="Milestone" className="col-span-5 rounded border border-gray-200 px-2 py-1 text-xs" />
                <input value={m.startDate} onChange={(e) => onChange({ ...value, achieved: achieved.map((x) => (x.id === m.id ? { ...x, startDate: e.target.value } : x)) })} placeholder="Start date" className="col-span-2 rounded border border-gray-200 px-2 py-1 text-xs" />
                <input value={m.completionStatus} onChange={(e) => onChange({ ...value, achieved: achieved.map((x) => (x.id === m.id ? { ...x, completionStatus: e.target.value } : x)) })} placeholder="Completion status" className="col-span-4 rounded border border-gray-200 px-2 py-1 text-xs" />
                <button type="button" onClick={() => onChange({ ...value, achieved: achieved.filter((x) => x.id !== m.id) })} className="col-span-1 justify-self-end" style={{ color: "#9ca3af" }}><X size="0.75rem" /></button>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[0.6875rem] text-gray-500">
            <span>Forecast upcoming</span>
            <button
              type="button"
              onClick={() => onChange({ ...value, forecast: [...forecast, { id: crypto.randomUUID(), milestone: "", forecastDate: "" }] })}
              className="flex items-center gap-0.5 hover:text-black"
            >
              <Plus size="0.6875rem" /> Add
            </button>
          </div>
          <div className="space-y-1">
            {forecast.map((m) => (
              <div key={m.id} className="grid grid-cols-12 gap-1.5">
                <input value={m.milestone} onChange={(e) => onChange({ ...value, forecast: forecast.map((x) => (x.id === m.id ? { ...x, milestone: e.target.value } : x)) })} placeholder="Forecast milestone" className="col-span-8 rounded border border-gray-200 px-2 py-1 text-xs" />
                <input value={m.forecastDate} onChange={(e) => onChange({ ...value, forecast: forecast.map((x) => (x.id === m.id ? { ...x, forecastDate: e.target.value } : x)) })} placeholder="Forecast date" className="col-span-3 rounded border border-gray-200 px-2 py-1 text-xs" />
                <button type="button" onClick={() => onChange({ ...value, forecast: forecast.filter((x) => x.id !== m.id) })} className="col-span-1 justify-self-end" style={{ color: "#9ca3af" }}><X size="0.75rem" /></button>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (field.type === "auto_risks") {
    const list = Array.isArray(value) ? value : [];
    return (
      <div className="space-y-2 text-xs">
        {list.map((r, i) => (
          <div key={r.id} className="grid grid-cols-12 gap-1.5 items-start rounded border border-gray-100 bg-gray-50/50 p-2">
            <input value={r.description} onChange={(e) => onChange(list.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)))} placeholder={`Risk #${i + 1}`} className="col-span-4 rounded border border-gray-200 bg-white px-2 py-1 text-xs" />
            <input value={r.controls} onChange={(e) => onChange(list.map((x) => (x.id === r.id ? { ...x, controls: e.target.value } : x)))} placeholder="Control measures" className="col-span-4 rounded border border-gray-200 bg-white px-2 py-1 text-xs" />
            <select value={r.rating || "High"} onChange={(e) => onChange(list.map((x) => (x.id === r.id ? { ...x, rating: e.target.value } : x)))} className="col-span-1 rounded border border-gray-200 bg-white px-1 py-1 text-[0.6875rem]"><option>High</option><option>Medium</option><option>Low</option></select>
            <select value={r.residualRisk || "Medium"} onChange={(e) => onChange(list.map((x) => (x.id === r.id ? { ...x, residualRisk: e.target.value } : x)))} className="col-span-2 rounded border border-gray-200 bg-white px-1 py-1 text-[0.6875rem]"><option>High</option><option>Medium</option><option>Low</option></select>
            <button type="button" onClick={() => onChange(list.filter((x) => x.id !== r.id))} className="col-span-1 justify-self-end pt-1" style={{ color: "#9ca3af" }}><X size="0.75rem" /></button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => onChange([...list, { id: crypto.randomUUID(), description: "", rating: "High", controls: "", residualRisk: "Medium", acceptable: "Yes" }])}
          className="flex items-center gap-1 text-xs text-gray-600 hover:text-black"
        >
          <Plus size="0.75rem" /> Add risk row
        </button>
      </div>
    );
  }

  if (field.type === "auto_approvals") {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <div className="mb-1 text-[0.6875rem] text-gray-500">Completed (one per line)</div>
          <textarea
            rows={3}
            value={value?.completed ?? ""}
            onChange={(e) => onChange({ ...value, completed: e.target.value })}
            className="w-full rounded border border-gray-200 p-2 text-xs outline-none"
          />
        </div>
        <div>
          <div className="mb-1 text-[0.6875rem] text-gray-500">Underway (one per line)</div>
          <textarea
            rows={3}
            value={value?.underway ?? ""}
            onChange={(e) => onChange({ ...value, underway: e.target.value })}
            className="w-full rounded border border-gray-200 p-2 text-xs outline-none"
          />
        </div>
      </div>
    );
  }

  return null;
}

/* ==================== PRINTABLE / PDF DOCUMENT ==================== */

function PrintableTemplateDocument({ template, project, program, values, forExport }) {
  const L = program?.logos ?? {};
  const monthField = template.fields.find((f) => f.type === "text" && /month|period|date/i.test(f.label));
  const periodText = (monthField && values[monthField.id]) || currentMonthLabel();
  const title = resolveTokens(template.headerTitle || `${template.name} - {{project}}`, {
    projectName: project.name,
    templateName: template.name,
    month: periodText,
  });

  let figNum = 1;

  const ratingStyle = (val) => {
    const v = String(val || "").toLowerCase();
    if (v.includes("high")) return { backgroundColor: "#FEE2E2", color: "#B91C1C" };
    if (v.includes("med")) return { backgroundColor: "#FEF3C7", color: "#92400E" };
    return { backgroundColor: "#EAF6DA", color: "#3F6B16" };
  };

  const pageHeader = (
    <div className="flex items-center justify-between border-b-2 pb-2 mb-4" style={{ borderColor: ACCENT }}>
      <div className="flex items-center gap-2.5">
        {L.consultant
          ? <img src={L.consultant} alt="" className="h-6 object-contain" />
          : <span className="inline-grid h-6 w-6 place-items-center rounded text-xs xb-head" style={{ background: ACCENT, color: "#000" }}>XB</span>}
        <div>
          <div className="xb-head text-xs text-black">{title}</div>
          <div className="text-[0.625rem] text-gray-500">{program?.name} · {periodText}</div>
        </div>
      </div>
      {L.client && <img src={L.client} alt="" className="h-6 object-contain" />}
    </div>
  );

  return (
    <div className="text-gray-900" style={{ fontFamily: "'Segoe UI', system-ui, sans-serif" }}>
      {forExport && <div data-pdf-header-template className="hidden">{pageHeader}</div>}
      <section className="pdf-page space-y-4">
        <div data-pdf-block="atomic">
          {pageHeader}
          <h1 className="xb-head text-xl text-black">{title}</h1>
        </div>

        {template.fields.map((field) => {
          const val = values[field.id];

          if (field.type === "text") {
            if (!String(val ?? "").trim()) return null;
            return (
              <div key={field.id} data-pdf-block="atomic" className="text-xs">
                <span className="xb-head text-gray-500 uppercase tracking-wide mr-2">{field.label}:</span>
                <span className="text-gray-900">{val}</span>
              </div>
            );
          }

          if (field.type === "textarea") {
            if (!String(val ?? "").trim()) return null;
            return (
              <div key={field.id} data-pdf-block="atomic">
                <h2 className="xb-head text-sm text-black border-b pb-1 mb-1.5" style={{ borderColor: ACCENT }}>
                  {field.label}
                </h2>
                <p className="text-xs leading-relaxed whitespace-pre-wrap text-gray-800">{val}</p>
              </div>
            );
          }

          if (field.type === "bullets" || field.type === "auto_actions") {
            const items = nonEmptyLines(val);
            if (!items.length) return null;
            return (
              <div key={field.id} data-pdf-block="atomic">
                <h2 className="xb-head text-sm text-black border-b pb-1 mb-1.5" style={{ borderColor: ACCENT }}>
                  {field.label}
                </h2>
                <ul className="list-disc pl-5 space-y-1 text-xs text-gray-800">
                  {items.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </div>
            );
          }

          if (field.type === "images") {
            const imgs = (Array.isArray(val) ? val : []).filter((i) => i?.dataUrl);
            if (!imgs.length) return null;
            if (field.hideCaption && imgs.length === 1) {
              return (
                <div key={field.id} data-pdf-block="atomic">
                  <img src={imgs[0].dataUrl} alt="" className="w-full max-h-72 rounded object-cover" />
                </div>
              );
            }
            return (
              <div key={field.id} data-pdf-block="atomic">
                <h2 className="xb-head text-sm text-black border-b pb-1 mb-2" style={{ borderColor: ACCENT }}>
                  {field.label}
                </h2>
                <div className={`grid gap-3 ${imgs.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {imgs.map((img) => {
                    const n = figNum++;
                    return (
                      <figure key={img.id} className="space-y-1">
                        <img src={img.dataUrl} alt="" className="w-full max-h-56 rounded border border-gray-200 object-cover" />
                        <figcaption className="text-[0.625rem] italic text-gray-500 text-center">
                          Figure {n}: {img.caption || "Progress photo."}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              </div>
            );
          }

          if (field.type === "auto_milestones") {
            const achieved = (val?.achieved ?? []).filter((m) => (m.milestone || "").trim());
            const forecast = (val?.forecast ?? []).filter((m) => (m.milestone || "").trim());
            if (!achieved.length && !forecast.length) return null;
            return (
              <div key={field.id} data-pdf-block="atomic" className="space-y-3">
                <h2 className="xb-head text-sm text-black border-b pb-1" style={{ borderColor: ACCENT }}>
                  {field.label}
                </h2>
                {achieved.length > 0 && (
                  <div>
                    <div className="xb-head text-[0.6875rem] text-gray-600 mb-1">Milestones / Activities achieved this period</div>
                    <table className="w-full border-collapse text-[0.6875rem]">
                      <thead>
                        <tr className="bg-gray-900 text-white text-left">
                          <th className="border border-gray-300 px-2 py-1">Milestone</th>
                          <th className="border border-gray-300 px-2 py-1 w-24">Start Date</th>
                          <th className="border border-gray-300 px-2 py-1">Completion Date / Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {achieved.map((m) => (
                          <tr key={m.id}>
                            <td className="border border-gray-200 px-2 py-1">{m.milestone}</td>
                            <td className="border border-gray-200 px-2 py-1">{m.startDate}</td>
                            <td className="border border-gray-200 px-2 py-1">{m.completionStatus}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {forecast.length > 0 && (
                  <div>
                    <div className="xb-head text-[0.6875rem] text-gray-600 mb-1">Forecast Milestones / Activities</div>
                    <table className="w-full border-collapse text-[0.6875rem]">
                      <thead>
                        <tr className="bg-gray-900 text-white text-left">
                          <th className="border border-gray-300 px-2 py-1">Milestone</th>
                          <th className="border border-gray-300 px-2 py-1 w-32">Forecast Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {forecast.map((m) => (
                          <tr key={m.id}>
                            <td className="border border-gray-200 px-2 py-1">{m.milestone}</td>
                            <td className="border border-gray-200 px-2 py-1">{m.forecastDate}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          }

          if (field.type === "auto_risks") {
            const risks = (Array.isArray(val) ? val : []).filter((r) => (r.description || "").trim());
            if (!risks.length) return null;
            return (
              <div key={field.id} data-pdf-block="group">
                <h2 data-pdf-group-label className="xb-head text-sm text-black border-b pb-1 mb-2" style={{ borderColor: ACCENT }}>
                  {field.label}
                </h2>
                <table className="w-full border-collapse text-[0.6875rem]">
                  <thead>
                    <tr className="bg-gray-900 text-white text-left">
                      <th className="border border-gray-300 px-1.5 py-1 w-7 text-center">No</th>
                      <th className="border border-gray-300 px-2 py-1">Risk Description</th>
                      <th className="border border-gray-300 px-1.5 py-1 w-16 text-center">Rating</th>
                      <th className="border border-gray-300 px-2 py-1">Control Measures</th>
                      <th className="border border-gray-300 px-1.5 py-1 w-16 text-center">Residual</th>
                    </tr>
                  </thead>
                  <tbody>
                    {risks.map((r, i) => (
                      <tr key={r.id} data-pdf-row>
                        <td className="border border-gray-200 px-1.5 py-1 text-center">{i + 1}</td>
                        <td className="border border-gray-200 px-2 py-1">{r.description}</td>
                        <td className="border border-gray-200 px-1.5 py-1 text-center xb-head" style={ratingStyle(r.rating)}>
                          {r.rating || "High"}
                        </td>
                        <td className="border border-gray-200 px-2 py-1">{r.controls}</td>
                        <td className="border border-gray-200 px-1.5 py-1 text-center xb-head" style={ratingStyle(r.residualRisk)}>
                          {r.residualRisk || "Medium"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          if (field.type === "auto_approvals") {
            const done = nonEmptyLines(val?.completed);
            const underway = nonEmptyLines(val?.underway);
            if (!done.length && !underway.length) return null;
            return (
              <div key={field.id} data-pdf-block="atomic">
                <h2 className="xb-head text-sm text-black border-b pb-1 mb-1.5" style={{ borderColor: ACCENT }}>
                  {field.label}
                </h2>
                {done.length > 0 && (
                  <div className="mb-1.5">
                    <div className="xb-head text-[0.6875rem] text-gray-600">Completed</div>
                    <ul className="list-disc pl-5 text-xs text-gray-800">{done.map((a, i) => <li key={i}>{a}</li>)}</ul>
                  </div>
                )}
                {underway.length > 0 && (
                  <div>
                    <div className="xb-head text-[0.6875rem] text-gray-600">Underway</div>
                    <ul className="list-disc pl-5 text-xs text-gray-800">{underway.map((a, i) => <li key={i}>{a}</li>)}</ul>
                  </div>
                )}
              </div>
            );
          }

          return null;
        })}
      </section>
    </div>
  );
}
