import { useState, useRef, useEffect, useMemo } from "react";
import {
  Plus, Pencil, Trash2, ArrowLeft, Download, Type, Image as ImageIcon,
  Square, Copy, Layers, Upload, X, Check, RotateCcw, AlertCircle,
  Bold, Italic, Underline, AlignLeft, AlignCenter, AlignRight, Lock, Unlock,
  Undo2, Redo2, Grid3X3, Table2, Sparkles, PanelBottom, Stamp,
  AlignHorizontalJustifyStart, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd,
  Maximize2, ArrowDownToLine, MousePointer2,
} from "lucide-react";
import {
  PAGE_W,
  PAGE_H,
  ACCENT,
  FONT_FAMILIES,
  makeId,
  createTextElement,
  createImageElement,
  createRectElement,
  createTableElement,
  createCalloutElement,
  createBlankPage,
  createBlankCanvasTemplate,
  createDefaultCanvasTemplates,
  cropImageFileToBox,
  validateCanvasDraft,
} from "./canvasTemplateModel.js";
import { exportCanvasPagesToPdf } from "./canvasPdfExport.js";
import { importDocumentAsCanvasTemplate } from "./documentTemplateImport.js";

const SNAP = 4;
const snap = (v) => Math.round(v / SNAP) * SNAP;
const MAX_HISTORY = 40;

const COLOR_PRESETS = [
  "#111827", "#374151", "#6B7280", "#FFFFFF",
  ACCENT, "#3F6B16", "#F1F8E6", "#F8FAFC", "#FEF6F6", "#DBEAFE", "transparent",
];

const PAGE_BG_PRESETS = [
  { label: "White", value: "#FFFFFF" },
  { label: "Soft Gray", value: "#F8FAFC" },
  { label: "Warm Paper", value: "#FAF9F6" },
  { label: "Dark Cover", value: "#111827" },
];

function getCanvasTemplates(raw) {
  if (Array.isArray(raw)) {
    const canvasOnes = raw.filter((t) => t?.kind === "canvas" && Array.isArray(t.pages));
    if (canvasOnes.length > 0) return canvasOnes;
  }
  return createDefaultCanvasTemplates();
}

export default function ReportCanvasStudio({ project, program, onUpdateTemplates, onUpdateDrafts }) {
  const docImportRef = useRef(null);
  const templates = useMemo(() => getCanvasTemplates(project.reportTemplates), [project.reportTemplates]);
  const drafts = project.reportDrafts ?? {};

  const [mode, setMode] = useState("landing"); // "landing" | "edit" | "fill"
  const [activeId, setActiveId] = useState(null);
  const [editingTpl, setEditingTpl] = useState(null);
  const [importingDoc, setImportingDoc] = useState(false);
  const [importError, setImportError] = useState("");

  const activeTemplate = templates.find((t) => t.id === activeId) ?? null;

  const handleImportDoc = async (file) => {
    if (!file) return;
    setImportingDoc(true);
    setImportError("");
    try {
      const tpl = await importDocumentAsCanvasTemplate(file);
      setEditingTpl(tpl);
      setMode("edit");
    } catch (e) {
      setImportError(e.message || `Could not import "${file.name}".`);
    } finally {
      setImportingDoc(false);
      if (docImportRef.current) docImportRef.current.value = "";
    }
  };

  const openNew = () => {
    setEditingTpl(createBlankCanvasTemplate());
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
    onUpdateTemplates(next.length ? next : createDefaultCanvasTemplates());
    if (activeId === id) {
      setActiveId(null);
      setMode("landing");
    }
  };

  if (mode === "edit" && editingTpl) {
    return (
      <CanvasTemplateEditor
        initial={editingTpl}
        projectName={project.name}
        program={program}
        onSave={(t) => saveTemplate(t, false)}
        onSaveAndUse={(t) => saveTemplate(t, true)}
        onCancel={() => { setEditingTpl(null); setMode("landing"); }}
      />
    );
  }

  if (mode === "fill" && activeTemplate) {
    return (
      <CanvasTemplateFiller
        template={activeTemplate}
        projectName={project.name}
        savedValues={drafts[activeTemplate.id] ?? {}}
        onSaveValues={(vals) => onUpdateDrafts({ ...drafts, [activeTemplate.id]: vals })}
        onEditTemplate={() => openEdit(activeTemplate)}
        onBack={() => setMode("landing")}
      />
    );
  }

  // LANDING PAGE: Visual Template Gallery
  return (
    <div className="max-w-6xl space-y-5">
      <input
        ref={docImportRef}
        type="file"
        accept=".pdf"
        className="hidden"
        onChange={(e) => handleImportDoc(e.target.files?.[0])}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="xb-head text-lg text-black">Report Templates</h2>
          <p className="text-xs text-gray-500">
            Upload a client PDF report to preserve its exact headers, footers &amp; layout, then replace specific text or images with fillable boxes — or build a template from scratch.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={importingDoc}
            onClick={() => docImportRef.current?.click()}
            className="flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs xb-head hover:bg-gray-50 disabled:opacity-50"
            title="Upload an existing client PDF report and turn it into a reusable template"
          >
            <Upload size={14} /> {importingDoc ? "Importing PDF…" : "Upload PDF"}
          </button>
          <button
            type="button"
            onClick={openNew}
            className="flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs xb-head shadow-2xs"
            style={{ background: ACCENT, color: "#000" }}
          >
            <Plus size={15} /> New template
          </button>
        </div>
      </div>

      {importError && (
        <div className="flex items-center justify-between rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>{importError}</span>
          <button type="button" onClick={() => setImportError("")}><X size={13} /></button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {templates.map((tpl) => {
          const firstPage = tpl.pages?.[0];
          const fillableCount = (tpl.pages ?? []).reduce(
            (n, pg) => n + (pg.elements ?? []).filter((e) => e.editable).length,
            0
          );
          return (
            <div
              key={tpl.id}
              onClick={() => openFill(tpl)}
              className="group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-gray-200 bg-white transition-all hover:border-[#92D050] hover:shadow-md"
            >
              <div className="relative flex justify-center bg-gray-100 py-4 border-b border-gray-200 overflow-hidden">
                <div
                  className="relative shadow-sm overflow-hidden pointer-events-none"
                  style={{
                    width: 175,
                    height: Math.round(175 * (PAGE_H / PAGE_W)),
                    backgroundColor: firstPage?.bg || "#FFFFFF",
                  }}
                >
                  <div
                    style={{
                      width: PAGE_W,
                      height: PAGE_H,
                      transform: `scale(${175 / PAGE_W})`,
                      transformOrigin: "top left",
                      position: "relative",
                    }}
                  >
                    {firstPage && <StaticPagePreview page={firstPage} values={drafts[tpl.id]} />}
                  </div>
                </div>

                <div className="absolute right-2 top-2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openEdit(tpl); }}
                    title="Edit template layout"
                    className="rounded bg-white/95 p-1.5 shadow-xs border border-gray-200 hover:bg-gray-50"
                    style={{ color: "#374151" }}
                  >
                    <Pencil size={13} />
                  </button>
                  {templates.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); deleteTemplate(tpl.id); }}
                      title="Delete template"
                      className="rounded bg-white/95 p-1.5 shadow-xs border border-gray-200 hover:bg-red-50"
                      style={{ color: "#9ca3af" }}
                    >
                      <Trash2 size={13} />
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
                <div className="mt-3 flex items-center gap-2 text-[11px] text-gray-500">
                  <span className="rounded bg-gray-100 px-2 py-0.5">
                    {tpl.pages?.length ?? 1} page{(tpl.pages?.length ?? 1) === 1 ? "" : "s"}
                  </span>
                  <span className="rounded bg-[#F1F8E6] px-2 py-0.5 text-[#3F6B16]">
                    {fillableCount} fillable box{fillableCount === 1 ? "" : "es"}
                  </span>
                </div>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={openNew}
          className="flex min-h-[340px] flex-col items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50/50 p-6 text-center transition-colors hover:border-[#92D050] hover:bg-[#F1F8E6]/40"
        >
          <div className="grid h-10 w-10 place-items-center rounded-full bg-white border border-gray-200 mb-2">
            <Plus size={20} style={{ color: "#4F7A1F" }} />
          </div>
          <span className="xb-head text-xs text-gray-700">Create visual template</span>
          <span className="mt-1 text-[11px] text-gray-400">Drag &amp; resize text boxes, image boxes, tables &amp; banners</span>
        </button>
      </div>
    </div>
  );
}

/* ==================== VISUAL CANVAS TEMPLATE EDITOR ==================== */

const RESIZE_HANDLES = [
  { key: "nw", style: { left: -4, top: -4, cursor: "nwse-resize" } },
  { key: "n",  style: { left: "50%", top: -4, transform: "translateX(-50%)", cursor: "ns-resize" } },
  { key: "ne", style: { right: -4, top: -4, cursor: "nesw-resize" } },
  { key: "e",  style: { right: -4, top: "50%", transform: "translateY(-50%)", cursor: "ew-resize" } },
  { key: "se", style: { right: -4, bottom: -4, cursor: "nwse-resize" } },
  { key: "s",  style: { left: "50%", bottom: -4, transform: "translateX(-50%)", cursor: "ns-resize" } },
  { key: "sw", style: { left: -4, bottom: -4, cursor: "nesw-resize" } },
  { key: "w",  style: { left: -4, top: "50%", transform: "translateY(-50%)", cursor: "ew-resize" } },
];

function CanvasTemplateEditor({ initial, projectName, program, onSave, onSaveAndUse, onCancel }) {
  const staticImgInputRef = useRef(null);
  const elImgInputRef = useRef(null);
  const pageSurfaceRef = useRef(null);

  const [tpl, setTpl] = useState(initial);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [inlineEditId, setInlineEditId] = useState(null);
  const [zoom, setZoom] = useState(0.75);
  const [showGrid, setShowGrid] = useState(!initial.pages?.[0]?.bgImage);
  const [toolMode, setToolMode] = useState(
    initial.pages?.[0]?.bgImage && (initial.pages?.[0]?.elements?.length ?? 0) === 0 ? "draw_text" : "select"
  ); // "select" | "draw_text" | "draw_image"
  const [drawRect, setDrawRect] = useState(null); // { x, y, w, h } while dragging a new box
  const [hoveredBlockId, setHoveredBlockId] = useState(null);
  const [nameError, setNameError] = useState("");

  const pages = tpl.pages ?? [];
  const safePageIdx = Math.min(pageIdx, Math.max(0, pages.length - 1));
  const page = pages[safePageIdx];
  const selectedEl = page?.elements?.find((e) => e.id === selectedId) ?? null;

  const commitTpl = (updater, recordHistory = true) => {
    setTpl((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (recordHistory) {
        setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), prev]);
        setRedoStack([]);
      }
      return next;
    });
  };

  const handleUndo = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), tpl]);
    setTpl(prev);
  };

  const handleRedo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), tpl]);
    setTpl(next);
  };

  const updatePage = (updater, recordHistory = true) => {
    commitTpl((prev) => ({
      ...prev,
      pages: prev.pages.map((pg, i) => (i === safePageIdx ? updater(pg) : pg)),
    }), recordHistory);
  };

  const updateElement = (id, patch, recordHistory = true) => {
    updatePage((pg) => ({
      ...pg,
      elements: pg.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    }), recordHistory);
  };

  const addElement = (el) => {
    updatePage((pg) => ({ ...pg, elements: [...pg.elements, el] }));
    setSelectedId(el.id);
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    updatePage((pg) => ({ ...pg, elements: pg.elements.filter((e) => e.id !== selectedId) }));
    setSelectedId(null);
    setInlineEditId(null);
  };

  const duplicateSelected = () => {
    if (!selectedEl) return;
    const copy = {
      ...JSON.parse(JSON.stringify(selectedEl)),
      id: makeId(selectedEl.type.slice(0, 3)),
      x: Math.min(PAGE_W - selectedEl.w, selectedEl.x + 16),
      y: Math.min(PAGE_H - selectedEl.h, selectedEl.y + 16),
    };
    addElement(copy);
  };

  const moveLayer = (dir) => {
    if (!selectedId) return;
    updatePage((pg) => {
      const idx = pg.elements.findIndex((e) => e.id === selectedId);
      if (idx === -1) return pg;
      const list = [...pg.elements];
      const [item] = list.splice(idx, 1);
      if (dir === "front") list.push(item);
      else list.unshift(item);
      return { ...pg, elements: list };
    });
  };

  const duplicateCurrentPage = () => {
    if (!page) return;
    const cloned = {
      ...JSON.parse(JSON.stringify(page)),
      id: makeId("pg"),
      elements: (page.elements ?? []).map((e) => ({ ...JSON.parse(JSON.stringify(e)), id: makeId(e.type.slice(0, 3)) })),
    };
    commitTpl((prev) => ({
      ...prev,
      pages: [...prev.pages.slice(0, safePageIdx + 1), cloned, ...prev.pages.slice(safePageIdx + 1)],
    }));
    setPageIdx(safePageIdx + 1);
    setSelectedId(null);
  };

  const addPageFooter = () => {
    updatePage((pg) => ({
      ...pg,
      elements: [
        ...pg.elements,
        createRectElement({ x: 40, y: PAGE_H - 46, w: PAGE_W - 80, h: 1, bg: "#D1D5DB" }),
        createTextElement({
          x: 40, y: PAGE_H - 40, w: 460, h: 24,
          label: "Footer Left",
          text: `${projectName || "Project"} · Confidential`,
          editable: false, fontSize: 10, color: "#6B7280",
          bg: "transparent", borderColor: "transparent", borderWidth: 0, padding: 2,
        }),
        createTextElement({
          x: PAGE_W - 180, y: PAGE_H - 40, w: 140, h: 24,
          label: "Page Number",
          text: `Page ${safePageIdx + 1} of ${pages.length}`,
          editable: false, fontSize: 10, align: "right", color: "#6B7280",
          bg: "transparent", borderColor: "transparent", borderWidth: 0, padding: 2,
        }),
      ],
    }));
  };

  const addProgramLogos = () => {
    const L = program?.logos ?? {};
    const added = [];
    if (L.consultant) {
      added.push(createImageElement({
        x: 40, y: 14, w: 96, h: 42, label: "Consultant Logo", editable: false, src: L.consultant, borderRadius: 2,
      }));
    }
    if (L.client) {
      added.push(createImageElement({
        x: PAGE_W - 140, y: 14, w: 100, h: 42, label: "Client Logo", editable: false, src: L.client, borderRadius: 2,
      }));
    }
    if (added.length > 0) {
      updatePage((pg) => ({ ...pg, elements: [...pg.elements, ...added] }));
      setSelectedId(added[0].id);
    }
  };

  // Keyboard shortcuts: Undo/Redo, Duplicate, Delete, Arrow-key nudging
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || inlineEditId) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (e.key === "Escape") {
        setToolMode("select");
        setDrawRect(null);
        return;
      }
      if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); handleUndo(); return; }
      if (mod && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); handleRedo(); return; }
      if (!selectedEl) return;

      if (mod && k === "d") { e.preventDefault(); duplicateSelected(); return; }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSelected(); return; }

      const step = e.shiftKey ? 8 : 1;
      if (e.key === "ArrowLeft") { e.preventDefault(); updateElement(selectedEl.id, { x: Math.max(0, selectedEl.x - step) }); }
      else if (e.key === "ArrowRight") { e.preventDefault(); updateElement(selectedEl.id, { x: Math.min(PAGE_W - selectedEl.w, selectedEl.x + step) }); }
      else if (e.key === "ArrowUp") { e.preventDefault(); updateElement(selectedEl.id, { y: Math.max(0, selectedEl.y - step) }); }
      else if (e.key === "ArrowDown") { e.preventDefault(); updateElement(selectedEl.id, { y: Math.min(PAGE_H - selectedEl.h, selectedEl.y + step) }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Pointer drag-to-move (records one undo snapshot at drag start)
  const startDrag = (el, e) => {
    if (toolMode !== "select" || e.button !== 0 || inlineEditId === el.id) return;
    e.stopPropagation();
    setSelectedId(el.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x;
    const origY = el.y;
    let recorded = false;

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      if (!recorded && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) {
        setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), tpl]);
        setRedoStack([]);
        recorded = true;
      }
      const nx = Math.max(0, Math.min(PAGE_W - el.w, snap(origX + dx)));
      const ny = Math.max(0, Math.min(PAGE_H - el.h, snap(origY + dy)));
      updateElement(el.id, { x: nx, y: ny }, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Pointer drag-to-resize from any of the 8 handles
  const startResize = (el, handle, e) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const { x: ox, y: oy, w: ow, h: oh } = el;
    const MIN_W = 24;
    const MIN_H = el.type === "rect" ? 1 : 24;
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), tpl]);
    setRedoStack([]);

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      let nx = ox, ny = oy, nw = ow, nh = oh;

      if (handle.includes("e")) nw = Math.max(MIN_W, Math.min(PAGE_W - ox, snap(ow + dx)));
      if (handle.includes("s")) nh = Math.max(MIN_H, Math.min(PAGE_H - oy, snap(oh + dy)));
      if (handle.includes("w")) {
        const right = ox + ow;
        nx = Math.max(0, Math.min(right - MIN_W, snap(ox + dx)));
        nw = right - nx;
      }
      if (handle.includes("n")) {
        const bottom = oy + oh;
        ny = Math.max(0, Math.min(bottom - MIN_H, snap(oy + dy)));
        nh = bottom - ny;
      }
      updateElement(el.id, { x: nx, y: ny, w: nw, h: nh }, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleUploadStaticImage = async (file) => {
    if (!file) return;
    const w = 220, h = 140;
    const src = await cropImageFileToBox(file, w, h);
    addElement(createImageElement({ x: 48, y: 100, w, h, label: "Static Image", editable: false, src }));
  };

  const handleUploadElementImage = async (file) => {
    if (!file || !selectedEl || selectedEl.type !== "image") return;
    const src = await cropImageFileToBox(file, selectedEl.w, selectedEl.h);
    updateElement(selectedEl.id, { src });
  };

  const submit = (andUse) => {
    if (!tpl.name.trim()) {
      setNameError("Enter a template name");
      return;
    }
    const cleaned = { ...tpl, name: tpl.name.trim(), description: (tpl.description || "").trim() };
    if (andUse) onSaveAndUse(cleaned);
    else onSave(cleaned);
  };

  // Click-and-drag on the A4 canvas surface to draw a new Replace Text or Replace Image box
  const handleSurfaceMouseDown = (e) => {
    if (e.button !== 0) return;
    if (toolMode === "select") {
      setSelectedId(null);
      setInlineEditId(null);
      return;
    }
    e.stopPropagation();
    const rect = pageSurfaceRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startX = Math.max(0, Math.min(PAGE_W, snap((e.clientX - rect.left) / zoom)));
    const startY = Math.max(0, Math.min(PAGE_H, snap((e.clientY - rect.top) / zoom)));
    let cur = { x: startX, y: startY, w: 0, h: 0 };
    setDrawRect(cur);

    const onMove = (ev) => {
      const cx = Math.max(0, Math.min(PAGE_W, snap((ev.clientX - rect.left) / zoom)));
      const cy = Math.max(0, Math.min(PAGE_H, snap((ev.clientY - rect.top) / zoom)));
      cur = {
        x: Math.min(startX, cx),
        y: Math.min(startY, cy),
        w: Math.abs(cx - startX),
        h: Math.abs(cy - startY),
      };
      setDrawRect(cur);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDrawRect(null);
      if (cur.w >= 16 && cur.h >= 14) {
        if (toolMode === "draw_text") {
          const el = createTextElement({
            x: cur.x,
            y: cur.y,
            w: cur.w,
            h: cur.h,
            label: "Replace Text",
            placeholder: "Enter replacement text…",
            text: "",
            editable: true,
            bg: "#FFFFFF",
            borderColor: "transparent",
            borderWidth: 0,
            padding: 4,
          });
          addElement(el);
        } else if (toolMode === "draw_image") {
          const el = createImageElement({
            x: cur.x,
            y: cur.y,
            w: cur.w,
            h: cur.h,
            label: "Replace Image",
            editable: true,
            borderRadius: 2,
          });
          addElement(el);
        }
        setToolMode("select");
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // 1-click a detected PDF text block in Replace Text mode to mask & replace it
  const replaceDetectedBlock = (blk, e) => {
    e.stopPropagation();
    const el = createTextElement({
      x: blk.x,
      y: blk.y,
      w: Math.max(60, blk.w),
      h: Math.max(26, blk.h),
      label: blk.text.split("\n")[0].slice(0, 28) || "Replace Text",
      placeholder: "Enter replacement text…",
      text: blk.text,
      editable: true,
      fontSize: blk.fontSize || 12,
      bg: "#FFFFFF",
      borderColor: "transparent",
      borderWidth: 0,
      padding: 4,
    });
    addElement(el);
    setToolMode("select");
  };

  const hasProgramLogos = Boolean(program?.logos?.consultant || program?.logos?.client);

  return (
    <div className="space-y-3">
      <input
        ref={staticImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => { handleUploadStaticImage(e.target.files?.[0]); e.target.value = ""; }}
      />
      <input
        ref={elImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => { handleUploadElementImage(e.target.files?.[0]); e.target.value = ""; }}
      />

      {/* Editor Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-gray-100"
            style={{ color: "#4b5563" }}
          >
            <ArrowLeft size={14} /> Templates
          </button>
          <input
            type="text"
            value={tpl.name}
            onChange={(e) => { setTpl({ ...tpl, name: e.target.value }); setNameError(""); }}
            placeholder="Template name *"
            className={`w-48 rounded border px-2 py-1 text-xs xb-head outline-none ${
              nameError ? "border-red-400 bg-red-50" : "border-gray-200 focus:border-gray-400"
            }`}
          />

          <span className="mx-0.5 h-4 w-px bg-gray-200" />

          {/* Undo / Redo */}
          <button
            type="button"
            disabled={!undoStack.length}
            onClick={handleUndo}
            title="Undo (Ctrl/Cmd+Z)"
            className="rounded p-1.5 hover:bg-gray-100 disabled:opacity-30"
            style={{ color: "#374151" }}
          >
            <Undo2 size={13} />
          </button>
          <button
            type="button"
            disabled={!redoStack.length}
            onClick={handleRedo}
            title="Redo (Ctrl/Cmd+Y)"
            className="rounded p-1.5 hover:bg-gray-100 disabled:opacity-30"
            style={{ color: "#374151" }}
          >
            <Redo2 size={13} />
          </button>

          <span className="mx-0.5 h-4 w-px bg-gray-200" />

          {/* Interactive Tool Mode Switcher (Select / Replace Text / Replace Image) */}
          <div className="flex items-center rounded border border-gray-200 bg-gray-50 p-0.5">
            <button
              type="button"
              onClick={() => setToolMode("select")}
              title="Select, move & resize boxes (Esc)"
              className="flex items-center gap-1 rounded px-2 py-1 text-xs"
              style={toolMode === "select"
                ? { background: "#111827", color: "#FFFFFF", fontWeight: 600 }
                : { color: "#4b5563" }}
            >
              <MousePointer2 size={12} /> Select
            </button>
            <button
              type="button"
              onClick={() => setToolMode(toolMode === "draw_text" ? "select" : "draw_text")}
              title="Click any text on a PDF (or drag a box) to replace it with a fillable text field"
              className="flex items-center gap-1 rounded px-2 py-1 text-xs"
              style={toolMode === "draw_text"
                ? { background: ACCENT, color: "#000000", fontWeight: 600 }
                : { color: "#374151" }}
            >
              <Type size={12} /> Replace Text
            </button>
            <button
              type="button"
              onClick={() => setToolMode(toolMode === "draw_image" ? "select" : "draw_image")}
              title="Drag a box over any image on a PDF to replace it with an auto-cropping image upload box"
              className="flex items-center gap-1 rounded px-2 py-1 text-xs"
              style={toolMode === "draw_image"
                ? { background: ACCENT, color: "#000000", fontWeight: 600 }
                : { color: "#374151" }}
            >
              <ImageIcon size={12} /> Replace Image
            </button>
          </div>

          <span className="mx-0.5 h-4 w-px bg-gray-200" />

          {/* Additional Building Blocks */}
          <button
            type="button"
            onClick={() => staticImgInputRef.current?.click()}
            className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
            title="Upload a fixed image (e.g. logo or site plan)"
          >
            <Upload size={12} /> Upload img
          </button>
          <button
            type="button"
            onClick={() => addElement(createTableElement({ y: 160 + (page.elements.length % 4) * 24 }))}
            className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
            title="Add a styled table (milestones, risks, financials)"
          >
            <Table2 size={12} /> + Table
          </button>
          <button
            type="button"
            onClick={() => addElement(createCalloutElement({ x: 40 + (page.elements.length % 3) * 240, y: 120 }))}
            className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
            title="Add an executive KPI / Callout card"
          >
            <Sparkles size={12} /> + Callout
          </button>
          <button
            type="button"
            onClick={() => addElement(createRectElement({ x: 40, y: 160, w: 714, h: 3, bg: ACCENT }))}
            className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
            title="Add a banner, card background, or divider bar"
          >
            <Square size={11} /> + Shape
          </button>
          <button
            type="button"
            onClick={addPageFooter}
            className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
            title="Insert branded page footer with page numbers"
          >
            <PanelBottom size={12} /> + Footer
          </button>
          {hasProgramLogos && (
            <button
              type="button"
              onClick={addProgramLogos}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs hover:border-[#92D050] hover:bg-[#F1F8E6]/50"
              title="Insert this program's uploaded XBURO & client logos"
            >
              <Stamp size={12} /> + Logos
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle alignment grid & print margin guides"
            className="rounded border p-1.5"
            style={showGrid
              ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" }
              : { borderColor: "#e5e7eb", background: "#fff", color: "#6b7280" }}
          >
            <Grid3X3 size={13} />
          </button>
          <select
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="rounded border border-gray-200 bg-white px-1.5 py-1 text-xs"
            title="Canvas zoom"
          >
            <option value={0.6}>60%</option>
            <option value={0.75}>75%</option>
            <option value={0.9}>90%</option>
            <option value={1}>100%</option>
          </select>
          <button
            type="button"
            onClick={() => submit(false)}
            className="rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => submit(true)}
            className="flex items-center gap-1 rounded px-3 py-1.5 text-xs xb-head"
            style={{ background: ACCENT, color: "#000" }}
          >
            <Check size={13} /> Save &amp; Use
          </button>
        </div>
      </div>

      {/* Main Workspace: Canvas + Right Properties Inspector */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <div className="flex-1 min-w-0 w-full">
          {/* Page Tabs Bar */}
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {pages.map((pg, i) => (
              <div key={pg.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() => { setPageIdx(i); setSelectedId(null); setInlineEditId(null); }}
                  className="rounded-md border px-2.5 py-1 text-xs"
                  style={i === safePageIdx
                    ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 }
                    : { borderColor: "#e5e7eb", background: "#fff", color: "#4b5563" }}
                >
                  Page {i + 1}
                </button>
                {i === safePageIdx && pages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      commitTpl((prev) => ({ ...prev, pages: prev.pages.filter((_, idx) => idx !== i) }));
                      setPageIdx(Math.max(0, i - 1));
                      setSelectedId(null);
                    }}
                    title="Delete this page"
                    className="ml-0.5 rounded p-1 hover:bg-red-50"
                    style={{ color: "#9ca3af" }}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={duplicateCurrentPage}
              className="flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs hover:bg-gray-50"
              style={{ color: "#4b5563" }}
              title="Duplicate current page layout"
            >
              <Copy size={11} /> Duplicate page
            </button>
            <button
              type="button"
              onClick={() => {
                const newPg = createBlankPage();
                commitTpl((prev) => ({ ...prev, pages: [...prev.pages, newPg] }));
                setPageIdx(pages.length);
                setSelectedId(null);
              }}
              className="flex items-center gap-1 rounded-md border border-dashed border-gray-300 bg-white px-2.5 py-1 text-xs hover:border-[#92D050]"
              style={{ color: "#4b5563" }}
            >
              <Plus size={12} /> Add page
            </button>
          </div>

          {/* Contextual instruction banner when in Replace Text / Replace Image mode or on a PDF template */}
          {(toolMode !== "select" || page?.bgImage) && (
            <div className="mb-2 flex items-center justify-between rounded-md border border-[#92D050]/60 bg-[#F1F8E6] px-3 py-1.5 text-xs text-[#3F6B16]">
              <span>
                {toolMode === "draw_text"
                  ? "Replace Text mode: Click any highlighted text block on the PDF, or click-and-drag to draw a white-backed fillable text box over old text."
                  : toolMode === "draw_image"
                    ? "Replace Image mode: Click-and-drag a box over any photo on the PDF to replace it with an auto-cropping image upload box."
                    : "PDF background active: Use Replace Text or Replace Image in the toolbar to place fillable boxes over the parts you want to change each month."}
              </span>
              {toolMode !== "select" && (
                <button
                  type="button"
                  onClick={() => setToolMode("select")}
                  className="ml-3 shrink-0 rounded bg-white px-2 py-0.5 text-[11px] xb-head border border-[#92D050]"
                  style={{ color: "#3F6B16" }}
                >
                  Done (Esc)
                </button>
              )}
            </div>
          )}

          {/* Scrollable A4 Stage */}
          <div
            onMouseDown={() => { if (toolMode === "select") { setSelectedId(null); setInlineEditId(null); } }}
            className="flex justify-center overflow-auto rounded-lg border border-gray-200 bg-gray-200/70 p-6"
            style={{ maxHeight: "76vh" }}
          >
            <div style={{ width: PAGE_W * zoom, height: PAGE_H * zoom, flexShrink: 0 }}>
              <div
                ref={pageSurfaceRef}
                onMouseDown={handleSurfaceMouseDown}
                className="relative shadow-lg select-none"
                style={{
                  width: PAGE_W,
                  height: PAGE_H,
                  backgroundColor: page?.bg || "#FFFFFF",
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                  cursor: toolMode === "select" ? "default" : "crosshair",
                }}
              >
                {/* Imported PDF page background (preserves client headers, footers & layout) */}
                {page?.bgImage && (
                  <img
                    src={page.bgImage}
                    alt=""
                    className="pointer-events-none absolute inset-0"
                    style={{ width: PAGE_W, height: PAGE_H, objectFit: "contain", objectPosition: "top center" }}
                  />
                )}

                {/* Clickable PDF text blocks in Replace Text mode */}
                {toolMode === "draw_text" && (page?.detectedTextBlocks ?? []).map((blk) => {
                  const isHov = hoveredBlockId === blk.id;
                  return (
                    <div
                      key={blk.id}
                      onMouseEnter={() => setHoveredBlockId(blk.id)}
                      onMouseLeave={() => setHoveredBlockId(null)}
                      onMouseDown={(e) => replaceDetectedBlock(blk, e)}
                      title="Click to replace this text with a fillable text box"
                      style={{
                        position: "absolute",
                        left: blk.x,
                        top: blk.y,
                        width: blk.w,
                        height: blk.h,
                        backgroundColor: isHov ? "rgba(146,208,80,0.28)" : "rgba(146,208,80,0.08)",
                        border: isHov ? `1.5px solid ${ACCENT}` : "1px dashed rgba(146,208,80,0.5)",
                        borderRadius: 2,
                        cursor: "pointer",
                        zIndex: 15,
                      }}
                    />
                  );
                })}

                {/* Live drag-to-draw preview rectangle */}
                {drawRect && (
                  <div
                    className="pointer-events-none"
                    style={{
                      position: "absolute",
                      left: drawRect.x,
                      top: drawRect.y,
                      width: drawRect.w,
                      height: drawRect.h,
                      backgroundColor: "rgba(146,208,80,0.2)",
                      border: `2px dashed ${ACCENT}`,
                      zIndex: 40,
                    }}
                  />
                )}

                {/* Drafting grid & 40px A4 print-margin guides (editor-only, never exported) */}
                {showGrid && (
                  <>
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage:
                          "linear-gradient(to right, rgba(156,163,175,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(156,163,175,0.14) 1px, transparent 1px)",
                        backgroundSize: "20px 20px",
                      }}
                    />
                    <div
                      className="pointer-events-none absolute"
                      style={{
                        left: 40, top: 40, right: 40, bottom: 40,
                        border: "1px dashed rgba(146,208,80,0.45)",
                      }}
                    />
                  </>
                )}

                {(page?.elements ?? []).map((el) => {
                  const isSel = el.id === selectedId;
                  const isInline = el.id === inlineEditId;
                  return (
                    <div
                      key={el.id}
                      onMouseDown={(e) => startDrag(el, e)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (el.type === "text") {
                          setSelectedId(el.id);
                          setInlineEditId(el.id);
                        }
                      }}
                      style={{
                        position: "absolute",
                        left: el.x,
                        top: el.y,
                        width: el.w,
                        height: el.h,
                        cursor: isInline ? "text" : "move",
                        outline: isSel ? `2px solid ${ACCENT}` : "none",
                        outlineOffset: 1,
                        opacity: el.opacity ?? 1,
                      }}
                    >
                      {el.type === "rect" && (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            backgroundColor: el.bg || ACCENT,
                            border: el.borderWidth && el.borderColor && el.borderColor !== "transparent"
                              ? `${el.borderWidth}px solid ${el.borderColor}`
                              : "none",
                            borderRadius: el.borderRadius ?? 0,
                            boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.08)" : "none",
                          }}
                        />
                      )}

                      {el.type === "image" && (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            borderRadius: el.borderRadius ?? 4,
                            overflow: "hidden",
                            backgroundColor: el.src ? "#fff" : "#F3F4F6",
                            border: el.src
                              ? (el.borderWidth && el.borderColor && el.borderColor !== "transparent"
                                ? `${el.borderWidth}px solid ${el.borderColor}`
                                : "none")
                              : "2px dashed #9CA3AF",
                            boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.1)" : "none",
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#6B7280",
                            position: "relative",
                          }}
                        >
                          {el.src ? (
                            <img src={el.src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" }} />
                          ) : (
                            <>
                              <ImageIcon size={24} />
                              <span style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>{el.label || "Image Box"}</span>
                              <span style={{ fontSize: 10, color: "#9CA3AF" }}>
                                {el.editable ? "Fillable · auto-crops image to fit" : "Static image"}
                              </span>
                            </>
                          )}
                          {el.editable && (
                            <span
                              style={{
                                position: "absolute", top: 6, left: 6,
                                background: "rgba(17,24,39,0.75)", color: "#fff",
                                fontSize: 10, padding: "2px 6px", borderRadius: 4,
                              }}
                            >
                              Image Input{el.required ? " *" : ""}
                            </span>
                          )}
                        </div>
                      )}

                      {el.type === "table" && (
                        <div style={{ width: "100%", height: "100%", overflow: "hidden", position: "relative" }}>
                          <CanvasTableRender el={el} rows={el.rows} editable={false} />
                          {el.editable && (
                            <span
                              style={{
                                position: "absolute", top: 4, right: 4,
                                background: "#F1F8E6", color: "#3F6B16",
                                fontSize: 9, padding: "1px 5px", borderRadius: 3, fontWeight: 600,
                              }}
                            >
                              {el.label || "Table"}{el.required ? " *" : ""}
                            </span>
                          )}
                        </div>
                      )}

                      {el.type === "text" && (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            backgroundColor: el.bg || "transparent",
                            border: el.borderWidth !== 0 && el.borderColor && el.borderColor !== "transparent"
                              ? `${el.borderWidth ?? 1}px ${el.editable ? "dashed" : "solid"} ${el.borderColor}`
                              : el.editable ? "1px dashed #D1D5DB" : "none",
                            borderRadius: el.borderRadius ?? 3,
                            boxShadow: el.shadow ? "0 3px 10px rgba(0,0,0,0.07)" : "none",
                            padding: el.padding ?? 8,
                            overflow: "hidden",
                            boxSizing: "border-box",
                            position: "relative",
                          }}
                        >
                          {isInline ? (
                            <textarea
                              autoFocus
                              value={el.text ?? ""}
                              onChange={(e) => updateElement(el.id, { text: e.target.value })}
                              onBlur={() => setInlineEditId(null)}
                              onMouseDown={(e) => e.stopPropagation()}
                              placeholder={el.placeholder}
                              style={{
                                width: "100%",
                                height: "100%",
                                resize: "none",
                                border: "none",
                                outline: "none",
                                background: "transparent",
                                fontFamily: el.fontFamily || FONT_FAMILIES[0].value,
                                fontSize: el.fontSize ?? 13,
                                lineHeight: el.lineHeight ?? 1.4,
                                fontWeight: el.bold ? 600 : 400,
                                fontStyle: el.italic ? "italic" : "normal",
                                textDecoration: el.underline ? "underline" : "none",
                                textTransform: el.uppercase ? "uppercase" : "none",
                                textAlign: el.align || "left",
                                color: el.color || "#111827",
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                width: "100%",
                                height: "100%",
                                fontFamily: el.fontFamily || FONT_FAMILIES[0].value,
                                fontSize: el.fontSize ?? 13,
                                lineHeight: el.lineHeight ?? 1.4,
                                fontWeight: el.bold ? 600 : 400,
                                fontStyle: el.italic ? "italic" : "normal",
                                textDecoration: el.underline ? "underline" : "none",
                                textTransform: el.uppercase ? "uppercase" : "none",
                                textAlign: el.align || "left",
                                color: el.text ? (el.color || "#111827") : "#9CA3AF",
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                              }}
                            >
                              {el.text || el.placeholder || el.label}
                            </div>
                          )}
                          {el.editable && !isInline && (
                            <span
                              style={{
                                position: "absolute", top: 3, right: 4,
                                background: "#F1F8E6", color: "#3F6B16",
                                fontSize: 9, padding: "1px 5px", borderRadius: 3, fontWeight: 600,
                              }}
                            >
                              {el.label}{el.required ? " *" : ""}
                            </span>
                          )}
                        </div>
                      )}

                      {isSel && !isInline && RESIZE_HANDLES.map((h) => (
                        <div
                          key={h.key}
                          onMouseDown={(e) => startResize(el, h.key, e)}
                          style={{
                            position: "absolute",
                            width: 9,
                            height: 9,
                            background: "#FFFFFF",
                            border: `2px solid ${ACCENT}`,
                            borderRadius: 2,
                            zIndex: 30,
                            ...h.style,
                          }}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Right Properties Inspector */}
        <div className="w-full lg:w-76 shrink-0 rounded-lg border border-gray-200 bg-white p-4 space-y-3 text-xs max-h-[78vh] overflow-y-auto">
          {!selectedEl ? (
            <div className="space-y-3">
              <div className="xb-head text-xs uppercase tracking-wide text-gray-500">Page &amp; Template Settings</div>
              <label className="block">
                <div className="mb-1 text-[11px] text-gray-500">Template Description</div>
                <textarea
                  rows={2}
                  value={tpl.description || ""}
                  onChange={(e) => setTpl({ ...tpl, description: e.target.value })}
                  placeholder="Short description shown on the template card…"
                  className="w-full rounded border border-gray-200 p-2 text-xs outline-none focus:border-gray-400"
                />
              </label>

              <div>
                <div className="mb-1 text-[11px] text-gray-500">Page {safePageIdx + 1} Background</div>
                <div className="flex items-center gap-1.5">
                  {PAGE_BG_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      title={p.label}
                      onClick={() => updatePage((pg) => ({ ...pg, bg: p.value }))}
                      className="h-6 w-6 rounded border"
                      style={{
                        background: p.value,
                        borderColor: (page?.bg || "#FFFFFF") === p.value ? ACCENT : "#d1d5db",
                        borderWidth: (page?.bg || "#FFFFFF") === p.value ? 2 : 1,
                      }}
                    />
                  ))}
                  <input
                    type="color"
                    value={page?.bg || "#FFFFFF"}
                    onChange={(e) => updatePage((pg) => ({ ...pg, bg: e.target.value }))}
                    className="h-6 w-7 cursor-pointer rounded border border-gray-200 p-0"
                    title="Custom page colour"
                  />
                </div>
              </div>

              <div className="rounded bg-gray-50 p-2.5 text-[11px] text-gray-500 leading-relaxed space-y-1">
                <div className="xb-head text-gray-700">Shortcuts</div>
                <div>• Drag any box to position (4px snap)</div>
                <div>• Arrow keys nudge 1px (Shift = 8px)</div>
                <div>• Double-click text to edit directly</div>
                <div>• Ctrl/Cmd+Z undo · Ctrl/Cmd+D duplicate</div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                <span className="xb-head text-xs uppercase tracking-wide text-gray-700">
                  {selectedEl.type === "text" ? "Text Box"
                    : selectedEl.type === "image" ? "Image Box"
                    : selectedEl.type === "table" ? "Table"
                    : "Shape / Bar"}
                </span>
                <div className="flex items-center gap-0.5">
                  <button type="button" onClick={() => moveLayer("front")} title="Bring to front" className="rounded p-1 hover:bg-gray-100" style={{ color: "#4b5563" }}><Layers size={13} /></button>
                  <button type="button" onClick={() => moveLayer("back")} title="Send to back" className="rounded p-1 hover:bg-gray-100" style={{ color: "#4b5563" }}><ArrowDownToLine size={13} /></button>
                  <button type="button" onClick={duplicateSelected} title="Duplicate (Ctrl/Cmd+D)" className="rounded p-1 hover:bg-gray-100" style={{ color: "#4b5563" }}><Copy size={13} /></button>
                  <button type="button" onClick={deleteSelected} title="Delete" className="rounded p-1 hover:bg-red-50" style={{ color: "#dc2626" }}><Trash2 size={13} /></button>
                </div>
              </div>

              {/* Quick Page Alignment Bar */}
              <div>
                <div className="mb-1 text-[10px] text-gray-400">Align on A4 page (40px margins)</div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => updateElement(selectedEl.id, { x: 40 })} title="Align to left margin" className="rounded border border-gray-200 p-1.5 hover:bg-gray-50" style={{ color: "#374151" }}><AlignHorizontalJustifyStart size={12} /></button>
                  <button type="button" onClick={() => updateElement(selectedEl.id, { x: Math.round((PAGE_W - selectedEl.w) / 2) })} title="Center horizontally" className="rounded border border-gray-200 p-1.5 hover:bg-gray-50" style={{ color: "#374151" }}><AlignHorizontalJustifyCenter size={12} /></button>
                  <button type="button" onClick={() => updateElement(selectedEl.id, { x: Math.max(0, PAGE_W - 40 - selectedEl.w) })} title="Align to right margin" className="rounded border border-gray-200 p-1.5 hover:bg-gray-50" style={{ color: "#374151" }}><AlignHorizontalJustifyEnd size={12} /></button>
                  <button type="button" onClick={() => updateElement(selectedEl.id, { x: 40, w: PAGE_W - 80 })} title="Span full margin width (714px)" className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-[11px] hover:bg-gray-50" style={{ color: "#374151" }}><Maximize2 size={11} /> Full width</button>
                </div>
              </div>

              {/* Fillable vs Static toggle */}
              {selectedEl.type !== "rect" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateElement(selectedEl.id, { editable: true })}
                      className="flex flex-1 items-center justify-center gap-1 rounded border py-1.5 text-[11px]"
                      style={selectedEl.editable
                        ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 }
                        : { borderColor: "#e5e7eb", background: "#fff", color: "#6b7280" }}
                    >
                      <Unlock size={11} /> Fillable
                    </button>
                    <button
                      type="button"
                      onClick={() => updateElement(selectedEl.id, { editable: false, required: false })}
                      className="flex flex-1 items-center justify-center gap-1 rounded border py-1.5 text-[11px]"
                      style={!selectedEl.editable
                        ? { borderColor: "#111827", background: "#F3F4F6", color: "#111827", fontWeight: 600 }
                        : { borderColor: "#e5e7eb", background: "#fff", color: "#6b7280" }}
                    >
                      <Lock size={11} /> Static
                    </button>
                  </div>

                  <label className="block">
                    <div className="mb-0.5 text-[11px] text-gray-500">Field Label</div>
                    <input
                      type="text"
                      value={selectedEl.label || ""}
                      onChange={(e) => updateElement(selectedEl.id, { label: e.target.value })}
                      className="w-full rounded border border-gray-200 px-2 py-1 text-xs outline-none"
                    />
                  </label>

                  {selectedEl.editable && (
                    <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!selectedEl.required}
                        onChange={(e) => updateElement(selectedEl.id, { required: e.target.checked })}
                      />
                      Required before PDF export
                    </label>
                  )}
                </div>
              )}

              {/* Position & Size */}
              <div className="grid grid-cols-4 gap-1.5 border-t border-gray-100 pt-2">
                {[
                  { k: "x", label: "X" }, { k: "y", label: "Y" },
                  { k: "w", label: "W" }, { k: "h", label: "H" },
                ].map(({ k, label }) => (
                  <label key={k} className="block">
                    <div className="mb-0.5 text-[10px] text-gray-400">{label}</div>
                    <input
                      type="number"
                      value={Math.round(selectedEl[k])}
                      onChange={(e) => updateElement(selectedEl.id, { [k]: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px] outline-none"
                    />
                  </label>
                ))}
              </div>

              {/* Text Typography & Colours */}
              {selectedEl.type === "text" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <label className="block">
                    <div className="mb-0.5 text-[11px] text-gray-500">
                      {selectedEl.editable ? "Placeholder" : "Text Content"}
                    </div>
                    {selectedEl.editable ? (
                      <input
                        type="text"
                        value={selectedEl.placeholder || ""}
                        onChange={(e) => updateElement(selectedEl.id, { placeholder: e.target.value })}
                        className="w-full rounded border border-gray-200 px-2 py-1 text-xs outline-none"
                      />
                    ) : (
                      <textarea
                        rows={2}
                        value={selectedEl.text || ""}
                        onChange={(e) => updateElement(selectedEl.id, { text: e.target.value })}
                        className="w-full rounded border border-gray-200 p-1.5 text-xs outline-none"
                      />
                    )}
                  </label>

                  <select
                    value={selectedEl.fontFamily || FONT_FAMILIES[0].value}
                    onChange={(e) => updateElement(selectedEl.id, { fontFamily: e.target.value })}
                    className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs"
                  >
                    {FONT_FAMILIES.map((f) => <option key={f.label} value={f.value}>{f.label}</option>)}
                  </select>

                  <div className="flex flex-wrap items-center gap-1">
                    <input
                      type="number"
                      min={8}
                      max={48}
                      value={selectedEl.fontSize ?? 13}
                      onChange={(e) => updateElement(selectedEl.id, { fontSize: Number(e.target.value) || 12 })}
                      className="w-12 rounded border border-gray-200 px-1.5 py-1 text-xs"
                      title="Font size (px)"
                    />
                    <button type="button" onClick={() => updateElement(selectedEl.id, { bold: !selectedEl.bold })} title="Bold" className="rounded border p-1.5" style={selectedEl.bold ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" } : { borderColor: "#e5e7eb", color: "#374151" }}><Bold size={12} /></button>
                    <button type="button" onClick={() => updateElement(selectedEl.id, { italic: !selectedEl.italic })} title="Italic" className="rounded border p-1.5" style={selectedEl.italic ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" } : { borderColor: "#e5e7eb", color: "#374151" }}><Italic size={12} /></button>
                    <button type="button" onClick={() => updateElement(selectedEl.id, { underline: !selectedEl.underline })} title="Underline" className="rounded border p-1.5" style={selectedEl.underline ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" } : { borderColor: "#e5e7eb", color: "#374151" }}><Underline size={12} /></button>
                    <button type="button" onClick={() => updateElement(selectedEl.id, { uppercase: !selectedEl.uppercase })} title="Uppercase" className="rounded border px-1.5 py-1 text-[10px] xb-head" style={selectedEl.uppercase ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" } : { borderColor: "#e5e7eb", color: "#374151" }}>AA</button>
                    {[
                      { v: "left", Icon: AlignLeft },
                      { v: "center", Icon: AlignCenter },
                      { v: "right", Icon: AlignRight },
                    ].map(({ v, Icon }) => (
                      <button key={v} type="button" onClick={() => updateElement(selectedEl.id, { align: v })} className="rounded border p-1.5" style={(selectedEl.align || "left") === v ? { borderColor: ACCENT, background: "#F1F8E6", color: "#3F6B16" } : { borderColor: "#e5e7eb", color: "#374151" }}><Icon size={12} /></button>
                    ))}
                  </div>

                  <ColorSwatchRow
                    label="Text colour"
                    value={selectedEl.color || "#111827"}
                    swatches={["#111827", "#374151", "#6B7280", "#FFFFFF", "#3F6B16", "#B91C1C", "#1D4ED8"]}
                    onChange={(c) => updateElement(selectedEl.id, { color: c })}
                  />
                  <ColorSwatchRow
                    label="Box fill"
                    value={selectedEl.bg || "transparent"}
                    swatches={COLOR_PRESETS}
                    onChange={(c) => updateElement(selectedEl.id, { bg: c })}
                  />
                </div>
              )}

              {/* Table Inspector */}
              {selectedEl.type === "table" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateElement(selectedEl.id, {
                        rows: [...selectedEl.rows, selectedEl.headers.map(() => "")],
                      })}
                      className="flex-1 rounded border border-gray-200 py-1 text-[11px] hover:bg-gray-50"
                    >
                      + Row
                    </button>
                    <button
                      type="button"
                      disabled={selectedEl.rows.length <= 1}
                      onClick={() => updateElement(selectedEl.id, { rows: selectedEl.rows.slice(0, -1) })}
                      className="flex-1 rounded border border-gray-200 py-1 text-[11px] hover:bg-gray-50 disabled:opacity-30"
                    >
                      - Row
                    </button>
                    <button
                      type="button"
                      onClick={() => updateElement(selectedEl.id, {
                        headers: [...selectedEl.headers, `Col ${selectedEl.headers.length + 1}`],
                        rows: selectedEl.rows.map((r) => [...r, ""]),
                      })}
                      className="flex-1 rounded border border-gray-200 py-1 text-[11px] hover:bg-gray-50"
                    >
                      + Col
                    </button>
                    <button
                      type="button"
                      disabled={selectedEl.headers.length <= 1}
                      onClick={() => updateElement(selectedEl.id, {
                        headers: selectedEl.headers.slice(0, -1),
                        rows: selectedEl.rows.map((r) => r.slice(0, -1)),
                      })}
                      className="flex-1 rounded border border-gray-200 py-1 text-[11px] hover:bg-gray-50 disabled:opacity-30"
                    >
                      - Col
                    </button>
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] text-gray-400">Column Headers</div>
                    <div className="space-y-1">
                      {selectedEl.headers.map((h, i) => (
                        <input
                          key={i}
                          type="text"
                          value={h}
                          onChange={(e) => updateElement(selectedEl.id, {
                            headers: selectedEl.headers.map((x, idx) => (idx === i ? e.target.value : x)),
                          })}
                          className="w-full rounded border border-gray-200 px-2 py-1 text-[11px]"
                        />
                      ))}
                    </div>
                  </div>

                  <ColorSwatchRow
                    label="Header colour"
                    value={selectedEl.headerBg || "#111827"}
                    swatches={["#111827", "#374151", "#3F6B16", "#1D4ED8", "#991B1B"]}
                    onChange={(c) => updateElement(selectedEl.id, { headerBg: c })}
                  />
                </div>
              )}

              {/* Image controls */}
              {selectedEl.type === "image" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <button
                    type="button"
                    onClick={() => elImgInputRef.current?.click()}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-gray-200 bg-white py-1.5 text-xs hover:bg-gray-50"
                  >
                    <Upload size={12} /> {selectedEl.src ? "Replace image" : "Upload image into box"}
                  </button>
                  {selectedEl.src && (
                    <button
                      type="button"
                      onClick={() => updateElement(selectedEl.id, { src: "" })}
                      className="w-full rounded border border-red-200 py-1 text-[11px] hover:bg-red-50"
                      style={{ color: "#dc2626" }}
                    >
                      Clear image
                    </button>
                  )}
                </div>
              )}

              {/* Shape fill */}
              {selectedEl.type === "rect" && (
                <div className="border-t border-gray-100 pt-2">
                  <ColorSwatchRow
                    label="Fill colour"
                    value={selectedEl.bg || ACCENT}
                    swatches={COLOR_PRESETS.filter((c) => c !== "transparent")}
                    onChange={(c) => updateElement(selectedEl.id, { bg: c })}
                  />
                </div>
              )}

              {/* Box Finish: Border, Radius, Shadow, Opacity (shared for non-table) */}
              {selectedEl.type !== "table" && (
                <div className="space-y-2 border-t border-gray-100 pt-2">
                  <ColorSwatchRow
                    label="Border colour"
                    value={selectedEl.borderColor || "transparent"}
                    swatches={["transparent", "#E5E7EB", "#9CA3AF", "#111827", ACCENT, "#FECACA"]}
                    onChange={(c) => updateElement(selectedEl.id, {
                      borderColor: c,
                      borderWidth: c === "transparent" ? 0 : Math.max(1, selectedEl.borderWidth ?? 1),
                    })}
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="block">
                      <div className="mb-0.5 text-[10px] text-gray-400">Border px</div>
                      <input
                        type="number"
                        min={0}
                        max={8}
                        value={selectedEl.borderWidth ?? (selectedEl.borderColor && selectedEl.borderColor !== "transparent" ? 1 : 0)}
                        onChange={(e) => updateElement(selectedEl.id, { borderWidth: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]"
                      />
                    </label>
                    <label className="block">
                      <div className="mb-0.5 text-[10px] text-gray-400">Radius</div>
                      <input
                        type="number"
                        min={0}
                        max={32}
                        value={selectedEl.borderRadius ?? 0}
                        onChange={(e) => updateElement(selectedEl.id, { borderRadius: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]"
                      />
                    </label>
                    <label className="block">
                      <div className="mb-0.5 text-[10px] text-gray-400">Opacity</div>
                      <input
                        type="number"
                        min={10}
                        max={100}
                        step={10}
                        value={Math.round((selectedEl.opacity ?? 1) * 100)}
                        onChange={(e) => updateElement(selectedEl.id, { opacity: Math.min(1, Math.max(0.1, (Number(e.target.value) || 100) / 100)) })}
                        className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]"
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!selectedEl.shadow}
                      onChange={(e) => updateElement(selectedEl.id, { shadow: e.target.checked })}
                    />
                    Subtle drop shadow
                  </label>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ColorSwatchRow({ label, value, swatches, onChange }) {
  const safeHex = /^#[0-9A-Fa-f]{6}$/.test(value) ? value : "#111827";
  return (
    <div>
      <div className="mb-1 text-[10px] text-gray-400">{label}</div>
      <div className="flex flex-wrap items-center gap-1">
        {swatches.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            title={c}
            className="h-5 w-5 rounded border"
            style={{
              background: c === "transparent"
                ? "repeating-linear-gradient(45deg,#eee,#eee 3px,#fff 3px,#fff 6px)"
                : c,
              borderColor: value === c ? ACCENT : "#d1d5db",
              borderWidth: value === c ? 2 : 1,
            }}
          />
        ))}
        <input
          type="color"
          value={safeHex}
          onChange={(e) => onChange(e.target.value)}
          className="h-5 w-6 cursor-pointer rounded border border-gray-200 p-0"
          title="Custom hex colour"
        />
      </div>
    </div>
  );
}

/* ==================== FILL & EXPORT PDF MODE ==================== */

function CanvasTemplateFiller({ template, projectName, savedValues, onSaveValues, onEditTemplate, onBack }) {
  const exportRef = useRef(null);
  const [values, setValues] = useState(savedValues ?? {});
  const [exporting, setExporting] = useState(false);
  const [missingIds, setMissingIds] = useState([]);
  const [notice, setNotice] = useState("");
  const [zoom, setZoom] = useState(0.85);

  const setElValue = (id, val) => {
    const next = { ...values, [id]: val };
    setValues(next);
    onSaveValues(next);
    if (missingIds.includes(id)) setMissingIds((prev) => prev.filter((x) => x !== id));
  };

  const handleImageDrop = async (el, file) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const cropped = await cropImageFileToBox(file, el.w, el.h);
      setElValue(el.id, cropped);
    } catch (e) {
      setNotice(e.message || "Could not process image.");
    }
  };

  const handleReset = () => {
    setValues({});
    onSaveValues({});
    setMissingIds([]);
    setNotice("Cleared filled values.");
    setTimeout(() => setNotice(""), 2500);
  };

  const handleExportPdf = async () => {
    const missing = validateCanvasDraft(template, values);
    if (missing.length > 0) {
      setMissingIds(missing.map((m) => m.id));
      setNotice(`Please complete required field${missing.length === 1 ? "" : "s"}: ${missing.map((m) => m.label).join(", ")}`);
      return;
    }
    setMissingIds([]);
    setExporting(true);
    setNotice("");
    try {
      const safeName = `${projectName || "Project"} - ${template.name || "Report"}`
        .replace(/[<>:"/\\|?*]+/g, "")
        .trim();
      await exportCanvasPagesToPdf(exportRef.current, `${safeName}.pdf`);
    } catch (e) {
      setNotice(`PDF export failed: ${e.message || "unknown error"}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-gray-100"
              style={{ color: "#4b5563" }}
            >
              <ArrowLeft size={14} /> Templates
            </button>
            <span className="text-gray-300">/</span>
            <h2 className="xb-head text-sm text-black truncate">{template.name}</h2>
            <span className="text-[11px] text-gray-400">
              · Click any text, table, or image box directly on the page to fill it in
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="rounded border border-gray-200 bg-white px-1.5 py-1 text-xs"
            >
              <option value={0.7}>70%</option>
              <option value={0.85}>85%</option>
              <option value={1}>100%</option>
            </select>
            <button
              type="button"
              onClick={onEditTemplate}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
            >
              <Pencil size={12} /> Edit template
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
            >
              <RotateCcw size={12} /> Reset
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportPdf}
              className="flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs xb-head disabled:opacity-50"
              style={{ background: ACCENT, color: "#000" }}
            >
              <Download size={13} /> {exporting ? "Exporting PDF…" : "Export PDF"}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`mt-2.5 flex items-center gap-2 rounded px-3 py-1.5 text-xs ${
              missingIds.length > 0 ? "bg-red-50 text-red-700" : "bg-[#F1F8E6] text-[#3F6B16]"
            }`}
          >
            {missingIds.length > 0 && <AlertCircle size={13} className="shrink-0" />}
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Interactive Stacked A4 Pages */}
      <div className="flex flex-col items-center gap-6 overflow-x-auto rounded-lg border border-gray-200 bg-gray-200/70 p-6">
        {(template.pages ?? []).map((pg, idx) => (
          <div key={pg.id} className="flex flex-col items-center gap-1.5">
            <span className="text-[11px] font-medium text-gray-500">Page {idx + 1} of {template.pages.length}</span>
            <div style={{ width: PAGE_W * zoom, height: PAGE_H * zoom }}>
              <div
                className="relative shadow-lg"
                style={{
                  width: PAGE_W,
                  height: PAGE_H,
                  backgroundColor: pg.bg || "#FFFFFF",
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                }}
              >
                {pg.bgImage && (
                  <img
                    src={pg.bgImage}
                    alt=""
                    className="pointer-events-none absolute inset-0"
                    style={{ width: PAGE_W, height: PAGE_H, objectFit: "contain", objectPosition: "top center" }}
                  />
                )}
                {(pg.elements ?? []).map((el) => (
                  <InteractiveFillElement
                    key={el.id}
                    el={el}
                    value={values[el.id]}
                    isMissing={missingIds.includes(el.id)}
                    onChange={(v) => setElValue(el.id, v)}
                    onDropImage={(file) => handleImageDrop(el, file)}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Clean Off-Screen 1:1 A4 Pages for PDF Export */}
      <div ref={exportRef} className="hidden">
        {(template.pages ?? []).map((pg) => (
          <div
            key={pg.id}
            data-canvas-pdf-page
            style={{
              width: PAGE_W,
              height: PAGE_H,
              position: "relative",
              backgroundColor: pg.bg || "#FFFFFF",
              overflow: "hidden",
              fontFamily: "'Segoe UI', system-ui, sans-serif",
            }}
          >
            <StaticPagePreview page={pg} values={values} forExport />
          </div>
        ))}
      </div>
    </div>
  );
}

function CanvasTableRender({ el, rows, editable, onChangeRows }) {
  const headers = el.headers ?? [];
  const dataRows = Array.isArray(rows) ? rows : (el.rows ?? []);
  return (
    <table
      style={{
        width: "100%",
        borderCollapse: "collapse",
        tableLayout: "fixed",
        fontSize: el.fontSize ?? 11,
      }}
    >
      <thead>
        <tr>
          {headers.map((h, c) => (
            <th
              key={c}
              style={{
                backgroundColor: el.headerBg || "#111827",
                color: el.headerColor || "#FFFFFF",
                border: `1px solid ${el.borderColor || "#E5E7EB"}`,
                padding: "6px 8px",
                textAlign: "left",
                fontWeight: 600,
              }}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {dataRows.map((rArr, r) => (
          <tr key={r} style={{ backgroundColor: r % 2 === 1 ? (el.stripeBg || "#F9FAFB") : "#FFFFFF" }}>
            {headers.map((_, c) => (
              <td
                key={c}
                style={{
                  border: `1px solid ${el.borderColor || "#E5E7EB"}`,
                  padding: editable ? 0 : "5px 8px",
                  verticalAlign: "top",
                  color: "#1F2937",
                  wordBreak: "break-word",
                }}
              >
                {editable ? (
                  <input
                    type="text"
                    value={rArr?.[c] ?? ""}
                    onChange={(e) => {
                      const next = dataRows.map((row, ri) =>
                        ri === r ? headers.map((__, ci) => (ci === c ? e.target.value : (row?.[ci] ?? ""))) : row
                      );
                      onChangeRows(next);
                    }}
                    style={{
                      width: "100%",
                      padding: "5px 8px",
                      border: "none",
                      outline: "none",
                      background: "transparent",
                      fontSize: el.fontSize ?? 11,
                      color: "#1F2937",
                    }}
                  />
                ) : (
                  rArr?.[c] ?? ""
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InteractiveFillElement({ el, value, isMissing, onChange, onDropImage }) {
  const fileRef = useRef(null);
  const [overflowing, setOverflowing] = useState(false);

  const checkOverflow = (target) => {
    if (!target) return;
    setOverflowing(target.scrollHeight > target.clientHeight + 2);
  };

  if (el.type === "rect") {
    return (
      <div
        style={{
          position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
          backgroundColor: el.bg || ACCENT,
          border: el.borderWidth && el.borderColor && el.borderColor !== "transparent"
            ? `${el.borderWidth}px solid ${el.borderColor}` : "none",
          borderRadius: el.borderRadius ?? 0,
          boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.08)" : "none",
          opacity: el.opacity ?? 1,
        }}
      />
    );
  }

  if (el.type === "table") {
    const tableRows = Array.isArray(value) ? value : el.rows;
    return (
      <div
        style={{
          position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
          overflow: "hidden",
          border: isMissing ? "2px solid #EF4444" : "none",
        }}
      >
        <CanvasTableRender
          el={el}
          rows={tableRows}
          editable={!!el.editable}
          onChangeRows={(nextRows) => onChange(nextRows)}
        />
      </div>
    );
  }

  if (el.type === "image") {
    const src = value !== undefined ? value : (el.src || "");
    if (!el.editable) {
      return src ? (
        <div
          style={{
            position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
            borderRadius: el.borderRadius ?? 4, overflow: "hidden",
            border: el.borderWidth && el.borderColor && el.borderColor !== "transparent"
              ? `${el.borderWidth}px solid ${el.borderColor}` : "none",
            boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.1)" : "none",
            opacity: el.opacity ?? 1,
          }}
        >
          <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </div>
      ) : null;
    }

    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); onDropImage(e.dataTransfer.files?.[0]); }}
        onClick={() => !src && fileRef.current?.click()}
        className="group"
        style={{
          position: "absolute",
          left: el.x,
          top: el.y,
          width: el.w,
          height: el.h,
          borderRadius: el.borderRadius ?? 4,
          overflow: "hidden",
          backgroundColor: src ? "#FFFFFF" : "#F3F4F6",
          border: isMissing
            ? "2px solid #EF4444"
            : src
              ? (el.borderWidth && el.borderColor && el.borderColor !== "transparent"
                ? `${el.borderWidth}px solid ${el.borderColor}` : "none")
              : "2px dashed #9CA3AF",
          boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.1)" : "none",
          opacity: el.opacity ?? 1,
          cursor: src ? "default" : "pointer",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => { onDropImage(e.target.files?.[0]); e.target.value = ""; }}
        />
        {src ? (
          <>
            <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            <div className="absolute right-2 top-2 hidden group-hover:flex items-center gap-1">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="rounded bg-black/75 px-2 py-1 text-[11px] hover:bg-black"
                style={{ color: "#FFFFFF" }}
              >
                Replace
              </button>
              <button
                type="button"
                onClick={() => onChange("")}
                className="rounded bg-black/75 p-1 hover:bg-red-600"
                style={{ color: "#FFFFFF" }}
                title="Remove image"
              >
                <X size={12} />
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center px-3 text-center" style={{ color: "#6B7280" }}>
            <Upload size={20} />
            <span style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>
              {el.label || "Insert Image"}{el.required ? " *" : ""}
            </span>
            <span style={{ fontSize: 10, color: "#9CA3AF" }}>Click or drop image · auto-crops to fit box</span>
          </div>
        )}
      </div>
    );
  }

  if (el.type === "text") {
    const textVal = value !== undefined ? value : (el.text ?? "");
    const baseTextStyle = {
      fontFamily: el.fontFamily || FONT_FAMILIES[0].value,
      fontSize: el.fontSize ?? 13,
      lineHeight: el.lineHeight ?? 1.4,
      fontWeight: el.bold ? 600 : 400,
      fontStyle: el.italic ? "italic" : "normal",
      textDecoration: el.underline ? "underline" : "none",
      textTransform: el.uppercase ? "uppercase" : "none",
      textAlign: el.align || "left",
      color: el.color || "#111827",
    };

    if (!el.editable) {
      return (
        <div
          style={{
            position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
            backgroundColor: el.bg || "transparent",
            border: el.borderWidth !== 0 && el.borderColor && el.borderColor !== "transparent"
              ? `${el.borderWidth ?? 1}px solid ${el.borderColor}` : "none",
            borderRadius: el.borderRadius ?? 3,
            boxShadow: el.shadow ? "0 3px 10px rgba(0,0,0,0.07)" : "none",
            opacity: el.opacity ?? 1,
            padding: el.padding ?? 8,
            overflow: "hidden",
            boxSizing: "border-box",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            ...baseTextStyle,
          }}
        >
          {textVal}
        </div>
      );
    }

    return (
      <div
        style={{
          position: "absolute",
          left: el.x,
          top: el.y,
          width: el.w,
          height: el.h,
          backgroundColor: el.bg || "transparent",
          border: isMissing
            ? "2px solid #EF4444"
            : el.borderWidth !== 0 && el.borderColor && el.borderColor !== "transparent"
              ? `${el.borderWidth ?? 1}px solid ${el.borderColor}`
              : "1px dashed rgba(156,163,175,0.5)",
          borderRadius: el.borderRadius ?? 3,
          boxShadow: el.shadow ? "0 3px 10px rgba(0,0,0,0.07)" : "none",
          opacity: el.opacity ?? 1,
          boxSizing: "border-box",
          overflow: "hidden",
        }}
      >
        <textarea
          value={textVal}
          onChange={(e) => { onChange(e.target.value); checkOverflow(e.target); }}
          onFocus={(e) => checkOverflow(e.target)}
          placeholder={el.placeholder || `${el.label || "Enter text"}${el.required ? " *" : ""}`}
          style={{
            width: "100%",
            height: "100%",
            padding: el.padding ?? 8,
            resize: "none",
            overflow: "hidden",
            border: "none",
            outline: "none",
            background: "transparent",
            boxSizing: "border-box",
            ...baseTextStyle,
          }}
        />
        {overflowing && (
          <span
            style={{
              position: "absolute", right: 4, bottom: 2,
              background: "#FEF3C7", color: "#92400E",
              fontSize: 9, padding: "1px 4px", borderRadius: 2, fontWeight: 600,
            }}
          >
            Clipped to fit box
          </span>
        )}
      </div>
    );
  }

  return null;
}

/** Pure static renderer used for both Landing Page thumbnails and 1:1 PDF export. */
function StaticPagePreview({ page, values = {}, forExport = false }) {
  return (
    <>
      {page?.bgImage && (
        <img
          src={page.bgImage}
          alt=""
          style={{
            position: "absolute", left: 0, top: 0, width: PAGE_W, height: PAGE_H,
            objectFit: "contain", objectPosition: "top center", pointerEvents: "none",
          }}
        />
      )}
      {(page?.elements ?? []).map((el) => {
        if (el.type === "rect") {
          return (
            <div
              key={el.id}
              style={{
                position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
                backgroundColor: el.bg || ACCENT,
                border: el.borderWidth && el.borderColor && el.borderColor !== "transparent"
                  ? `${el.borderWidth}px solid ${el.borderColor}` : "none",
                borderRadius: el.borderRadius ?? 0,
                boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.08)" : "none",
                opacity: el.opacity ?? 1,
              }}
            />
          );
        }

        if (el.type === "table") {
          const rows = el.editable && Array.isArray(values?.[el.id]) ? values[el.id] : el.rows;
          return (
            <div key={el.id} style={{ position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h, overflow: "hidden" }}>
              <CanvasTableRender el={el} rows={rows} editable={false} />
            </div>
          );
        }

        if (el.type === "image") {
          const src = el.editable && values?.[el.id] !== undefined ? values[el.id] : (el.src || "");
          if (!src && forExport) return null;
          return (
            <div
              key={el.id}
              style={{
                position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
                borderRadius: el.borderRadius ?? 4, overflow: "hidden",
                backgroundColor: src ? "#FFFFFF" : "#F3F4F6",
                border: src
                  ? (el.borderWidth && el.borderColor && el.borderColor !== "transparent"
                    ? `${el.borderWidth}px solid ${el.borderColor}` : "none")
                  : "2px dashed #D1D5DB",
                boxShadow: el.shadow ? "0 4px 12px rgba(0,0,0,0.1)" : "none",
                opacity: el.opacity ?? 1,
              }}
            >
              {src && <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
            </div>
          );
        }

        if (el.type === "text") {
          const textVal = el.editable && values?.[el.id] !== undefined ? values[el.id] : (el.text ?? "");
          const hasOpaqueMask = el.bg && el.bg !== "transparent";
          if (!textVal && forExport && !hasOpaqueMask) return null;
          return (
            <div
              key={el.id}
              style={{
                position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h,
                backgroundColor: el.bg || "transparent",
                border: el.borderWidth !== 0 && el.borderColor && el.borderColor !== "transparent"
                  ? `${el.borderWidth ?? 1}px solid ${el.borderColor}` : "none",
                borderRadius: el.borderRadius ?? 3,
                boxShadow: el.shadow ? "0 3px 10px rgba(0,0,0,0.07)" : "none",
                opacity: el.opacity ?? 1,
                padding: el.padding ?? 8,
                overflow: "hidden",
                boxSizing: "border-box",
                fontFamily: el.fontFamily || FONT_FAMILIES[0].value,
                fontSize: el.fontSize ?? 13,
                lineHeight: el.lineHeight ?? 1.4,
                fontWeight: el.bold ? 600 : 400,
                fontStyle: el.italic ? "italic" : "normal",
                textDecoration: el.underline ? "underline" : "none",
                textTransform: el.uppercase ? "uppercase" : "none",
                textAlign: el.align || "left",
                color: textVal ? (el.color || "#111827") : "#9CA3AF",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {textVal || (forExport ? "" : (el.placeholder || el.label))}
            </div>
          );
        }

        return null;
      })}
    </>
  );
}
