// Review and adjust a client template — straight after importing a .docx, or
// later from the template's report list. Lists the detected sections; each can
// be renamed, re-typed, reordered or removed, and told what it starts with each
// month. New sections can be added.

import { useEffect, useMemo, useState } from "react";
import {
  ChevronUp, ChevronDown, Trash2, AlertTriangle, List, AlignLeft, Table2, Images, Image as ImageIcon,
  Heading, SeparatorHorizontal, BookImage, IndentIncrease, IndentDecrease,
} from "lucide-react";
import * as db from "../db.js";
import { periodFromDate } from "./psrModel.js";
import { SECTION_KINDS, MONTHLY_OPTIONS, monthlyOption, newSection, renderTitle, createTemplateContent } from "./templateModel.js";
import { pageOf } from "./templateLayout.js";
import { resolveSeedImages, loadTemplateAssets } from "./docxTemplateImport.js";
import { inputCls, PrimaryBtn, LinkBtn, BackLink } from "./editorParts.jsx";
import FramesPreview from "./FramesPreview.jsx";

const KIND_ICON = { bullets: List, text: AlignLeft, table: Table2, photos: Images, image: ImageIcon, heading: Heading, page_break: SeparatorHorizontal, cover: BookImage };
const ADDABLE = ["bullets", "text", "table", "photos", "image", "heading", "page_break"];

/**
 * @param {object} props
 * @param {object} props.template   template being edited (draft from import, or saved)
 * @param {Uint8Array} [props.base] base .docx bytes — only for a fresh import (not yet uploaded)
 * @param {Map} [props.seedImages]  seed image blobs from the import
 * @param {string[]} [props.warnings]
 */
export default function TemplateBuilder({ template: initial, base, seedImages, warnings = [], importNote, suggestedSettings, project, onSaved, onCancel, onDelete, notify }) {
  const [tpl, setTpl] = useState(initial);
  const [saving, setSaving] = useState(false);
  const isNew = !initial.basePath;
  const [assets, setAssets] = useState({});

  useEffect(() => {
    let urls = null;
    (async () => {
      try {
        if (base) urls = await loadTemplateAssets(initial, base);
        else {
          const { templateAssets } = await import("./templateExport.js");
          urls = await templateAssets(initial);
        }
        setAssets(urls);
      } catch { /* preview just shows no letterhead */ }
    })();
    return () => { if (base && urls) Object.values(urls).forEach((u) => u && URL.revokeObjectURL(u)); };
  }, [initial, base]);

  const set = (patch) => setTpl((t) => ({ ...t, ...patch }));
  const setSec = (id, patch) => setTpl((t) => ({ ...t, sections: t.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const move = (i, d) => setTpl((t) => {
    const j = i + d;
    if (j < 0 || j >= t.sections.length) return t;
    const next = [...t.sections];
    [next[i], next[j]] = [next[j], next[i]];
    return { ...t, sections: next };
  });
  const remove = (id) => setTpl((t) => ({ ...t, sections: t.sections.filter((s) => s.id !== id) }));
  const add = (kind) => setTpl((t) => ({ ...t, sections: [...t.sections, newSection(kind)] }));
  const changeKind = (sec, kind) => {
    const fresh = newSection(kind);
    setTpl((t) => ({
      ...t,
      sections: t.sections.map((s) => (s.id === sec.id ? { ...fresh, id: s.id, heading: s.heading || fresh.heading, level: s.level ?? 1 } : s)),
      // The sample content for this section no longer fits its new type.
      seed: t.seed ? { ...t.seed, values: Object.fromEntries(Object.entries(t.seed.values ?? {}).filter(([k]) => k !== sec.id)) } : t.seed,
    }));
  };

  const period = periodFromDate(new Date());
  const previewContent = useMemo(() => {
    const blank = createTemplateContent(tpl, project, period);
    const values = { ...blank.values };
    for (const [k, v] of Object.entries(tpl.seed?.values ?? {})) values[k] = v;
    return { ...blank, projectTitle: tpl.seed?.projectTitle || blank.projectTitle, values };
  }, [tpl, project, period]);
  const pg = pageOf(tpl);

  const renderPreview = async () => {
    const { renderTemplateFrames } = await import("./templateExport.js");
    return renderTemplateFrames(tpl, previewContent, period, {}, { ...assets, showPlaceholders: true });
  };

  const save = async () => {
    if (!tpl.name.trim()) { notify?.("Give the template a name before saving."); return; }
    setSaving(true);
    try {
      let next = { ...tpl };
      if (isNew) {
        const ownerId = project.id;
        const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        next.basePath = await db.uploadReportFile(ownerId, new Blob([base], { type: docxType }), "docx", docxType);
        if (seedImages?.size) {
          const { compressImageFile } = await import("./psrImages.js");
          const inline = db.reportStorageMode() !== "table";
          next.seed = await resolveSeedImages(next.seed, seedImages, async (blob) => {
            const { blob: small, width, height } = await compressImageFile(blob, inline ? 1400 : 2000, inline ? 0.78 : 0.85);
            return { path: await db.uploadReportImage(ownerId, small), width, height };
          });
        }
        next.sourceProjectId = ownerId;
      }
      const saved = await db.saveReportTemplate(next.ownerProjectId ?? project.id, { ...next, ownerProjectName: next.ownerProjectName ?? project.name });
      onSaved?.(saved);
    } catch (e) {
      notify?.(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-[80rem]">
      <BackLink onClick={onCancel}>{isNew ? "Choose a different file" : "Back to the report list"}</BackLink>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="xb-head text-lg text-gray-900">{isNew ? "Check the template" : "Edit template"}</h1>
          <p className="mt-0.5 max-w-xl text-sm text-gray-500">
            {isNew
              ? "These are the sections found in the document. Fonts, letterhead and page layout are kept from the Word file. Adjust anything that looks wrong, then save."
              : "Changes apply to reports you start from now on. Reports already started keep their content."}
          </p>
        </div>
        <div className="flex items-center gap-4">
          {!isNew && onDelete && <LinkBtn onClick={onDelete} danger><Trash2 size="0.8125rem" /> Delete template</LinkBtn>}
          <PrimaryBtn onClick={save} busy={saving}>{isNew ? "Save template" : "Save changes"}</PrimaryBtn>
        </div>
      </div>

      <div className="flex items-start gap-6">
        <div className="min-w-0 flex-1 space-y-5">
          {importNote && <p role="status" className="mb-2 text-xs text-gray-600">{importNote}</p>}
          {warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"><AlertTriangle size="0.8125rem" className="mt-0.5 shrink-0" />{w}</p>
          ))}

          <section className="grid gap-4 rounded-lg border border-gray-200 bg-white p-5 md:grid-cols-2">
            <label className="block">
              <span className="xb-head mb-1 block text-xs text-gray-700">Name</span>
              <input value={tpl.name} onChange={(e) => set({ name: e.target.value })} className={inputCls} placeholder="WDRC monthly status report" />
            </label>
            <label className="block">
              <span className="xb-head mb-1 block text-xs text-gray-700">Report title</span>
              <input value={tpl.title?.pattern ?? ""} onChange={(e) => set({ title: { ...tpl.title, pattern: e.target.value } })} className={inputCls} />
              <span className="mt-1 block text-[0.6875rem] leading-snug text-gray-400">
                <code className="text-gray-500">{"{{projectTitle}}"}</code> and <code className="text-gray-500">{"{{month}}"}</code> are filled in for you, e.g. “{renderTitle(tpl, previewContent, period)}”
              </span>
            </label>
          </section>

          <section className="rounded-lg border border-gray-200 bg-white">
            <div className="flex items-baseline justify-between gap-3 border-b border-gray-100 px-5 py-3">
              <h2 className="xb-head text-sm text-gray-900">Sections</h2>
              <span className="w-[13.125rem] text-xs text-gray-500 mr-[6.5rem]">Each month it starts with</span>
            </div>
            <ul>
              {tpl.sections.map((sec, i) => (
                <SectionRow key={sec.id} sec={sec} first={i === 0} last={i === tpl.sections.length - 1}
                  suggestedSetting={suggestedSettings?.[sec.id]}
                  onChange={(p) => setSec(sec.id, p)} onKind={(k) => changeKind(sec, k)} onMove={(d) => move(i, d)} onRemove={() => remove(sec.id)} />
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-gray-100 px-5 py-3">
              <span className="text-xs text-gray-500">Add a section:</span>
              {ADDABLE.map((k) => {
                const Icon = KIND_ICON[k];
                return <LinkBtn key={k} onClick={() => add(k)}><Icon size="0.8125rem" /> {SECTION_KINDS[k].label}</LinkBtn>;
              })}
            </div>
          </section>

          {isNew && (
            <p className="text-xs leading-relaxed text-gray-500">
              The document's own text and photos are kept as a starting point for {project.name || "this project"}'s first report.
              Other projects in the program get the same sections, filled from their own dashboard.
            </p>
          )}
        </div>

        <aside className="sticky top-4 hidden max-h-[calc(100vh-2.5rem)] w-[25.625rem] shrink-0 overflow-y-auto pr-1 lg:block" aria-label="Page preview">
          <FramesPreview render={renderPreview} deps={[tpl, assets, previewContent]} pageW={pg.w} pageH={pg.h} note="showing the document's own content" />
        </aside>
      </div>
    </div>
  );
}

function SectionRow({ sec, first, last, suggestedSetting, onChange, onKind, onMove, onRemove }) {
  const Icon = KIND_ICON[sec.kind] ?? List;
  const structural = sec.kind === "page_break" || sec.kind === "cover";
  const monthly = MONTHLY_OPTIONS[sec.kind];
  const currentSetting = monthlyOption(sec);
  const sub = sec.level === 2;
  const canIndent = !structural && sec.kind !== "heading";

  return (
    <li className={`group border-b border-gray-50 py-2.5 pr-3 last:border-b-0 hover:bg-gray-50/60 ${sub ? "pl-11" : "pl-5"} ${sec.kind === "heading" ? "bg-gray-50/40" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex shrink-0 items-center" title="Section type">
          <Icon size="0.875rem" className="pointer-events-none absolute left-2 text-gray-500" />
          <select value={sec.kind} onChange={(e) => onKind(e.target.value)} aria-label="Section type"
            className="w-[8.25rem] appearance-none rounded-md border border-transparent bg-transparent py-1 pr-2 pl-7 text-xs text-gray-600 outline-none hover:border-gray-200 focus:border-gray-300">
            {Object.entries(SECTION_KINDS).filter(([k]) => k !== "title").map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
          </select>
        </label>

        {structural ? (
          <span className="min-w-[10rem] flex-1 text-sm text-gray-400">{sec.kind === "cover" ? "Full-width picture on the first page" : "Next section starts on a new page"}</span>
        ) : (
          <input value={sec.heading ?? ""} onChange={(e) => onChange({ heading: e.target.value })} aria-label="Heading"
            className={`min-w-[10rem] flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm text-gray-900 outline-none hover:border-gray-200 focus:border-gray-300 focus:bg-white ${sec.kind === "heading" ? "xb-head" : ""}`}
            placeholder="No heading" />
        )}

        {monthly && (
          <div className="w-[13.125rem]">
            <select value={currentSetting} aria-label="Each month"
              onChange={(e) => { const [source, carry] = e.target.value.split("|"); onChange({ source, carry: carry === "true" }); }}
              className="w-full rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none focus:border-gray-400">
              {monthly.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {suggestedSetting === currentSetting && <span className="mt-0.5 block text-xs text-gray-500">AI suggestion</span>}
          </div>
        )}
        {sec.kind === "photos" && (
          <select value={sec.perRow ?? 2} onChange={(e) => onChange({ perRow: Number(e.target.value) })} aria-label="Photo layout"
            className="w-[13.125rem] rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none focus:border-gray-400">
            <option value={2}>New photos, 2 per row</option>
            <option value={1}>New photos, full width</option>
          </select>
        )}

        <div className="flex items-center text-gray-300 opacity-70 group-hover:opacity-100 group-focus-within:opacity-100">
          {canIndent && (
            <button type="button" onClick={() => onChange({ level: sub ? 1 : 2 })} className="rounded p-1 hover:text-gray-900!"
              title={sub ? "Make this a main section" : "Make this a sub-section of the heading above"} aria-label={sub ? "Outdent" : "Indent"}>
              {sub ? <IndentDecrease size="0.875rem" /> : <IndentIncrease size="0.875rem" />}
            </button>
          )}
          <button type="button" disabled={first} onClick={() => onMove(-1)} className="rounded p-1 hover:text-gray-900! disabled:opacity-30" aria-label="Move up" title="Move up"><ChevronUp size="0.875rem" /></button>
          <button type="button" disabled={last} onClick={() => onMove(1)} className="rounded p-1 hover:text-gray-900! disabled:opacity-30" aria-label="Move down" title="Move down"><ChevronDown size="0.875rem" /></button>
          <button type="button" onClick={onRemove} className="rounded p-1 hover:text-red-600!" aria-label="Remove section" title="Remove section"><Trash2 size="0.8125rem" /></button>
        </div>
      </div>

      {sec.kind === "table" && (
        <div className="mt-1.5 flex items-center gap-2 pl-[8.75rem] text-xs text-gray-500">
          <span className="shrink-0">Columns</span>
          <input key={(sec.columns ?? []).join("|")} defaultValue={(sec.columns ?? []).join(" | ")}
            className="min-w-0 flex-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none focus:border-gray-400"
            title="Separate columns with |" aria-label="Table columns, separated by |"
            onBlur={(e) => {
              const columns = e.target.value.split("|").map((c) => c.trim()).filter(Boolean);
              if (!columns.length || columns.join("|") === (sec.columns ?? []).join("|")) return;
              onChange({ columns, widths: columns.length === (sec.columns ?? []).length ? sec.widths : columns.map(() => 100 / Math.max(1, columns.length)) });
            }} />
        </div>
      )}
    </li>
  );
}

