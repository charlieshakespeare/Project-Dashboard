import { useState, useRef, useMemo } from "react";
import {
  FileText, Plus, Pencil, Trash2, ArrowLeft, Download, Eye, Upload,
  ArrowUp, ArrowDown, X, Check, RotateCcw, RefreshCw, AlertCircle,
  Image as ImageIcon, Table2, Type, List, Scissors, Sparkles, Lock, Unlock,
} from "lucide-react";
import {
  FONT_FAMILIES,
  ACCENT,
  SECTION_TYPES,
  IMAGE_ASPECTS,
  makeId,
  createMasterSection,
  createBlankMasterTemplate,
  createDefaultMasterTemplates,
  resolveMasterTokens,
  buildMasterDraft,
  validateMasterDraft,
  cropImageFileToBox,
  inspectPdfForMasterTemplate,
  sliceHeaderFooterFromCanvas,
  buildSectionsFromPdfBlocks,
} from "./masterReportModel.js";
import { WdrcHeader, WdrcFooter } from "./WdrcStationery.jsx";

function getMasterTemplates(raw) {
  if (Array.isArray(raw)) {
    const masterOnes = raw.filter((t) => t?.kind === "master" && Array.isArray(t.sections));
    if (masterOnes.length > 0) return masterOnes;
  }
  return createDefaultMasterTemplates();
}

function nonEmptyLines(text) {
  return String(text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}

function getAspectDims(aspectKey) {
  return IMAGE_ASPECTS.find((a) => a.key === aspectKey) ?? IMAGE_ASPECTS[0];
}

export default function MasterReportStudio({ project, program, onUpdateTemplates, onUpdateDrafts }) {
  const pdfInputRef = useRef(null);
  const templates = useMemo(() => getMasterTemplates(project.reportTemplates), [project.reportTemplates]);
  const drafts = project.reportDrafts ?? {};

  const [mode, setMode] = useState("landing"); // "landing" | "edit" | "fill"
  const [activeId, setActiveId] = useState(null);
  const [editingTpl, setEditingTpl] = useState(null);
  const [pdfInspect, setPdfInspect] = useState(null); // result of inspectPdfForMasterTemplate for cropper modal
  const [importingPdf, setImportingPdf] = useState(false);
  const [importError, setImportError] = useState("");

  const activeTemplate = templates.find((t) => t.id === activeId) ?? null;

  const openNew = () => {
    setEditingTpl(createBlankMasterTemplate());
    setMode("edit");
  };

  const openEdit = (tpl) => {
    setEditingTpl(JSON.parse(JSON.stringify(tpl)));
    setMode("edit");
  };

  const openFill = (tpl) => {
    setActiveId(tpl.id);
    setMode("fill");
  };

  const handleUploadPdf = async (file) => {
    if (!file) return;
    setImportingPdf(true);
    setImportError("");
    try {
      const inspected = await inspectPdfForMasterTemplate(file);
      setPdfInspect(inspected);
    } catch (e) {
      setImportError(e.message || `Could not read "${file.name}".`);
    } finally {
      setImportingPdf(false);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  };

  const handleConfirmPdfCrop = ({ name, headerImage, footerImage, autoSections }) => {
    const base = createBlankMasterTemplate();
    const tpl = {
      ...base,
      name: name.trim() || "Client Report Template",
      description: `Master header & footer extracted from ${pdfInspect?.fileName || "PDF"}. Text & tables flow automatically across pages.`,
      master: {
        ...base.master,
        headerMode: headerImage ? "image" : "built",
        headerImage: headerImage || "",
        footerMode: footerImage ? "image" : "built",
        footerImage: footerImage || "",
      },
      sections: autoSections.length > 0 ? autoSections : base.sections,
    };
    setPdfInspect(null);
    setEditingTpl(tpl);
    setMode("edit");
  };

  const saveTemplate = (tpl, thenUse = false) => {
    const exists = templates.some((t) => t.id === tpl.id);
    const next = exists ? templates.map((t) => (t.id === tpl.id ? tpl : t)) : [...templates, tpl];
    onUpdateTemplates(next);
    setEditingTpl(null);
    if (thenUse) {
      setActiveId(tpl.id);
      setMode("fill");
    } else {
      setMode("landing");
    }
  };

  const deleteTemplate = (id) => {
    const next = templates.filter((t) => t.id !== id);
    onUpdateTemplates(next.length ? next : createDefaultMasterTemplates());
    if (activeId === id) {
      setActiveId(null);
      setMode("landing");
    }
  };

  if (mode === "edit" && editingTpl) {
    return (
      <MasterTemplateBuilder
        initial={editingTpl}
        project={project}
        program={program}
        onSave={(t) => saveTemplate(t, false)}
        onSaveAndUse={(t) => saveTemplate(t, true)}
        onCancel={() => { setEditingTpl(null); setMode("landing"); }}
      />
    );
  }

  if (mode === "fill" && activeTemplate) {
    return (
      <MasterTemplateFiller
        template={activeTemplate}
        project={project}
        program={program}
        savedValues={drafts[activeTemplate.id] ?? null}
        onSaveValues={(vals) => onUpdateDrafts({ ...drafts, [activeTemplate.id]: vals })}
        onEditTemplate={() => openEdit(activeTemplate)}
        onBack={() => setMode("landing")}
      />
    );
  }

  // LANDING PAGE: Report Templates Gallery
  return (
    <div className="max-w-6xl space-y-5">
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf"
        className="hidden"
        onChange={(e) => handleUploadPdf(e.target.files?.[0])}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="xb-head text-lg text-black">Report Templates</h2>
          <p className="text-xs text-gray-500">
            Fixed client headers &amp; footers repeat automatically on every page while text, photos, and tables flow cleanly across pages.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={importingPdf}
            onClick={() => pdfInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs xb-head hover:bg-gray-50 disabled:opacity-50"
            title="Upload a client PDF report to extract its exact header, footer & sections into a flowing template"
          >
            <Upload size="0.875rem" /> {importingPdf ? "Reading PDF…" : "Upload Client PDF"}
          </button>
          <button
            type="button"
            onClick={openNew}
            className="flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs xb-head shadow-2xs"
            style={{ background: ACCENT, color: "#000" }}
          >
            <Plus size="0.9375rem" /> New template
          </button>
        </div>
      </div>

      {importError && (
        <div className="flex items-center justify-between rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>{importError}</span>
          <button type="button" onClick={() => setImportError("")}><X size="0.8125rem" /></button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {templates.map((tpl) => {
          const secCount = (tpl.sections ?? []).filter((s) => s.type !== "page_break").length;
          const hasCustomChrome = tpl.master?.headerMode === "image" || tpl.master?.footerMode === "image";
          return (
            <div
              key={tpl.id}
              onClick={() => openFill(tpl)}
              className="group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-gray-200 bg-white transition-all hover:border-[#92D050] hover:shadow-md"
            >
              {/* Mini Master Page Preview */}
              <div className="relative bg-gray-100 p-4 border-b border-gray-200">
                <div className="mx-auto flex h-44 w-32 flex-col justify-between overflow-hidden rounded-xs bg-white shadow-sm border border-gray-200">
                  {/* Mini Header */}
                  {tpl.master?.headerMode === "wdrc" ? (
                    <div className="px-1 pt-1"><WdrcHeader /></div>
                  ) : tpl.master?.headerMode === "image" && tpl.master?.headerImage ? (
                    <img src={tpl.master.headerImage} alt="" className="w-full max-h-9 object-contain bg-white border-b border-gray-100" />
                  ) : (
                    <div style={{ background: tpl.master?.headerBg || "#111827", borderBottom: `2px solid ${tpl.master?.accentColor || ACCENT}` }} className="px-2 py-1.5">
                      <div className="h-1.5 w-16 rounded-xs bg-white/80" />
                    </div>
                  )}

                  {/* Mini Flowing Sections Lines */}
                  <div className="flex-1 space-y-1.5 px-2.5 py-2 overflow-hidden">
                    {(tpl.sections ?? []).filter((s) => s.type !== "page_break").slice(0, 5).map((s) => (
                      <div key={s.id} className="space-y-0.5">
                        {s.type === "image" || s.type === "photo_grid" ? (
                          <div className="h-4 w-full rounded-xs bg-gray-200/80" />
                        ) : (
                          <>
                            <div className="h-1 w-14 rounded-xs" style={{ background: tpl.master?.accentColor || ACCENT }} />
                            <div className="h-1 w-full rounded-xs bg-gray-200" />
                          </>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Mini Footer */}
                  {tpl.master?.footerMode === "wdrc" ? (
                    <div className="px-1 pb-1"><WdrcFooter /></div>
                  ) : tpl.master?.footerMode === "image" && tpl.master?.footerImage ? (
                    <img src={tpl.master.footerImage} alt="" className="w-full max-h-6 object-contain bg-white border-t border-gray-100" />
                  ) : (
                    <div className="flex justify-between border-t border-gray-200 px-2 py-1">
                      <div className="h-1 w-10 rounded-xs bg-gray-300" />
                      <div className="h-1 w-5 rounded-xs bg-gray-300" />
                    </div>
                  )}
                </div>

                <div className="absolute right-2 top-2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openEdit(tpl); }}
                    title="Edit template"
                    className="rounded bg-white/95 p-1.5 shadow-xs border border-gray-200 hover:bg-gray-50"
                    style={{ color: "#374151" }}
                  >
                    <Pencil size="0.8125rem" />
                  </button>
                  {templates.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); deleteTemplate(tpl.id); }}
                      title="Delete template"
                      className="rounded bg-white/95 p-1.5 shadow-xs border border-gray-200 hover:bg-red-50"
                      style={{ color: "#9ca3af" }}
                    >
                      <Trash2 size="0.8125rem" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                  <h3 className="xb-head text-sm text-black group-hover:text-[#3F6B16]">
                    {tpl.name || "Untitled template"}
                  </h3>
                  {tpl.description && (
                    <p className="mt-1 text-xs text-gray-500 line-clamp-2">{tpl.description}</p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-gray-500">
                  <span className="rounded bg-gray-100 px-2 py-0.5">{secCount} sections</span>
                  {hasCustomChrome && (
                    <span className="rounded bg-[#F1F8E6] px-2 py-0.5 text-[#3F6B16]">Client PDF Header/Footer</span>
                  )}
                  {drafts[tpl.id] && (
                    <span className="ml-auto text-[0.625rem] text-gray-400">Draft saved</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={openNew}
          className="flex min-h-[17.5rem] flex-col items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50/50 p-6 text-center transition-colors hover:border-[#92D050] hover:bg-[#F1F8E6]/40"
        >
          <div className="grid h-10 w-10 place-items-center rounded-full bg-white border border-gray-200 mb-2">
            <Plus size="1.25rem" style={{ color: "#4F7A1F" }} />
          </div>
          <span className="xb-head text-xs text-gray-700">Create new template</span>
          <span className="mt-1 text-[0.6875rem] text-gray-400">Fixed Master Header/Footer + flowing sections</span>
        </button>
      </div>

      {/* PDF Header & Footer Cropper Modal */}
      {pdfInspect && (
        <PdfHeaderFooterCropperModal
          inspected={pdfInspect}
          onConfirm={handleConfirmPdfCrop}
          onClose={() => setPdfInspect(null)}
        />
      )}
    </div>
  );
}

/* ==================== PDF HEADER & FOOTER CROPPER MODAL ==================== */

function PdfHeaderFooterCropperModal({ inspected, onConfirm, onClose }) {
  const defaultName = (inspected.fileName || "Client Report")
    .replace(/\.pdf$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();

  const [name, setName] = useState(defaultName);
  const [headerPct, setHeaderPct] = useState(10);
  const [footerPct, setFooterPct] = useState(7);
  const [detectSections, setDetectSections] = useState(true);

  const previewStrips = useMemo(
    () => sliceHeaderFooterFromCanvas(inspected.page1Canvas, headerPct, footerPct),
    [inspected.page1Canvas, headerPct, footerPct]
  );

  const handleConfirm = () => {
    const autoSections = detectSections
      ? buildSectionsFromPdfBlocks(inspected.allBlocks, {
          headerMaxY: Math.round((1123 * headerPct) / 100),
          footerMinY: Math.round((1123 * (100 - footerPct)) / 100),
        })
      : [];
    onConfirm({
      name,
      headerImage: previewStrips.headerImage,
      footerImage: previewStrips.footerImage,
      autoSections,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <div>
            <h3 className="xb-head text-sm text-black">Extract Client Header &amp; Footer from PDF</h3>
            <p className="text-[0.6875rem] text-gray-500">
              Adjust the green bars to capture the exact Header and Footer — they will repeat automatically on every page of your reports.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:bg-gray-100" style={{ color: "#6b7280" }}>
            <X size="1rem" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 overflow-y-auto p-5">
          {/* Left: Page 1 visual with Header/Footer crop bands */}
          <div className="md:col-span-6 flex justify-center bg-gray-100 rounded-lg p-3 border border-gray-200">
            <div className="relative w-full max-w-[21.25rem] bg-white shadow-sm overflow-hidden">
              <img src={inspected.page1PreviewUrl} alt="" className="block w-full h-auto" />
              {/* Header band */}
              {headerPct > 0 && (
                <div
                  className="pointer-events-none absolute inset-x-0 top-0"
                  style={{
                    height: `${headerPct}%`,
                    background: "rgba(146,208,80,0.22)",
                    borderBottom: `2px solid ${ACCENT}`,
                  }}
                >
                  <span className="absolute right-1.5 bottom-1 rounded bg-black/75 px-1.5 py-0.5 text-[0.5625rem] text-white xb-head">
                    Header ({headerPct}%)
                  </span>
                </div>
              )}
              {/* Footer band */}
              {footerPct > 0 && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0"
                  style={{
                    height: `${footerPct}%`,
                    background: "rgba(146,208,80,0.22)",
                    borderTop: `2px solid ${ACCENT}`,
                  }}
                >
                  <span className="absolute right-1.5 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[0.5625rem] text-white xb-head">
                    Footer ({footerPct}%)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Sliders + Live Cropped Strip Previews */}
          <div className="md:col-span-6 space-y-4 text-xs">
            <label className="block">
              <div className="mb-1 text-[0.6875rem] font-medium text-gray-700">Template name</div>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
              />
            </label>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="font-medium text-gray-700">Header height</span>
                <span className="text-gray-500">{headerPct}% of page</span>
              </div>
              <input
                type="range"
                min={0}
                max={25}
                value={headerPct}
                onChange={(e) => setHeaderPct(Number(e.target.value))}
                className="w-full"
              />
              {previewStrips.headerImage && (
                <div className="mt-1.5 rounded border border-gray-200 bg-white p-1">
                  <img src={previewStrips.headerImage} alt="Cropped header" className="w-full max-h-20 object-contain" />
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="font-medium text-gray-700">Footer height</span>
                <span className="text-gray-500">{footerPct}% of page</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                value={footerPct}
                onChange={(e) => setFooterPct(Number(e.target.value))}
                className="w-full"
              />
              {previewStrips.footerImage && (
                <div className="mt-1.5 rounded border border-gray-200 bg-white p-1">
                  <img src={previewStrips.footerImage} alt="Cropped footer" className="w-full max-h-16 object-contain" />
                </div>
              )}
            </div>

            <label className="flex items-start gap-2 rounded-md border border-gray-200 bg-gray-50 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={detectSections}
                onChange={(e) => setDetectSections(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="xb-head text-xs text-gray-800">Auto-detect headings &amp; text sections</div>
                <div className="text-[0.6875rem] text-gray-500">
                  Pre-populates the template with the headings and body text from this PDF ({inspected.numPages} page{inspected.numPages === 1 ? "" : "s"}). You can edit, reorder, or add image/table sections next.
                </div>
              </div>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded border border-gray-200 bg-white px-3 py-1.5 text-xs hover:bg-gray-100" style={{ color: "#4b5563" }}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="flex items-center gap-1.5 rounded px-4 py-1.5 text-xs xb-head"
            style={{ background: ACCENT, color: "#000" }}
          >
            <Check size="0.8125rem" /> Create Template from PDF
          </button>
        </div>
      </div>
    </div>
  );
}

/* ==================== LIVE WYSIWYG MASTER TEMPLATE BUILDER ==================== */

function MasterTemplateBuilder({ initial, project, program, onSave, onSaveAndUse, onCancel }) {
  const staticImgRef = useRef(null);
  const [tpl, setTpl] = useState(initial);
  const [selected, setSelected] = useState(null); // null (typography) | "header" | "footer" | section.id
  const [nameError, setNameError] = useState("");

  const typo = tpl.typography ?? {};
  const accent = tpl.master?.accentColor || ACCENT;
  const selectedSec = tpl.sections.find((s) => s.id === selected) ?? null;

  const patchMaster = (patch) => setTpl((prev) => ({ ...prev, master: { ...prev.master, ...patch } }));
  const patchTypo = (patch) => setTpl((prev) => ({ ...prev, typography: { ...prev.typography, ...patch } }));

  const addSection = (type) => {
    const nextSec = createMasterSection(type);
    setTpl((prev) => {
      const idx = prev.sections.findIndex((s) => s.id === selected);
      if (idx >= 0) {
        return { ...prev, sections: [...prev.sections.slice(0, idx + 1), nextSec, ...prev.sections.slice(idx + 1)] };
      }
      return { ...prev, sections: [...prev.sections, nextSec] };
    });
    setSelected(nextSec.id);
  };

  const updateSection = (id, patch) => {
    setTpl((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const removeSection = (id) => {
    setTpl((prev) => ({ ...prev, sections: prev.sections.filter((s) => s.id !== id) }));
    if (selected === id) setSelected(null);
  };

  const moveSection = (idx, dir) => {
    setTpl((prev) => {
      const list = [...prev.sections];
      const target = idx + dir;
      if (target < 0 || target >= list.length) return prev;
      [list[idx], list[target]] = [list[target], list[idx]];
      return { ...prev, sections: list };
    });
  };

  const submit = (andUse) => {
    if (!tpl.name.trim()) { setNameError("Please enter a template name."); return; }
    const cleaned = { ...tpl, name: tpl.name.trim(), description: (tpl.description || "").trim() };
    if (andUse) onSaveAndUse(cleaned);
    else onSave(cleaned);
  };

  const headingStyle = {
    fontSize: `${typo.headingSize ?? 15}px`,
    color: typo.headingColor || "#111827",
    fontWeight: 600,
    borderBottom: typo.headingUnderline !== false ? `2px solid ${accent}` : "none",
    paddingBottom: typo.headingUnderline !== false ? 4 : 0,
    marginBottom: 8,
  };

  const bodyStyle = {
    fontSize: `${typo.bodySize ?? 11.5}px`,
    color: typo.bodyColor || "#1F2937",
    lineHeight: typo.lineHeight ?? 1.5,
  };

  return (
    <div className="space-y-3">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={onCancel} className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-gray-100" style={{ color: "#4b5563" }}>
            <ArrowLeft size="0.875rem" /> Templates
          </button>
          <input
            type="text"
            value={tpl.name}
            onChange={(e) => { setTpl({ ...tpl, name: e.target.value }); setNameError(""); }}
            placeholder="Template name *"
            className={`w-52 rounded border px-2 py-1 text-xs xb-head outline-none ${nameError ? "border-red-400 bg-red-50" : "border-gray-200 focus:border-gray-400"}`}
          />

          <span className="mx-0.5 h-4 w-px bg-gray-200" />

          {/* Direct Insert Toolbar */}
          <button type="button" onClick={() => addSection("text")} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50">
            <Type size="0.75rem" /> + Paragraph
          </button>
          <button type="button" onClick={() => addSection("bullets")} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50">
            <List size="0.75rem" /> + Bullets
          </button>
          <button type="button" onClick={() => addSection("image")} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50">
            <ImageIcon size="0.75rem" /> + Image
          </button>
          <button type="button" onClick={() => addSection("photo_grid")} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50">
            <ImageIcon size="0.75rem" /> + Photo Grid
          </button>
          <button type="button" onClick={() => addSection("table")} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50">
            <Table2 size="0.75rem" /> + Table
          </button>
          <button type="button" onClick={() => addSection("page_break")} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50">
            <Scissors size="0.75rem" /> + Page Break
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={() => submit(false)} className="rounded border border-gray-200 bg-white px-3 py-1.5 text-xs hover:bg-gray-50">
            Save
          </button>
          <button type="button" onClick={() => submit(true)} className="flex items-center gap-1 rounded px-3.5 py-1.5 text-xs xb-head" style={{ background: ACCENT, color: "#000" }}>
            <Check size="0.8125rem" /> Save &amp; Use
          </button>
        </div>
      </div>

      {/* Main Workspace: Live WYSIWYG A4 Document + Right Inspector */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* Live Document Paper */}
        <div
          onClick={() => setSelected(null)}
          className="flex-1 min-w-0 w-full flex justify-center overflow-auto rounded-lg border border-gray-200 bg-gray-200/70 p-6"
          style={{ maxHeight: "78vh" }}
        >
          <div
            className="w-full max-w-[46.25rem] min-h-[61.25rem] bg-white shadow-lg flex flex-col justify-between px-10 py-8"
            style={{ fontFamily: typo.fontFamily || FONT_FAMILIES[0].value }}
          >
            <div>
              {/* Clickable Fixed Master Header */}
              <div
                onClick={(e) => { e.stopPropagation(); setSelected("header"); }}
                className="group relative cursor-pointer rounded-xs transition-all"
                style={{ outline: selected === "header" ? `2px solid ${ACCENT}` : "1px dashed transparent", outlineOffset: 4 }}
                title="Click to customize Master Header (repeats on every page)"
              >
                <MasterHeaderView master={tpl.master} project={project} program={program} month="November 2026" />
                <span className="pointer-events-none absolute right-1 top-1 hidden group-hover:inline rounded bg-black/70 px-1.5 py-0.5 text-[0.5625rem] text-white">
                  Master Header (every page)
                </span>
              </div>

              {/* Live Flowing Sections */}
              <div className="mt-4 space-y-4">
                {tpl.sections.length === 0 && (
                  <div className="rounded-md border border-dashed border-gray-300 py-12 text-center text-xs text-gray-400">
                    Click <strong>+ Paragraph</strong>, <strong>+ Bullets</strong>, <strong>+ Image</strong>, or <strong>+ Table</strong> above to add sections to your live document.
                  </div>
                )}

                {tpl.sections.map((sec, idx) => {
                  const isSel = selected === sec.id;
                  return (
                    <div
                      key={sec.id}
                      onClick={(e) => { e.stopPropagation(); setSelected(sec.id); }}
                      className="group relative rounded-xs transition-all cursor-pointer"
                      style={{
                        outline: isSel ? `2px solid ${ACCENT}` : "1px dashed transparent",
                        outlineOffset: 6,
                      }}
                    >
                      {/* Floating Section Quick Actions (Up / Down / Delete) */}
                      <div
                        className={`absolute -top-3 right-1 z-10 flex items-center gap-0.5 rounded border border-gray-200 bg-white px-1 py-0.5 shadow-xs ${
                          isSel ? "flex" : "hidden group-hover:flex"
                        }`}
                      >
                        {sec.type !== "page_break" && (
                          <span className="px-1 text-[0.5625rem] font-semibold" style={{ color: sec.editable !== false ? "#3F6B16" : "#6b7280" }}>
                            {sec.editable !== false ? "Fillable" : "Static"}{sec.required ? " *" : ""}
                          </span>
                        )}
                        <button type="button" disabled={idx === 0} onClick={(e) => { e.stopPropagation(); moveSection(idx, -1); }} className="rounded p-0.5 hover:bg-gray-100 disabled:opacity-30" style={{ color: "#374151" }}><ArrowUp size="0.6875rem" /></button>
                        <button type="button" disabled={idx === tpl.sections.length - 1} onClick={(e) => { e.stopPropagation(); moveSection(idx, 1); }} className="rounded p-0.5 hover:bg-gray-100 disabled:opacity-30" style={{ color: "#374151" }}><ArrowDown size="0.6875rem" /></button>
                        <button type="button" onClick={(e) => { e.stopPropagation(); removeSection(sec.id); }} className="rounded p-0.5 hover:bg-red-50" style={{ color: "#dc2626" }}><X size="0.6875rem" /></button>
                      </div>

                      {/* Actual Live Document Preview of Each Section */}
                      {sec.type === "page_break" ? (
                        <div className="flex items-center gap-2 py-2 text-[0.625rem] uppercase tracking-wider text-gray-400">
                          <div className="flex-1 border-t-2 border-dashed border-gray-300" />
                          <span>Page Break (new page with Master Header &amp; Footer)</span>
                          <div className="flex-1 border-t-2 border-dashed border-gray-300" />
                        </div>
                      ) : (
                        <>
                          {sec.showHeading !== false && (
                            isSel ? (
                              <input
                                type="text"
                                value={sec.heading || ""}
                                onChange={(e) => updateSection(sec.id, { heading: e.target.value })}
                                onClick={(e) => e.stopPropagation()}
                                style={{ ...headingStyle, width: "100%", outline: "none", background: "transparent" }}
                                placeholder="Section heading…"
                              />
                            ) : (
                              <h2 style={headingStyle}>{sec.heading || "Untitled Section"}</h2>
                            )
                          )}

                          {sec.type === "cover_title" && (
                            <h1 className="py-4 text-center font-bold text-black" style={{ fontSize: 19 }}>
                              {resolveMasterTokens(sec.defaultValue || "Monthly Project Status Report - {{project}} {{month}}", { projectName: project?.name, month: "November 2026" })}
                            </h1>
                          )}

                          {sec.type === "text" && (
                            <p style={{ ...bodyStyle, color: sec.defaultValue ? bodyStyle.color : "#9CA3AF" }}>
                              {sec.defaultValue || sec.placeholder || "Flowing text paragraph — expands naturally across pages without clipping."}
                            </p>
                          )}

                          {sec.type === "bullets" && (
                            <ul className="list-disc pl-5 space-y-1" style={{ ...bodyStyle, color: sec.defaultValue ? bodyStyle.color : "#9CA3AF" }}>
                              {(sec.defaultValue ? nonEmptyLines(sec.defaultValue) : [
                                sec.autoSource ? `Auto-filled from dashboard (${sec.autoSource.replace(/_/g, " ")})` : (sec.placeholder || "Bullet point 1 — flows across pages automatically"),
                                "Bullet point 2…",
                              ]).map((line, i) => <li key={i}>{line}</li>)}
                            </ul>
                          )}

                          {sec.type === "image" && (() => {
                            const dims = getAspectDims(sec.aspect);
                            const previewH = Math.round((dims.h / dims.w) * 660);
                            return sec.staticSrc ? (
                              <img src={sec.staticSrc} alt="" className="w-full rounded object-cover" style={{ height: Math.min(300, previewH) }} />
                            ) : (
                              <div
                                className="flex flex-col items-center justify-center rounded border-2 border-dashed border-gray-300 bg-gray-50 text-gray-400"
                                style={{ height: Math.min(260, previewH) }}
                              >
                                <ImageIcon size="1.375rem" />
                                <span className="mt-1 text-xs font-medium">{sec.heading || "Image Frame"} ({dims.label})</span>
                                <span className="text-[0.625rem]">Uploaded photo auto-crops to fit this exact frame</span>
                              </div>
                            );
                          })()}

                          {sec.type === "photo_grid" && (
                            <div className="space-y-2">
                              {sec.intro && <p style={bodyStyle}>{sec.intro}</p>}
                              <div className="grid grid-cols-2 gap-3">
                                {[1, 2].map((n) => (
                                  <div key={n} className="space-y-1">
                                    <div className="flex h-36 flex-col items-center justify-center rounded border-2 border-dashed border-gray-300 bg-gray-50 text-gray-400">
                                      <ImageIcon size="1.125rem" />
                                      <span className="mt-1 text-[0.6875rem]">Photo slot {n} (auto-crops 4:3)</span>
                                    </div>
                                    <div className="text-center text-[0.625rem] italic text-gray-400">Figure {n}: Caption…</div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {sec.type === "table" && (
                            <table className="w-full border-collapse text-[0.6875rem]">
                              <thead>
                                <tr style={{ backgroundColor: sec.headerBg || "#111827", color: "#FFFFFF" }}>
                                  {(sec.headers ?? []).map((h, ci) => (
                                    <th key={ci} className="border border-gray-300 px-2 py-1.5 text-left font-semibold">{h}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {[0, 1].map((ri) => (
                                  <tr key={ri} style={{ backgroundColor: ri % 2 === 1 ? "#F9FAFB" : "#FFFFFF" }}>
                                    {(sec.headers ?? []).map((_, ci) => (
                                      <td key={ci} className="border border-gray-200 px-2 py-1.5 text-gray-400">
                                        {ri === 0 && ci === 0 && sec.autoSource ? `Auto-filled (${sec.autoSource.replace(/_/g, " ")})` : "—"}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Clickable Fixed Master Footer */}
            <div
              onClick={(e) => { e.stopPropagation(); setSelected("footer"); }}
              className="group relative mt-8 cursor-pointer rounded-xs transition-all"
              style={{ outline: selected === "footer" ? `2px solid ${ACCENT}` : "1px dashed transparent", outlineOffset: 4 }}
              title="Click to customize Master Footer (pinned to bottom of every page)"
            >
              <MasterFooterView master={tpl.master} project={project} month="November 2026" />
              <span className="pointer-events-none absolute right-1 -top-4 hidden group-hover:inline rounded bg-black/70 px-1.5 py-0.5 text-[0.5625rem] text-white">
                Master Footer (every page)
              </span>
            </div>
          </div>
        </div>

        {/* Right Context Inspector */}
        <div className="w-full lg:w-76 shrink-0 rounded-lg border border-gray-200 bg-white p-4 space-y-3 text-xs max-h-[78vh] overflow-y-auto">
          {selected === "header" ? (
            <div className="space-y-3">
              <div className="xb-head text-xs uppercase tracking-wide text-gray-700 border-b border-gray-100 pb-2">
                Master Header (Every Page)
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => patchMaster({ headerMode: "wdrc" })} className="flex-1 rounded border py-1 text-[0.6875rem]" style={tpl.master.headerMode === "wdrc" ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}>WDRC</button>
                <button type="button" onClick={() => patchMaster({ headerMode: "built" })} className="flex-1 rounded border py-1 text-[0.6875rem]" style={tpl.master.headerMode === "built" ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}>Built-in</button>
                {tpl.master.headerImage && (
                  <button type="button" onClick={() => patchMaster({ headerMode: "image" })} className="flex-1 rounded border py-1 text-[0.6875rem]" style={tpl.master.headerMode === "image" ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}>PDF</button>
                )}
              </div>
              {tpl.master.headerMode === "built" ? (
                <>
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Title (supports {"{{project}}"})</div>
                    <input type="text" value={tpl.master.headerTitle || ""} onChange={(e) => patchMaster({ headerTitle: e.target.value })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                  </label>
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Subtitle (supports {"{{month}}"})</div>
                    <input type="text" value={tpl.master.headerSubtitle || ""} onChange={(e) => patchMaster({ headerSubtitle: e.target.value })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-[0.6875rem] text-gray-600">Bg <input type="color" value={tpl.master.headerBg || "#111827"} onChange={(e) => patchMaster({ headerBg: e.target.value })} className="h-5 w-6 cursor-pointer" /></label>
                    <label className="flex items-center gap-1.5 text-[0.6875rem] text-gray-600">Accent <input type="color" value={tpl.master.accentColor || ACCENT} onChange={(e) => patchMaster({ accentColor: e.target.value })} className="h-5 w-6 cursor-pointer" /></label>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                    <input type="checkbox" checked={tpl.master.showLogos !== false} onChange={(e) => patchMaster({ showLogos: e.target.checked })} />
                    Show consultant &amp; client logos
                  </label>
                </>
              ) : (
                <p className="text-[0.6875rem] text-gray-500">Using cropped Client PDF Header image. It will automatically repeat at the top of every page.</p>
              )}
            </div>
          ) : selected === "footer" ? (
            <div className="space-y-3">
              <div className="xb-head text-xs uppercase tracking-wide text-gray-700 border-b border-gray-100 pb-2">
                Master Footer (Every Page)
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => patchMaster({ footerMode: "wdrc" })} className="flex-1 rounded border py-1 text-[0.6875rem]" style={tpl.master.footerMode === "wdrc" ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}>WDRC</button>
                <button type="button" onClick={() => patchMaster({ footerMode: "built" })} className="flex-1 rounded border py-1 text-[0.6875rem]" style={tpl.master.footerMode === "built" ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}>Built-in</button>
                {tpl.master.footerImage && (
                  <button type="button" onClick={() => patchMaster({ footerMode: "image" })} className="flex-1 rounded border py-1 text-[0.6875rem]" style={tpl.master.footerMode === "image" ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}>PDF</button>
                )}
              </div>
              {tpl.master.footerMode === "built" ? (
                <>
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Left text</div>
                    <input type="text" value={tpl.master.footerLeft || ""} onChange={(e) => patchMaster({ footerLeft: e.target.value })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                  </label>
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Right text ({"{{page}}"} / {"{{pages}}"})</div>
                    <input type="text" value={tpl.master.footerRight || ""} onChange={(e) => patchMaster({ footerRight: e.target.value })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                  </label>
                </>
              ) : (
                <p className="text-[0.6875rem] text-gray-500">Using cropped Client PDF Footer image. It will stay pinned to the bottom of every page.</p>
              )}
            </div>
          ) : selectedSec ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                <span className="xb-head text-xs uppercase tracking-wide text-gray-700">
                  {SECTION_TYPES.find((t) => t.key === selectedSec.type)?.label || selectedSec.type}
                </span>
                <button type="button" onClick={() => removeSection(selectedSec.id)} className="rounded p-1 hover:bg-red-50" style={{ color: "#dc2626" }} title="Delete section">
                  <Trash2 size="0.8125rem" />
                </button>
              </div>

              {selectedSec.type !== "page_break" && (
                <>
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Section Heading</div>
                    <input type="text" value={selectedSec.heading || ""} onChange={(e) => updateSection(selectedSec.id, { heading: e.target.value })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                    <input type="checkbox" checked={selectedSec.showHeading !== false} onChange={(e) => updateSection(selectedSec.id, { showHeading: e.target.checked })} />
                    Show heading
                  </label>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => updateSection(selectedSec.id, { editable: true })} className="flex flex-1 items-center justify-center gap-1 rounded border py-1 text-[0.6875rem]" style={selectedSec.editable !== false ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}><Unlock size="0.625rem" /> Fillable</button>
                    <button type="button" onClick={() => updateSection(selectedSec.id, { editable: false, required: false })} className="flex flex-1 items-center justify-center gap-1 rounded border py-1 text-[0.6875rem]" style={selectedSec.editable === false ? { borderColor: "#111827", background: "#F3F4F6", color: "#111827", fontWeight: 600 } : { borderColor: "#e5e7eb", color: "#6b7280" }}><Lock size="0.625rem" /> Static</button>
                  </div>
                  {selectedSec.editable !== false && (
                    <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                      <input type="checkbox" checked={!!selectedSec.required} onChange={(e) => updateSection(selectedSec.id, { required: e.target.checked })} />
                      Required before PDF export
                    </label>
                  )}
                </>
              )}

              {(selectedSec.type === "text" || selectedSec.type === "bullets") && (
                <label className="block border-t border-gray-100 pt-2">
                  <div className="mb-1 text-[0.6875rem] text-gray-500">Default / Boilerplate Text</div>
                  <textarea
                    rows={3}
                    value={selectedSec.defaultValue || ""}
                    onChange={(e) => updateSection(selectedSec.id, { defaultValue: e.target.value })}
                    placeholder="Optional default text…"
                    className="w-full rounded border border-gray-200 p-1.5 text-xs outline-none"
                  />
                </label>
              )}

              {selectedSec.type === "bullets" && (
                <label className="block">
                  <div className="mb-1 text-[0.6875rem] text-gray-500">Auto-fill from dashboard</div>
                  <select value={selectedSec.autoSource || ""} onChange={(e) => updateSection(selectedSec.id, { autoSource: e.target.value })} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs">
                    <option value="">Manual entry</option>
                    <option value="actions">Open Actions (Next Period Focus)</option>
                    <option value="approvals_completed">Approvals — Completed</option>
                    <option value="approvals_underway">Approvals — Underway</option>
                  </select>
                </label>
              )}

              {selectedSec.type === "image" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <input
                    ref={staticImgRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const dims = getAspectDims(selectedSec.aspect);
                      const src = await cropImageFileToBox(f, dims.w, dims.h);
                      updateSection(selectedSec.id, { staticSrc: src });
                      e.target.value = "";
                    }}
                  />
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Fixed Frame Aspect Ratio</div>
                    <select value={selectedSec.aspect || "wide"} onChange={(e) => updateSection(selectedSec.id, { aspect: e.target.value })} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs">
                      {IMAGE_ASPECTS.filter((a) => a.key !== "card").map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
                    </select>
                  </label>
                  <button type="button" onClick={() => staticImgRef.current?.click()} className="flex w-full items-center justify-center gap-1 rounded border border-gray-200 py-1.5 text-xs hover:bg-gray-50">
                    <Upload size="0.75rem" /> {selectedSec.staticSrc ? "Replace standing image" : "Upload standing image"}
                  </button>
                  {selectedSec.staticSrc && (
                    <button type="button" onClick={() => updateSection(selectedSec.id, { staticSrc: "" })} className="w-full rounded border border-red-200 py-1 text-[0.6875rem] hover:bg-red-50" style={{ color: "#dc2626" }}>
                      Clear image
                    </button>
                  )}
                </div>
              )}

              {selectedSec.type === "photo_grid" && (
                <label className="block border-t border-gray-100 pt-2">
                  <div className="mb-1 text-[0.6875rem] text-gray-500">Default intro text</div>
                  <input type="text" value={selectedSec.intro || ""} onChange={(e) => updateSection(selectedSec.id, { intro: e.target.value })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                </label>
              )}

              {selectedSec.type === "table" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <label className="block">
                    <div className="mb-1 text-[0.6875rem] text-gray-500">Auto-fill from dashboard</div>
                    <select value={selectedSec.autoSource || ""} onChange={(e) => updateSection(selectedSec.id, { autoSource: e.target.value })} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs">
                      <option value="">Manual table</option>
                      <option value="risks">Top 5 Key Risks</option>
                      <option value="milestones_achieved">Milestones Achieved</option>
                      <option value="milestones_forecast">Forecast Milestones</option>
                    </select>
                  </label>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => updateSection(selectedSec.id, { headers: [...selectedSec.headers, `Col ${selectedSec.headers.length + 1}`], defaultRows: (selectedSec.defaultRows ?? []).map((r) => [...r, ""]) })} className="flex-1 rounded border border-gray-200 py-1 text-[0.6875rem] hover:bg-gray-50">+ Column</button>
                    {selectedSec.headers.length > 1 && (
                      <button type="button" onClick={() => updateSection(selectedSec.id, { headers: selectedSec.headers.slice(0, -1), defaultRows: (selectedSec.defaultRows ?? []).map((r) => r.slice(0, -1)) })} className="flex-1 rounded border border-gray-200 py-1 text-[0.6875rem] hover:bg-gray-50">- Column</button>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[0.625rem] text-gray-400">Column Headers</div>
                    {selectedSec.headers.map((h, ci) => (
                      <input key={ci} type="text" value={h} onChange={(e) => updateSection(selectedSec.id, { headers: selectedSec.headers.map((x, i) => (i === ci ? e.target.value : x)) })} className="w-full rounded border border-gray-200 px-2 py-1 text-[0.6875rem]" />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Default Inspector: Document Style & Typography */
            <div className="space-y-3">
              <div className="xb-head text-xs uppercase tracking-wide text-gray-700 border-b border-gray-100 pb-2">
                Document Typography &amp; Style
              </div>
              <label className="block">
                <div className="mb-1 text-[0.6875rem] text-gray-500">Description</div>
                <textarea rows={2} value={tpl.description || ""} onChange={(e) => setTpl({ ...tpl, description: e.target.value })} placeholder="Shown on the template card…" className="w-full rounded border border-gray-200 p-1.5 text-xs outline-none" />
              </label>
              <label className="block">
                <div className="mb-1 text-[0.6875rem] text-gray-500">Font Family</div>
                <select value={typo.fontFamily || FONT_FAMILIES[0].value} onChange={(e) => patchTypo({ fontFamily: e.target.value })} className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs">
                  {FONT_FAMILIES.map((f) => <option key={f.label} value={f.value}>{f.label}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <div className="mb-1 text-[0.6875rem] text-gray-500">Heading Size</div>
                  <input type="number" min={11} max={24} value={typo.headingSize ?? 15} onChange={(e) => patchTypo({ headingSize: Number(e.target.value) || 15 })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                </label>
                <label className="block">
                  <div className="mb-1 text-[0.6875rem] text-gray-500">Body Size</div>
                  <input type="number" min={9} max={16} step={0.5} value={typo.bodySize ?? 11.5} onChange={(e) => patchTypo({ bodySize: Number(e.target.value) || 11.5 })} className="w-full rounded border border-gray-200 px-2 py-1 text-xs" />
                </label>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-[0.6875rem] text-gray-600">Heading <input type="color" value={typo.headingColor || "#111827"} onChange={(e) => patchTypo({ headingColor: e.target.value })} className="h-5 w-6 cursor-pointer" /></label>
                <label className="flex items-center gap-1.5 text-[0.6875rem] text-gray-600">Body <input type="color" value={typo.bodyColor || "#1F2937"} onChange={(e) => patchTypo({ bodyColor: e.target.value })} className="h-5 w-6 cursor-pointer" /></label>
                <label className="flex items-center gap-1.5 text-[0.6875rem] text-gray-600">Accent <input type="color" value={accent} onChange={(e) => patchMaster({ accentColor: e.target.value })} className="h-5 w-6 cursor-pointer" /></label>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                <input type="checkbox" checked={typo.headingUnderline !== false} onChange={(e) => patchTypo({ headingUnderline: e.target.checked })} />
                Accent rule under headings
              </label>
              <p className="rounded bg-gray-50 p-2.5 text-[0.6875rem] text-gray-500 leading-relaxed">
                Click the <strong>Header</strong>, <strong>Footer</strong>, or any <strong>Section</strong> directly on the live document to edit its settings.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ==================== FILL & EXPORT PDF (FLOWING) ==================== */

function MasterTemplateFiller({ template, project, program, savedValues, onSaveValues, onEditTemplate, onBack }) {
  const printRef = useRef(null);
  const [showPreview, setShowPreview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [missingIds, setMissingIds] = useState([]);
  const [notice, setNotice] = useState("");

  const values = useMemo(() => {
    const initial = buildMasterDraft(template, project);
    return savedValues ? { ...initial, ...savedValues } : initial;
  }, [template, project, savedValues]);

  const setFieldValue = (key, val) => {
    const next = { ...values, [key]: val };
    onSaveValues(next);
    if (missingIds.includes(key)) setMissingIds((prev) => prev.filter((id) => id !== key));
  };

  const handleSyncDashboard = () => {
    const fresh = buildMasterDraft(template, project);
    const merged = { ...values };
    for (const sec of template.sections) {
      if (sec.autoSource) merged[sec.id] = fresh[sec.id];
    }
    onSaveValues(merged);
    setNotice("Auto-filled sections refreshed from live dashboard data.");
    setTimeout(() => setNotice(""), 3500);
  };

  const handleReset = () => {
    onSaveValues(buildMasterDraft(template, project));
    setMissingIds([]);
    setNotice("Draft reset to template defaults.");
    setTimeout(() => setNotice(""), 2500);
  };

  const handleExportPdf = async () => {
    const missing = validateMasterDraft(template, values);
    if (missing.length > 0) {
      setMissingIds(missing.map((m) => m.id));
      setShowPreview(false);
      setNotice(`Please fill in required section${missing.length === 1 ? "" : "s"}: ${missing.map((m) => m.label).join(", ")}`);
      return;
    }
    setMissingIds([]);
    setExporting(true);
    setNotice("");
    try {
      const { exportPdf, EXPORT_PRESETS } = await import("./exportPdf.js");
      const safeName = `${project.name || "Project"} - ${template.name || "Report"}`
        .replace(/[<>:"/\\|?*]+/g, "")
        .trim();
      await exportPdf(printRef.current, `${safeName}.pdf`, EXPORT_PRESETS.standard);
    } catch (e) {
      setNotice(`PDF export failed: ${e.message || "unknown error"}`);
    } finally {
      setExporting(false);
    }
  };

  const hasAuto = (template.sections ?? []).some((s) => Boolean(s.autoSource));

  return (
    <div className="max-w-5xl space-y-4">
      {/* Top Action Bar */}
      <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button type="button" onClick={onBack} className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-gray-100" style={{ color: "#4b5563" }}>
              <ArrowLeft size="0.875rem" /> Templates
            </button>
            <span className="text-gray-300">/</span>
            <h2 className="xb-head text-sm text-black truncate">{template.name}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={values.__month || ""}
              onChange={(e) => setFieldValue("__month", e.target.value)}
              placeholder="Reporting month"
              className="w-32 rounded border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-gray-400"
              title="Reporting month ({{month}})"
            />
            <button type="button" onClick={onEditTemplate} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50">
              <Pencil size="0.75rem" /> Customize
            </button>
            {hasAuto && (
              <button type="button" onClick={handleSyncDashboard} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50">
                <RefreshCw size="0.75rem" /> Sync dashboard
              </button>
            )}
            <button type="button" onClick={handleReset} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50">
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
              <Eye size="0.75rem" /> {showPreview ? "Back to Edit" : "Preview"}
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
          <div className={`mt-2.5 flex items-center gap-2 rounded px-3 py-1.5 text-xs ${missingIds.length > 0 ? "bg-red-50 text-red-700" : "bg-[#F1F8E6] text-[#3F6B16]"}`}>
            {missingIds.length > 0 && <AlertCircle size="0.8125rem" className="shrink-0" />}
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Document Editor or Preview */}
      {!showPreview ? (
        <div className="rounded-lg border border-gray-200 bg-white overflow-hidden shadow-xs">
          {/* Locked Master Header Preview */}
          <div className="border-b border-gray-200 bg-gray-50/50 px-6 pt-5 pb-3">
            <MasterHeaderView master={template.master} project={project} program={program} month={values.__month} />
          </div>

          {/* Flowing Sections Form */}
          <div className="space-y-5 p-6">
            {template.sections.map((sec) => {
              if (sec.type === "page_break") {
                return (
                  <div key={sec.id} className="flex items-center gap-2 py-1 text-[0.625rem] uppercase tracking-wider text-gray-400">
                    <div className="flex-1 border-t border-dashed border-gray-300" />
                    <span>Page Break</span>
                    <div className="flex-1 border-t border-dashed border-gray-300" />
                  </div>
                );
              }
              const isMissing = missingIds.includes(sec.id);
              return (
                <div
                  key={sec.id}
                  className={`rounded-md border p-4 ${isMissing ? "border-red-300 bg-red-50/20" : "border-gray-200 bg-white"}`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="xb-head text-sm text-black">
                        {sec.heading}
                        {sec.required && <span className="ml-1 text-red-500">*</span>}
                      </span>
                      {sec.editable === false && (
                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[0.625rem] text-gray-500">Locked</span>
                      )}
                    </div>
                    {sec.autoSource && (
                      <span className="flex items-center gap-1 rounded bg-[#F1F8E6] px-2 py-0.5 text-[0.625rem] text-[#3F6B16]">
                        <Sparkles size="0.625rem" /> Auto-filled
                      </span>
                    )}
                  </div>
                  <MasterSectionInput
                    sec={sec}
                    value={values[sec.id]}
                    onChange={(v) => setFieldValue(sec.id, v)}
                  />
                </div>
              );
            })}
          </div>

          {/* Locked Master Footer Preview */}
          <div className="border-t border-gray-200 bg-gray-50/50 px-6 py-3">
            <MasterFooterView master={template.master} project={project} month={values.__month} />
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white p-8 shadow-xs">
          <PrintableMasterDocument
            template={template}
            project={project}
            program={program}
            values={values}
            forExport={false}
          />
        </div>
      )}

      {/* Hidden Paginated Export Container for exportPdf.js */}
      <div ref={printRef} className="hidden">
        <PrintableMasterDocument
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

function MasterSectionInput({ sec, value, onChange }) {
  const fileRef = useRef(null);
  const locked = sec.editable === false;

  if (sec.type === "cover_title") {
    return (
      <input
        type="text"
        disabled={locked}
        value={String(value ?? "")}
        onChange={(e) => onChange(e.target.value)}
        placeholder={sec.placeholder || "Monthly Project Status Report - Project Name Month Year"}
        className="w-full rounded border border-gray-200 bg-white px-3 py-2 text-sm font-semibold outline-none focus:border-gray-400"
      />
    );
  }

  if (sec.type === "text" || sec.type === "bullets") {
    const str = String(value ?? "");
    const rows = Math.max(sec.type === "bullets" ? 4 : 3, Math.min(18, str.split("\n").length + 1));
    return (
      <textarea
        rows={rows}
        disabled={locked}
        value={str}
        onChange={(e) => onChange(e.target.value)}
        placeholder={sec.placeholder || (sec.type === "bullets" ? "One bullet per line…" : "Enter text…")}
        className="w-full rounded border border-gray-200 bg-white p-2.5 text-xs leading-relaxed outline-none focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-500"
      />
    );
  }

  if (sec.type === "image") {
    const imgObj = value ?? { src: sec.staticSrc || "", caption: sec.caption || "" };
    const dims = getAspectDims(sec.aspect);
    const handleFile = async (f) => {
      if (!f || !f.type.startsWith("image/")) return;
      const cropped = await cropImageFileToBox(f, dims.w, dims.h);
      onChange({ ...imgObj, src: cropped });
    };
    return (
      <div className="space-y-2">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ""; }} />
        {imgObj.src ? (
          <div className="group relative overflow-hidden rounded border border-gray-200 bg-gray-50">
            <img src={imgObj.src} alt="" className="w-full max-h-72 object-cover" />
            {!locked && (
              <div className="absolute right-2 top-2 hidden group-hover:flex gap-1">
                <button type="button" onClick={() => fileRef.current?.click()} className="rounded bg-black/75 px-2.5 py-1 text-xs" style={{ color: "#fff" }}>Replace</button>
                <button type="button" onClick={() => onChange({ ...imgObj, src: "" })} className="rounded bg-black/75 p-1" style={{ color: "#fff" }}><X size="0.8125rem" /></button>
              </div>
            )}
          </div>
        ) : (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); if (!locked) handleFile(e.dataTransfer.files?.[0]); }}
            onClick={() => !locked && fileRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-gray-300 py-8 text-center hover:bg-gray-50"
          >
            <ImageIcon size="1.25rem" className="text-gray-400 mb-1" />
            <span className="text-xs text-gray-500">Click or drop image · auto-crops to {dims.label}</span>
          </div>
        )}
        {!locked && (
          <input
            type="text"
            value={imgObj.caption || ""}
            onChange={(e) => onChange({ ...imgObj, caption: e.target.value })}
            placeholder="Optional figure caption…"
            className="w-full rounded border border-gray-200 px-2.5 py-1 text-xs outline-none"
          />
        )}
      </div>
    );
  }

  if (sec.type === "photo_grid") {
    const grid = value ?? { intro: sec.intro || "", photos: [] };
    const cardDims = getAspectDims("card");
    const handleFiles = async (fileList) => {
      const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      const added = await Promise.all(
        files.map(async (f) => ({
          id: makeId("ph"),
          src: await cropImageFileToBox(f, cardDims.w, cardDims.h),
          caption: "",
        }))
      );
      onChange({ ...grid, photos: [...(grid.photos ?? []), ...added] });
    };
    return (
      <div className="space-y-2.5">
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }} />
        <input
          type="text"
          disabled={locked}
          value={grid.intro || ""}
          onChange={(e) => onChange({ ...grid, intro: e.target.value })}
          placeholder="Intro sentence for photos…"
          className="w-full rounded border border-gray-200 bg-gray-50/50 px-2.5 py-1.5 text-xs outline-none focus:bg-white"
        />
        {(grid.photos ?? []).length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {grid.photos.map((ph, i) => (
              <div key={ph.id} className="overflow-hidden rounded border border-gray-200 bg-gray-50">
                <div className="relative h-40">
                  <img src={ph.src} alt="" className="h-full w-full object-cover" />
                  {!locked && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...grid, photos: grid.photos.filter((x) => x.id !== ph.id) })}
                      className="absolute right-1.5 top-1.5 rounded bg-black/70 p-1"
                      style={{ color: "#fff" }}
                    >
                      <X size="0.6875rem" />
                    </button>
                  )}
                  <span className="absolute left-1.5 bottom-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[0.625rem] text-white xb-head">
                    Figure {i + 1}
                  </span>
                </div>
                <div className="p-2">
                  <input
                    type="text"
                    disabled={locked}
                    value={ph.caption || ""}
                    onChange={(e) => onChange({
                      ...grid,
                      photos: grid.photos.map((x) => (x.id === ph.id ? { ...x, caption: e.target.value } : x)),
                    })}
                    placeholder={`Caption for Figure ${i + 1}…`}
                    className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
        {!locked && (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}
            onClick={() => fileRef.current?.click()}
            className="flex cursor-pointer items-center justify-center gap-1.5 rounded border border-dashed border-gray-300 py-3 text-xs text-gray-500 hover:bg-gray-50"
          >
            <Upload size="0.8125rem" /> Drop or click to add progress photos (auto-cropped to 4:3 grid)
          </div>
        )}
      </div>
    );
  }

  if (sec.type === "table") {
    const headers = sec.headers ?? [];
    const rows = Array.isArray(value) ? value : (sec.defaultRows ?? []);
    return (
      <div className="space-y-2 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr style={{ background: sec.headerBg || "#111827", color: "#fff" }}>
              {headers.map((h, ci) => (
                <th key={ci} className="border border-gray-300 px-2 py-1.5 text-left font-semibold">{h}</th>
              ))}
              {!locked && <th className="w-7 border border-gray-300" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((rArr, ri) => (
              <tr key={ri} className="even:bg-gray-50">
                {headers.map((_, ci) => (
                  <td key={ci} className="border border-gray-200 p-0">
                    <input
                      type="text"
                      disabled={locked}
                      value={rArr?.[ci] ?? ""}
                      onChange={(e) => onChange(rows.map((r, rIdx) => (
                        rIdx === ri ? headers.map((__, cIdx) => (cIdx === ci ? e.target.value : (r?.[cIdx] ?? ""))) : r
                      )))}
                      className="w-full bg-transparent px-2 py-1.5 text-xs outline-none"
                    />
                  </td>
                ))}
                {!locked && (
                  <td className="border border-gray-200 text-center">
                    <button type="button" onClick={() => onChange(rows.filter((_, rIdx) => rIdx !== ri))} style={{ color: "#9ca3af" }}>
                      <X size="0.75rem" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!locked && (
          <button
            type="button"
            onClick={() => onChange([...rows, headers.map((_, i) => (i === 0 && sec.autoSource === "risks" ? String(rows.length + 1) : ""))])}
            className="flex items-center gap-1 text-xs text-gray-600 hover:text-black"
          >
            <Plus size="0.75rem" /> Add row
          </button>
        )}
      </div>
    );
  }

  return null;
}

/* ==================== SHARED MASTER HEADER / FOOTER & PRINT VIEW ==================== */

function MasterHeaderView({ master, project, program, month }) {
  const m = master ?? {};
  const L = program?.logos ?? {};
  if (m.headerMode === "wdrc") {
    return <WdrcHeader />;
  }
  if (m.headerMode === "image" && m.headerImage) {
    return (
      <div className="mb-3">
        <img src={m.headerImage} alt="" className="block w-full h-auto" />
      </div>
    );
  }
  const title = resolveMasterTokens(m.headerTitle || "Project Status Report - {{project}}", { projectName: project?.name, month });
  const sub = resolveMasterTokens(m.headerSubtitle || "{{month}}", { projectName: project?.name, month });
  return (
    <div
      className="mb-4 flex items-center justify-between px-4 py-3 rounded-xs"
      style={{
        backgroundColor: m.headerBg || "#111827",
        color: m.headerColor || "#FFFFFF",
        borderBottom: `4px solid ${m.accentColor || ACCENT}`,
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        {m.showLogos !== false && (
          L.consultant
            ? <img src={L.consultant} alt="" className="h-7 object-contain shrink-0" />
            : <span className="inline-grid h-7 w-7 shrink-0 place-items-center rounded text-xs font-bold" style={{ background: m.accentColor || ACCENT, color: "#000" }}>XB</span>
        )}
        <div className="min-w-0">
          <div className="font-semibold text-sm leading-tight truncate">{title}</div>
          {sub && <div className="text-[0.6875rem] opacity-80">{sub}</div>}
        </div>
      </div>
      {m.showLogos !== false && L.client && (
        <img src={L.client} alt="" className="h-7 object-contain shrink-0 ml-3" />
      )}
    </div>
  );
}

function MasterFooterView({ master, project, month }) {
  const m = master ?? {};
  if (m.footerMode === "wdrc") {
    return <WdrcFooter />;
  }
  if (m.footerMode === "image" && m.footerImage) {
    return (
      <div className="mt-3 pt-1">
        <img src={m.footerImage} alt="" className="block w-full h-auto" />
      </div>
    );
  }
  const left = resolveMasterTokens(m.footerLeft || "{{project}} · Confidential", { projectName: project?.name, month });
  const right = m.footerRight || "Page {{page}} of {{pages}}";
  return (
    <div className="mt-4 flex items-center justify-between border-t border-gray-300 pt-2 text-[0.625rem] text-gray-500">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}

function PrintableMasterDocument({ template, project, program, values, forExport }) {
  const typo = template.typography ?? {};
  const accent = template.master?.accentColor || ACCENT;
  const month = values.__month;
  let figNum = 1;

  const headingStyle = {
    fontSize: `${typo.headingSize ?? 15}px`,
    color: typo.headingColor || "#111827",
    fontWeight: 600,
    borderBottom: typo.headingUnderline !== false ? `2px solid ${accent}` : "none",
    paddingBottom: typo.headingUnderline !== false ? 4 : 0,
    marginBottom: 8,
    marginTop: 14,
  };

  const bodyStyle = {
    fontSize: `${typo.bodySize ?? 11.5}px`,
    color: typo.bodyColor || "#1F2937",
    lineHeight: typo.lineHeight ?? 1.5,
  };

  const headerNode = <MasterHeaderView master={template.master} project={project} program={program} month={month} />;
  const footerNode = <MasterFooterView master={template.master} project={project} month={month} />;

  return (
    <div style={{ fontFamily: typo.fontFamily || FONT_FAMILIES[0].value, color: bodyStyle.color }}>
      {forExport && <div data-pdf-header-template className="hidden">{headerNode}</div>}
      {forExport && <div data-pdf-footer-template className="hidden">{footerNode}</div>}

      <section className="pdf-page">
        <div data-pdf-block="atomic">{headerNode}</div>

        {template.sections.map((sec) => {
          if (sec.type === "page_break") {
            return forExport
              ? <div key={sec.id} data-pdf-block="page-break" />
              : <div key={sec.id} className="my-4 border-t-2 border-dashed border-gray-300 text-center text-[0.625rem] text-gray-400 pt-1">Page Break</div>;
          }

          const val = values[sec.id];

          if (sec.type === "cover_title") {
            const titleText = String(val ?? "").trim();
            if (!titleText) return null;
            return (
              <div key={sec.id} data-pdf-block="atomic" className="my-5 text-center">
                <h1 className="font-bold text-black" style={{ fontSize: 19 }}>{titleText}</h1>
              </div>
            );
          }

          if (sec.type === "text") {
            const paras = String(val ?? "").split(/\n+/).map((p) => p.trim()).filter(Boolean);
            if (paras.length === 0) return null;
            return (
              <div key={sec.id} data-pdf-block="flow" className="mb-3">
                {sec.showHeading !== false && <h2 data-pdf-flow-label style={headingStyle}>{sec.heading}</h2>}
                <div data-pdf-flow-list className="space-y-2">
                  {paras.map((p, i) => (
                    <p key={i} data-pdf-flow-item style={bodyStyle}>{p}</p>
                  ))}
                </div>
              </div>
            );
          }

          if (sec.type === "bullets") {
            const items = nonEmptyLines(val);
            if (items.length === 0) return null;
            return (
              <div key={sec.id} data-pdf-block="flow" className="mb-3">
                {sec.showHeading !== false && <h2 data-pdf-flow-label style={headingStyle}>{sec.heading}</h2>}
                <ul data-pdf-flow-list className="list-disc pl-5 space-y-1">
                  {items.map((item, i) => (
                    <li key={i} data-pdf-flow-item style={bodyStyle}>{item}</li>
                  ))}
                </ul>
              </div>
            );
          }

          if (sec.type === "image") {
            const src = val?.src || sec.staticSrc;
            if (!src) return null;
            const n = val?.caption ? figNum++ : null;
            return (
              <div key={sec.id} data-pdf-block="atomic" className="mb-3">
                {sec.showHeading && <h2 style={headingStyle}>{sec.heading}</h2>}
                <img src={src} alt="" className="w-full rounded object-cover" style={{ maxHeight: 340 }} />
                {val?.caption && (
                  <p className="mt-1 text-center italic text-[0.625rem] text-gray-500">
                    Figure {n}: {val.caption}
                  </p>
                )}
              </div>
            );
          }

          if (sec.type === "photo_grid") {
            const photos = (val?.photos ?? []).filter((p) => p?.src);
            if (photos.length === 0) return null;
            const isSingle = sec.layout === "single";
            const step = isSingle ? 1 : 2;
            const chunks = [];
            for (let i = 0; i < photos.length; i += step) chunks.push(photos.slice(i, i + step));
            return chunks.map((chunk, chunkIdx) => (
              <div key={`${sec.id}-${chunkIdx}`} data-pdf-block="atomic" className="mb-3">
                {chunkIdx === 0 && sec.showHeading !== false && <h2 style={headingStyle}>{sec.heading}</h2>}
                {chunkIdx === 0 && val?.intro?.trim() && <p className="mb-2" style={bodyStyle}>{val.intro}</p>}
                <div className={`grid gap-3 ${chunk.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {chunk.map((ph) => {
                    const n = figNum++;
                    return (
                      <figure key={ph.id} className="space-y-1">
                        <img
                          src={ph.src}
                          alt=""
                          className="w-full rounded object-cover"
                          style={{ maxHeight: isSingle ? 380 : 230 }}
                        />
                        <figcaption className={`italic text-[0.6563rem] text-gray-800 ${isSingle ? "text-left" : "text-center"}`}>
                          Figure {n}: {ph.caption || "Site progress photo."}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              </div>
            ));
          }

          if (sec.type === "table") {
            const rows = (Array.isArray(val) ? val : []).filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
            if (rows.length === 0) return null;
            const headers = sec.headers ?? [];
            return (
              <div key={sec.id} data-pdf-block="group" className="mb-3">
                {sec.showHeading !== false && <h2 data-pdf-group-label style={headingStyle}>{sec.heading}</h2>}
                {sec.intro && (
                  <p className="mb-2 whitespace-pre-wrap" style={bodyStyle}>{sec.intro}</p>
                )}
                <table className="w-full border-collapse text-[0.6563rem]">
                  <thead>
                    <tr style={{ backgroundColor: sec.headerBg || "#111827", color: "#FFFFFF" }}>
                      {headers.map((h, ci) => (
                        <th key={ci} className="border border-gray-800 px-2 py-1.5 text-left font-semibold">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((rArr, ri) => (
                      <tr key={ri} data-pdf-row style={{ backgroundColor: "#FFFFFF" }}>
                        {headers.map((_, ci) => (
                          <td key={ci} className="border border-gray-800 px-2 py-1.5 align-top">{rArr?.[ci] ?? ""}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {sec.note && (
                  <p className="mt-2" style={bodyStyle}>{sec.note}</p>
                )}
              </div>
            );
          }

          return null;
        })}

        {!forExport && footerNode}
      </section>
    </div>
  );
}
