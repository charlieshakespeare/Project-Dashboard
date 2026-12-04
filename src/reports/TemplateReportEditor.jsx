// Monthly report editor for a client template imported from .docx — one form
// section per template section, inside the shared EditorShell (outline │ form │
// preview), with the same autosave / upload / export behaviour as PsrEditor.

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { ImagePlus, Trash2, ChevronUp, ChevronDown, RefreshCw, Lock, Unlock, Settings2 } from "lucide-react";
import * as db from "../db.js";
import {
  periodLabel, activityPeriod, lines, makeId, RISK_RATINGS,
  dashboardApprovals, dashboardNextFocus, defaultFinancialText,
} from "./psrModel.js";
import {
  renderTitle, templateChecklist, templateImagePaths, templateSuggestions, tableRowsFromSource,
  columnFields, emptyTableRow,
} from "./templateModel.js";
import { pageOf, templateSlots } from "./templateLayout.js";
import { compressImageFile } from "./psrImages.js";
import {
  ACCENT, inputCls, Card, GroupHeading, SmallBtn, LinkBtn, PrimaryBtn, LinesField, OptionalText, Suggestions, appendLine,
  ImageSlot, RowsTable, mergeRows, EditorShell, ExportMenu,
} from "./editorParts.jsx";
import { TestModeNotice } from "./PsrEditor.jsx";
import FramesPreview from "./FramesPreview.jsx";

const uniqueLines = (...groups) => groups.flat().filter((v, i, a) => v && a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i);

export default function TemplateReportEditor({ project, template, report, onBack, onSaved, onEditTemplate, notify }) {
  const [content, setContent] = useState(report.content);
  const [status, setStatus] = useState(report.status);
  const [saveState, setSaveState] = useState("saved");
  const [urls, setUrls] = useState({});
  const [uploading, setUploading] = useState(0);
  const [exporting, setExporting] = useState("");
  const saver = useRef(db.createPatchDebouncer(800)).current;
  const period = report.period;
  const locked = status === "issued";
  const slots = templateSlots(template);
  const pg = pageOf(template);

  useEffect(() => () => saver.flush(), [saver]);

  const contentRef = useRef(content);
  const update = useCallback((patch) => {
    const c = contentRef.current;
    const next = typeof patch === "function" ? patch(c) : { ...c, ...patch };
    if (next === c) return;
    contentRef.current = next;
    setContent(next);
    setSaveState("saving");
    saver(`report:${report.id}`, { content: next }, (merged) => {
      db.updateProjectReport(report.id, merged)
        .then(() => { setSaveState("saved"); onSaved?.({ ...report, content: merged.content }); })
        .catch((e) => { setSaveState("error"); notify?.(e.message); });
    });
  }, [report, saver, notify, onSaved]);
  const setVal = (secId, patch) => update((c) => ({ ...c, values: { ...c.values, [secId]: { ...c.values?.[secId], ...(typeof patch === "function" ? patch(c.values?.[secId] ?? {}) : patch) } } }));

  const paths = useMemo(() => templateImagePaths(template, content), [template, content]);
  useEffect(() => {
    const missing = paths.filter((p) => p && !urls[p]);
    if (missing.length === 0) return;
    db.signReportImages(missing).then((m) => setUrls((u) => ({ ...u, ...m })));
  }, [paths, urls]);

  const uploadOne = async (file) => {
    setUploading((n) => n + 1);
    try {
      const inline = db.reportStorageMode() === "extra";
      const { blob, width, height } = await compressImageFile(file, inline ? 1400 : 2000, inline ? 0.78 : 0.85);
      const path = await db.uploadReportImage(project.id, blob);
      setUrls((u) => ({ ...u, [path]: URL.createObjectURL(blob) }));
      return { path, width, height };
    } catch (e) {
      notify?.(e.message);
      return null;
    } finally {
      setUploading((n) => n - 1);
    }
  };

  const suggestions = useMemo(() => templateSuggestions(template, project, period, content), [template, project, period, content]);
  const checklistById = new Map(templateChecklist(template, content).map((item, i) => [item.secId ?? i, item]));

  const runExport = async (kind) => {
    saver.flush();
    setExporting(kind);
    try {
      const mod = await import("./templateExport.js");
      if (kind === "docx") await mod.exportTemplateDocx(template, content, period);
      else await mod.exportTemplatePdf(template, content, period);
    } catch (e) {
      notify?.(`Export failed: ${e.message}`);
    } finally {
      setExporting("");
    }
  };

  const setReportStatus = async (next) => {
    saver.flush();
    try {
      await db.updateProjectReport(report.id, { status: next });
      setStatus(next);
      onSaved?.({ ...report, content, status: next });
    } catch (e) { notify?.(e.message); }
  };

  const renderPreview = async () => {
    const { renderTemplateFrames, templateAssets } = await import("./templateExport.js");
    const assets = await templateAssets(template).catch(() => ({}));
    const images = {};
    const add = (key, im) => { if (im?.path) images[key] = { src: urls[im.path] ?? "", w: im.width, h: im.height }; };
    for (const sec of template.sections) {
      const v = content.values?.[sec.id];
      if (sec.kind === "cover" || sec.kind === "image") add(sec.id, v?.image);
      if (sec.kind === "photos") for (const p of v?.items ?? []) add(p.id, p.image);
    }
    return renderTemplateFrames(template, content, period, images, { ...assets, showPlaceholders: true });
  };

  const hintFor = (sec) => {
    const filled = {
      next_focus: "Filled from open actions, most urgent first.",
      approvals_completed: "Filled from approvals granted since last month.",
      approvals_underway: "Filled from approvals in progress.",
      financial: "Copied from last month, or standard wording for the budget status.",
      milestones_achieved: "Filled from milestones done last month, plus last month's forecast to confirm.",
      milestones_forecast: "Filled from milestones due this month.",
      risks: "Copied from last month — update after the risk workshop.",
    }[sec.source];
    if (filled) return filled;
    if (sec.kind === "photos") return "New photos each month.";
    if (sec.kind === "cover" || sec.carry) return "Copied from last month — update what's changed.";
    return "Starts empty each month.";
  };

  const outline = template.sections
    .filter((sec) => !["page_break", "heading"].includes(sec.kind))
    .map((sec) => {
      const item = checklistById.get(sec.id);
      return { id: `sec-${sec.id}`, label: item?.label ?? sec.heading, done: Boolean(item?.done), level: sec.level };
    });

  return (
    <EditorShell
      title={`${template.name} — ${periodLabel(period)}`}
      subtitle={`Covers work done in ${periodLabel(activityPeriod(period))}.`}
      issued={locked} saveState={saveState} uploading={uploading} onBack={onBack}
      outline={outline}
      notices={(
        <>
          {db.reportStorageMode() === "extra" && <TestModeNotice />}
          {locked && <p className="rounded-md border border-gray-200 bg-white px-3 py-2 text-xs text-gray-600">This report is issued, so it's locked. Reopen it to make changes.</p>}
        </>
      )}
      actions={(
        <>
          {onEditTemplate && <SmallBtn onClick={onEditTemplate} title="Change this template's sections"><Settings2 size="0.8125rem" /> Template</SmallBtn>}
          <ExportMenu onExport={runExport} exporting={exporting} disabled={uploading > 0} />
          {locked
            ? <SmallBtn onClick={() => setReportStatus("draft")}><Unlock size="0.8125rem" /> Reopen</SmallBtn>
            : <PrimaryBtn onClick={() => setReportStatus("issued")} title="Lock this report once it has been sent"><Lock size="0.8125rem" /> Mark as issued</PrimaryBtn>}
        </>
      )}
      preview={<FramesPreview render={renderPreview} deps={[template, content, period, urls]} pageW={pg.w} pageH={pg.h} />}
    >
      <Card title="Report title" hint={renderTitle(template, content, period)}>
        <input value={content.projectTitle ?? ""} onChange={(e) => update({ projectTitle: e.target.value })} disabled={locked} className={inputCls}
          placeholder="Project name as it should appear in the title" aria-label="Project name in the title" />
      </Card>

      {template.sections.map((sec) => (
        <SectionEditor key={sec.id} sec={sec} v={content.values?.[sec.id] ?? {}} setVal={(p) => setVal(sec.id, p)}
          project={project} period={period} locked={locked} urls={urls} uploading={uploading} uploadOne={uploadOne}
          suggestions={suggestions} slots={slots} hint={hintFor(sec)}
          firstSuggest={sec.id === template.sections.find((x) => x.source === "suggest")?.id} />
      ))}
    </EditorShell>
  );
}

const refreshBtn = (onClick, label = "Refill from dashboard") => (
  <LinkBtn onClick={onClick} title="Add anything new from the dashboard; nothing you've typed is removed"><RefreshCw size="0.75rem" /> {label}</LinkBtn>
);

function SectionEditor({ sec, v, setVal, project, period, locked, urls, uploading, uploadOne, suggestions, slots, hint, firstSuggest }) {
  const photoInput = useRef(null);
  const [overPhotos, setOverPhotos] = useState(false);
  const id = `sec-${sec.id}`;
  const level = sec.level === 2 ? 2 : 1;
  const title = sec.heading?.trim() || (sec.kind === "cover" ? "Cover image" : sec.kind === "photos" ? "Photos" : "Untitled section");

  if (sec.kind === "page_break") return null;
  if (sec.kind === "heading") return <GroupHeading>{sec.heading}</GroupHeading>;

  if (sec.kind === "cover") {
    return (
      <Card id={id} title="Cover image" hint={hint}>
        <ImageSlot image={v.image} url={urls[v.image?.path]} disabled={locked} busy={uploading > 0} aspect={`${slots.cover.w} / ${slots.cover.h}`}
          onPick={async (f) => { const image = await uploadOne(f); if (image) setVal({ image }); }}
          onRemove={() => setVal({ image: null })} />
      </Card>
    );
  }

  if (sec.kind === "bullets") {
    const refresh = sec.source === "next_focus"
      ? () => setVal((old) => ({ text: uniqueLines(lines(old.text), dashboardNextFocus(project, period)).join("\n") }))
      : sec.source === "approvals_completed"
        ? () => setVal((old) => ({ text: uniqueLines(lines(old.text), dashboardApprovals(project).completed).join("\n") }))
        : sec.source === "approvals_underway"
          ? () => setVal((old) => ({ text: uniqueLines(dashboardApprovals(project).underway, lines(old.text)).join("\n") }))
          : null;
    return (
      <Card id={id} level={level} title={title} hint={`${hint} One bullet per line.`} right={!locked && refresh && refreshBtn(refresh)}>
        <OptionalText value={v.intro} onChange={(t) => setVal({ intro: t })} disabled={locked} label="Add a paragraph above the bullets" />
        <LinesField value={v.text} onChange={(t) => setVal({ text: t })} disabled={locked} minRows={3} />
        {sec.source === "suggest" && (
          <Suggestions items={suggestions} current={v.text} disabled={locked} collapsed={!firstSuggest} onAdd={(t) => setVal((old) => ({ text: appendLine(old.text, t) }))} />
        )}
      </Card>
    );
  }

  if (sec.kind === "text") {
    return (
      <Card id={id} level={level} title={title} hint={`${hint} One paragraph per line.`}
        right={!locked && sec.source === "financial" && refreshBtn(() => setVal({ text: defaultFinancialText(project) }), "Use standard wording")}>
        <LinesField value={v.text} onChange={(t) => setVal({ text: t })} disabled={locked} minRows={3} />
      </Card>
    );
  }

  if (sec.kind === "image") {
    return (
      <Card id={id} level={level} title={title} hint={hint}>
        <OptionalText value={v.intro} onChange={(t) => setVal({ intro: t })} disabled={locked} label="Add a paragraph above the image" />
        <OptionalText value={v.list} onChange={(t) => setVal({ list: t })} disabled={locked} label="Add bullets, e.g. a key to the zones" placeholder="One bullet per line" rows={3} />
        <ImageSlot image={v.image} url={urls[v.image?.path]} disabled={locked} busy={uploading > 0}
          onPick={async (f) => { const image = await uploadOne(f); if (image) setVal({ image }); }}
          onRemove={() => setVal({ image: null })} />
        <input value={v.caption ?? ""} onChange={(e) => setVal({ caption: e.target.value })} disabled={locked} className={inputCls} placeholder="Caption" aria-label="Caption" />
      </Card>
    );
  }

  if (sec.kind === "photos") {
    const items = v.items ?? [];
    const perRow = (v.perRow ?? sec.perRow) === 1 ? 1 : 2;
    const addPhotos = async (files) => {
      for (const f of files) {
        const image = await uploadOne(f);
        if (image) setVal((old) => ({ items: [...(old.items ?? []), { id: makeId("ph"), image, caption: "" }] }));
      }
    };
    const move = (i, d) => setVal((old) => {
      const next = [...(old.items ?? [])];
      const j = i + d;
      if (j < 0 || j >= next.length) return {};
      [next[i], next[j]] = [next[j], next[i]];
      return { items: next };
    });
    return (
      <Card id={id} level={level} title={title} hint={`${hint} They're numbered as figures in this order.`}
        right={(
          <div className="flex overflow-hidden rounded-md border border-gray-200 text-xs" role="group" aria-label="Photo layout">
            {[[2, "2 per row"], [1, "Full width"]].map(([n, l]) => (
              <button key={n} type="button" disabled={locked} onClick={() => setVal({ perRow: n })} aria-pressed={perRow === n}
                className="px-2.5 py-1" style={perRow === n ? { background: ACCENT, color: "#000" } : { color: "#6B7280", background: "#fff" }}>{l}</button>
            ))}
          </div>
        )}>
        <OptionalText value={v.intro} onChange={(t) => setVal({ intro: t })} disabled={locked} label="Add a paragraph above the photos" />
        {items.length > 0 && (
          <ul className="space-y-2">
            {items.map((p, i) => (
              <li key={p.id} className="group flex items-start gap-3">
                <div className="w-24 shrink-0 overflow-hidden rounded-md bg-gray-100" style={{ aspectRatio: perRow === 2 ? `${slots.photo2.w} / ${slots.photo2.h}` : "4 / 3" }}>
                  {urls[p.image?.path] && <img src={urls[p.image.path]} alt="" className="h-full w-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <label className="mb-1 block text-xs text-gray-500" htmlFor={`cap-${p.id}`}>Figure {i + 1} caption</label>
                  <textarea id={`cap-${p.id}`} value={p.caption} rows={2} disabled={locked} className={`${inputCls} leading-snug`} placeholder="What does this photo show?"
                    onChange={(e) => setVal((old) => ({ items: old.items.map((x) => (x.id === p.id ? { ...x, caption: e.target.value } : x)) }))} />
                </div>
                {!locked && (
                  <div className="flex flex-col pt-5 text-gray-300 opacity-60 group-hover:opacity-100 group-focus-within:opacity-100">
                    <button type="button" onClick={() => move(i, -1)} className="rounded p-0.5 hover:text-gray-900!" aria-label="Move up" title="Move up"><ChevronUp size="0.875rem" /></button>
                    <button type="button" onClick={() => move(i, 1)} className="rounded p-0.5 hover:text-gray-900!" aria-label="Move down" title="Move down"><ChevronDown size="0.875rem" /></button>
                    <button type="button" onClick={() => setVal((old) => ({ items: old.items.filter((x) => x.id !== p.id) }))} className="rounded p-0.5 hover:text-red-600!" aria-label="Remove photo" title="Remove photo"><Trash2 size="0.8125rem" /></button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {!locked && (
          <div
            role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); photoInput.current?.click(); } }}
            onDragOver={(e) => { e.preventDefault(); setOverPhotos(true); }} onDragLeave={() => setOverPhotos(false)}
            onDrop={(e) => { e.preventDefault(); setOverPhotos(false); addPhotos([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"))); }}
            onClick={() => photoInput.current?.click()}
            className={`flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-5 text-xs focus-visible:outline-2 focus-visible:outline-gray-400 ${overPhotos ? "border-gray-500 bg-gray-50 text-gray-700" : "border-gray-300 text-gray-500 hover:border-gray-400"}`}>
            <ImagePlus size="0.9375rem" /> {items.length ? "Add more photos" : "Drop this month's photos here, or click to choose"}
            <input ref={photoInput} type="file" accept="image/*" multiple className="hidden"
              onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; addPhotos(fs); }} />
          </div>
        )}
      </Card>
    );
  }

  if (sec.kind === "table") {
    const cols = sec.columns ?? [];
    const fields = columnFields(cols, sec.source);
    const widths = sec.widths?.length === cols.length ? sec.widths : cols.map(() => 100 / Math.max(1, cols.length));
    const keyCol = Math.max(0, fields.findIndex((f) => f === "milestone" || f === "description"));
    const columns = cols.map((label, i) => ({
      key: `c${i}`,
      label,
      w: `${Math.max(0.35, widths[i] / 20)}fr`,
      multiline: ["milestone", "description", "controls", "status"].includes(fields[i]) || (fields[i] == null && widths[i] >= 30),
      options: fields[i] === "rating" || fields[i] === "residual" ? RISK_RATINGS : fields[i] === "acceptable" ? ["Yes", "No"] : undefined,
    }));
    const refresh = sec.source && sec.source !== "none"
      ? () => setVal((old) => ({ rows: mergeRows(old.rows ?? [], tableRowsFromSource(sec, project, period), `c${keyCol}`) }))
      : null;
    const noCol = fields.indexOf("no");
    const renumber = (rows) => (noCol < 0 ? rows : rows.map((r, i) => ({ ...r, [`c${noCol}`]: String(i + 1) })));
    return (
      <Card id={id} level={level} title={title} hint={hint} right={!locked && refresh && refreshBtn(refresh)}>
        <OptionalText value={v.intro} onChange={(t) => setVal({ intro: t })} disabled={locked} label="Add a paragraph above the table" />
        <RowsTable rows={v.rows ?? []} onChange={(rows) => setVal({ rows: renumber(rows) })} disabled={locked}
          newRow={() => emptyTableRow(sec)} columns={noCol < 0 ? columns : columns.filter((_, i) => i !== noCol)} />
        <OptionalText value={v.note} onChange={(t) => setVal({ note: t })} disabled={locked} label="Add a note below the table" rows={1} />
      </Card>
    );
  }
  return null;
}
