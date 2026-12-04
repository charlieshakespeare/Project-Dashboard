import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ArrowLeft, Download, FileText, ImagePlus, Trash2, ChevronUp, ChevronDown, Plus, RefreshCw,
  CheckCircle2, Circle, Eye, EyeOff, Lock, Unlock, Sparkles, Loader2, X,
} from "lucide-react";
import * as db from "../db.js";
import {
  periodLabel, activityPeriod, reportTitle, lines, makeId, psrChecklist, imagePaths, RISK_RATINGS,
  dashboardAchieved, dashboardForecast, dashboardRisks, dashboardApprovals, dashboardNextFocus,
  narrativeSuggestions, defaultFinancialText,
} from "./psrModel.js";
import { compressImageFile } from "./psrImages.js";
import { PSR_PAGE } from "./PsrDocument.jsx";

import { ACCENT, inputCls, Card, SmallBtn, LinkBtn, PrimaryBtn, LinesField, Toggle, Suggestions, appendLine, ImageSlot, RowsTable, mergeRows, EditorShell, ExportMenu } from "./editorParts.jsx";
import FramesPreview from "./FramesPreview.jsx";

export function TestModeNotice() {
  return (
    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
      Reports are being saved inside the project record because report storage isn't set up yet. That's fine for trying things out,
      but saving slows down as photos build up. Running <code>supabase/migrations/0022_project_reports.sql</code> switches to proper storage.
    </p>
  );
}

/* ---------- live preview ---------- */

function PsrPreview({ content, period, urls }) {
  const render = async () => {
    const { renderPsrFrames } = await import("./psrExport.js");
    const images = {};
    const add = (key, im) => { if (im?.path) images[key] = { src: urls[im.path] ?? "", w: im.width, h: im.height }; };
    add("cover", content.cover?.image);
    for (const p of content.photos?.items ?? []) add(p.id, p.image);
    if (content.siteMap?.enabled) add("siteMap", content.siteMap.image);
    return renderPsrFrames(content, period, images, { showPlaceholders: true });
  };
  return <FramesPreview render={render} deps={[content, period, urls]} pageW={PSR_PAGE.w} pageH={PSR_PAGE.h} />;
}

/* ---------- editor ---------- */

export default function PsrEditor({ project, report, onBack, onSaved, notify }) {
  const [content, setContent] = useState(report.content);
  const [status, setStatus] = useState(report.status);
  const [saveState, setSaveState] = useState("saved"); // saved | saving | error
  const [urls, setUrls] = useState({});
  const [uploading, setUploading] = useState(0);
  const [exporting, setExporting] = useState("");
  const saver = useRef(db.createPatchDebouncer(800)).current;
  const photoInput = useRef(null);
  const period = report.period;
  const locked = status === "issued";

  useEffect(() => () => saver.flush(), [saver]);

  // Latest content lives in a ref too, so successive updates (e.g. several photo
  // uploads finishing back to back) each build on the newest value, and the save
  // side effects stay out of React's (pure) state updater.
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
  const setIn = (key, patch) => update((c) => ({ ...c, [key]: { ...c[key], ...patch } }));

  // Sign any image paths we don't have display URLs for yet.
  const paths = useMemo(() => imagePaths(content).concat(content.siteMap?.image?.path ?? []), [content]);
  useEffect(() => {
    const missing = paths.filter((p) => p && !urls[p]);
    if (missing.length === 0) return;
    db.signReportImages(missing).then((m) => setUrls((u) => ({ ...u, ...m })));
  }, [paths, urls]);

  const uploadOne = async (file) => {
    setUploading((n) => n + 1);
    try {
      // Test mode stores photos inline in the project record, so keep them smaller.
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

  const addPhotos = async (files) => {
    for (const f of files) {
      const image = await uploadOne(f);
      if (image) update((c) => ({ ...c, photos: { ...c.photos, items: [...(c.photos?.items ?? []), { id: makeId("ph"), image, caption: "" }] } }));
    }
  };

  const suggestions = useMemo(() => narrativeSuggestions(project, period, content), [project, period, content]);
  const checklist = psrChecklist(content);

  const runExport = async (kind) => {
    saver.flush();
    setExporting(kind);
    try {
      const mod = await import("./psrExport.js");
      if (kind === "docx") await mod.exportPsrDocx(content, period);
      else await mod.exportPsrPdf(content, period);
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

  const photos = content.photos?.items ?? [];
  const movePhoto = (i, d) => update((c) => {
    const items = [...c.photos.items];
    const j = i + d;
    if (j < 0 || j >= items.length) return c;
    [items[i], items[j]] = [items[j], items[i]];
    return { ...c, photos: { ...c.photos, items } };
  });

  const SECTION_IDS = {
    "Cover image": "psr-cover", "Key highlights": "psr-highlights", "Site photos": "psr-photos", "Site map image": "psr-sitemap",
    "Project progress": "psr-progress", "Milestones achieved": "psr-achieved", "Forecast milestones": "psr-forecast",
    "Financial status": "psr-financial", "Key risks": "psr-risks", "Next period focus": "psr-next",
  };
  const outline = checklist.map((i) => ({ id: SECTION_IDS[i.label], label: i.label, done: i.done }));

  return (
    <EditorShell
      title={`Project Status Report — ${periodLabel(period)}`}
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
          <ExportMenu onExport={runExport} exporting={exporting} disabled={uploading > 0} />
          {locked
            ? <SmallBtn onClick={() => setReportStatus("draft")}><Unlock size="0.8125rem" /> Reopen</SmallBtn>
            : <PrimaryBtn onClick={() => setReportStatus("issued")} title="Lock this report once it has been sent"><Lock size="0.8125rem" /> Mark as issued</PrimaryBtn>}
        </>
      )}
      preview={<PsrPreview content={content} period={period} urls={urls} />}
    >
          <Card title="Report title" hint={reportTitle(content, period)}>
            <input value={content.projectTitle} onChange={(e) => update({ projectTitle: e.target.value })} disabled={locked} className={inputCls}
              placeholder="e.g. Wandoan Aquatic Centre Revitalisation Project" />
          </Card>

          <Card id="psr-cover" title="Cover image" hint="Carried forward each month — replace it when there's a better aerial or progress shot.">
            <ImageSlot image={content.cover?.image} url={urls[content.cover?.image?.path]} disabled={locked} busy={uploading > 0} aspect="794 / 688"
              onPick={async (f) => { const image = await uploadOne(f); if (image) setIn("cover", { image }); }}
              onRemove={() => setIn("cover", { image: null })} />
          </Card>

          <Card id="psr-highlights" title="Project Snapshot & Key Highlights" hint="One bullet per line.">
            <LinesField value={content.highlights} onChange={(v) => update({ highlights: v })} disabled={locked} minRows={4}
              placeholder="The 90% detailed design package has been approved by Council." />
            <Suggestions items={suggestions} current={content.highlights} disabled={locked} onAdd={(t) => update((c) => ({ ...c, highlights: appendLine(c.highlights, t) }))} />
          </Card>

          <Card id="psr-photos" title="Site images" hint="Photos are numbered as figures automatically, in this order."
            right={(
              <div className="flex rounded border border-gray-200 overflow-hidden text-xs">
                {[[2, "2 per row"], [1, "Full width"]].map(([n, l]) => (
                  <button key={n} type="button" disabled={locked} onClick={() => setIn("photos", { perRow: n })} className="px-2 py-1"
                    style={(content.photos?.perRow ?? 2) === n ? { background: ACCENT, color: "#000" } : { color: "#6B7280" }}>{l}</button>
                ))}
              </div>
            )}>
            <textarea value={content.photos?.intro ?? ""} onChange={(e) => setIn("photos", { intro: e.target.value })} rows={2} disabled={locked} className={inputCls}
              placeholder="The images below show progress across the site…" />
            {photos.map((p, i) => (
              <div key={p.id} className="group flex items-start gap-3">
                <div className="w-28 shrink-0 overflow-hidden rounded bg-gray-50" style={{ aspectRatio: (content.photos?.perRow ?? 2) === 2 ? "303 / 357" : "4 / 3" }}>
                  {urls[p.image?.path] && <img src={urls[p.image.path]} alt="" className="h-full w-full object-cover" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="mb-1 text-xs text-gray-500">Figure {i + 1} caption</div>
                  <textarea value={p.caption} rows={2} disabled={locked} className={inputCls} placeholder="What does this photo show?"
                    onChange={(e) => update((c) => ({ ...c, photos: { ...c.photos, items: c.photos.items.map((x) => (x.id === p.id ? { ...x, caption: e.target.value } : x)) } }))} />
                </div>
                {!locked && (
                  <div className="flex flex-col text-gray-400">
                    <button type="button" onClick={() => movePhoto(i, -1)} className="p-0.5 hover:text-black!"><ChevronUp size="0.875rem" /></button>
                    <button type="button" onClick={() => movePhoto(i, 1)} className="p-0.5 hover:text-black!"><ChevronDown size="0.875rem" /></button>
                    <button type="button" onClick={() => update((c) => ({ ...c, photos: { ...c.photos, items: c.photos.items.filter((x) => x.id !== p.id) } }))} className="p-0.5 hover:text-red-500!"><Trash2 size="0.8125rem" /></button>
                  </div>
                )}
              </div>
            ))}
            {!locked && (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); addPhotos([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"))); }}
                onClick={() => photoInput.current?.click()}
                className="cursor-pointer rounded border-2 border-dashed border-gray-200 px-3 py-4 text-center text-xs text-gray-400 hover:border-gray-300">
                <ImagePlus size="1rem" className="mx-auto mb-1" /> Drop site photos here or click to choose (several at once is fine)
                <input ref={photoInput} type="file" accept="image/*" multiple className="hidden"
                  onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; addPhotos(fs); }} />
              </div>
            )}
          </Card>

          <Card id="psr-sitemap" title="Site map" hint="Carried forward each month once set up."
            right={<Toggle checked={content.siteMap?.enabled} onChange={(v) => setIn("siteMap", { enabled: v })} label="Include" disabled={locked} />}>
            {content.siteMap?.enabled && (
              <>
                <textarea value={content.siteMap.intro} onChange={(e) => setIn("siteMap", { intro: e.target.value })} rows={2} disabled={locked} className={inputCls} />
                <LinesField value={content.siteMap.zones} onChange={(v) => setIn("siteMap", { zones: v })} disabled={locked} minRows={2}
                  placeholder={"Zone A – Library and art gallery\nZone B – Pavilion"} />
                <ImageSlot image={content.siteMap.image} url={urls[content.siteMap.image?.path]} disabled={locked} busy={uploading > 0} label="Upload site plan"
                  onPick={async (f) => { const image = await uploadOne(f); if (image) setIn("siteMap", { image }); }}
                  onRemove={() => setIn("siteMap", { image: null })} />
                <input value={content.siteMap.caption} onChange={(e) => setIn("siteMap", { caption: e.target.value })} disabled={locked} className={inputCls} placeholder="Caption" />
              </>
            )}
          </Card>

          <Card id="psr-progress" title="Project progress" hint="Sub-headings carry forward; bullets start empty each month. One bullet per line.">
            {(content.progress ?? []).map((p, i) => (
              <div key={p.id} className="space-y-2 rounded-md border border-gray-200 p-3">
                <div className="flex items-center gap-2">
                  <input value={p.heading} disabled={locked} className={`${inputCls} xb-head`}
                    onChange={(e) => update((c) => ({ ...c, progress: c.progress.map((x) => (x.id === p.id ? { ...x, heading: e.target.value } : x)) }))} />
                  {!locked && (
                    <button type="button" title="Remove sub-heading" className="text-gray-300! hover:text-red-500!"
                      onClick={() => update((c) => ({ ...c, progress: c.progress.filter((x) => x.id !== p.id) }))}><X size="0.875rem" /></button>
                  )}
                </div>
                <LinesField value={p.text} disabled={locked}
                  onChange={(v) => update((c) => ({ ...c, progress: c.progress.map((x) => (x.id === p.id ? { ...x, text: v } : x)) }))} />
                {i === 0 && (
                  <Suggestions items={suggestions} current={p.text} disabled={locked} collapsed
                    onAdd={(t) => update((c) => ({ ...c, progress: c.progress.map((x) => (x.id === p.id ? { ...x, text: appendLine(x.text, t) } : x)) }))} />
                )}
              </div>
            ))}
            {!locked && (
              <div className="flex flex-wrap gap-4">
                {["Detailed Design", "Construction & Delivery"].filter((h) => !(content.progress ?? []).some((p) => p.heading === h)).map((h) => (
                  <LinkBtn key={h} onClick={() => update((c) => ({ ...c, progress: [...(c.progress ?? []), { id: makeId("prog"), heading: h, text: "" }] }))}><Plus size="0.8125rem" /> {h}</LinkBtn>
                ))}
                <LinkBtn onClick={() => update((c) => ({ ...c, progress: [...(c.progress ?? []), { id: makeId("prog"), heading: "New sub-heading", text: "" }] }))}><Plus size="0.8125rem" /> Another sub-heading</LinkBtn>
              </div>
            )}
            <div className="pt-1">
              <div className="xb-head mb-1 text-[0.8125rem] text-gray-800">Stakeholder Engagement</div>
              <LinesField value={content.stakeholder} onChange={(v) => update({ stakeholder: v })} disabled={locked} minRows={2}
                placeholder="A communication letter was issued to nearby neighbours…" />
            </div>
          </Card>

          <Card id="psr-achieved" title="Milestones/Activities achieved this period" hint={`Completed milestones dated ${periodLabel(activityPeriod(period))}, plus last month's forecast to confirm.`}
            right={!locked && <LinkBtn onClick={() => update((c) => ({ ...c, achieved: mergeRows(c.achieved ?? [], dashboardAchieved(project, period), "milestone") }))}><RefreshCw size="0.75rem" /> Refill from dashboard</LinkBtn>}>
            <RowsTable rows={content.achieved ?? []} onChange={(rows) => update({ achieved: rows })} disabled={locked}
              newRow={() => ({ id: makeId("ach"), milestone: "", start: "", status: "" })}
              columns={[
                { key: "milestone", label: "Milestone", w: "1.3fr", multiline: true },
                { key: "start", label: "Start date", w: "0.7fr", placeholder: "September 2026" },
                { key: "status", label: "Completion date / status", w: "1.3fr", multiline: true, placeholder: `Completed during ${periodLabel(activityPeriod(period))}.` },
              ]} />
          </Card>

          <Card id="psr-forecast" title="Forecast milestones/activities" hint="Incomplete milestones due by the end of this reporting month."
            right={!locked && <LinkBtn onClick={() => update((c) => ({ ...c, forecast: mergeRows(c.forecast ?? [], dashboardForecast(project, period), "milestone") }))}><RefreshCw size="0.75rem" /> Refill from dashboard</LinkBtn>}>
            <RowsTable rows={content.forecast ?? []} onChange={(rows) => update({ forecast: rows })} disabled={locked}
              newRow={() => ({ id: makeId("fc"), milestone: "", date: periodLabel(period) })}
              columns={[
                { key: "milestone", label: "Milestone", w: "1.6fr" },
                { key: "date", label: "Forecast date", w: "0.8fr", placeholder: periodLabel(period) },
              ]} />
          </Card>

          <Card id="psr-financial" title="Financial status" hint="Carried forward — edit what's changed."
            right={(
              <>
                {!locked && content.financial?.enabled && <LinkBtn onClick={() => setIn("financial", { text: defaultFinancialText(project) })} title="Replace with standard wording for the current budget status"><RefreshCw size="0.75rem" /> Use standard wording</LinkBtn>}
                <Toggle checked={content.financial?.enabled} onChange={(v) => setIn("financial", { enabled: v })} label="Include" disabled={locked} />
              </>
            )}>
            {content.financial?.enabled && <LinesField value={content.financial.text} onChange={(v) => setIn("financial", { text: v })} disabled={locked} minRows={3} />}
          </Card>

          <Card id="psr-risks" title="Key risk & focus areas" hint="Carried forward — update ratings and controls after the monthly risk workshop."
            right={(
              <>
                {!locked && <LinkBtn onClick={() => setIn("risks", { rows: mergeRows(content.risks?.rows ?? [], dashboardRisks(project), "description").slice(0, 8) })} title="Add the project's key risks from the Risks page"><RefreshCw size="0.75rem" /> Refill from dashboard</LinkBtn>}
                <Toggle checked={content.pageBreakBeforeRisks} onChange={(v) => update({ pageBreakBeforeRisks: v })} label="New page" disabled={locked} />
              </>
            )}>
            <textarea value={content.risks?.intro ?? ""} onChange={(e) => setIn("risks", { intro: e.target.value })} rows={3} disabled={locked} className={inputCls} />
            <RowsTable rows={content.risks?.rows ?? []} onChange={(rows) => setIn("risks", { rows })} disabled={locked} addLabel="Add risk"
              newRow={() => ({ id: makeId("risk"), description: "", rating: "High", controls: "", residual: "Medium", acceptable: "Yes" })}
              columns={[
                { key: "description", label: "Risk description", w: "1.4fr", multiline: true },
                { key: "controls", label: "Control measures", w: "1.6fr", multiline: true },
                { key: "rating", label: "Rating", w: "0.6fr", options: RISK_RATINGS },
                { key: "residual", label: "Residual", w: "0.6fr", options: RISK_RATINGS },
                { key: "acceptable", label: "Acceptable?", w: "0.55fr", options: ["Yes", "No"] },
              ]} />
            <input value={content.risks?.note ?? ""} onChange={(e) => setIn("risks", { note: e.target.value })} disabled={locked} className={inputCls}
              placeholder="Optional note under the table, e.g. The ratings of risks 1, 2 and 3 will decrease when…" />
          </Card>

          <Card id="psr-approvals" title="Approvals/Certification" hint="From the project's Approvals list; underway items carry forward."
            right={!locked && (
              <LinkBtn onClick={() => {
                const d = dashboardApprovals(project);
                update((c) => ({ ...c, approvals: {
                  completed: [...lines(c.approvals?.completed), ...d.completed].filter((v, i, a) => a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i).join("\n"),
                  underway: d.underway.length ? d.underway.join("\n") : c.approvals?.underway ?? "",
                } }));
              }}><RefreshCw size="0.75rem" /> Refill from dashboard</LinkBtn>
            )}>
            <div className="grid gap-3 md:grid-cols-2">
              <div><div className="text-[0.6875rem] text-gray-500 mb-1">Completed</div><LinesField value={content.approvals?.completed} onChange={(v) => setIn("approvals", { completed: v })} disabled={locked} minRows={3} /></div>
              <div><div className="text-[0.6875rem] text-gray-500 mb-1">Underway</div><LinesField value={content.approvals?.underway} onChange={(v) => setIn("approvals", { underway: v })} disabled={locked} minRows={3} /></div>
            </div>
          </Card>

          <Card id="psr-next" title="Next reporting period focus" hint="Prefilled from open actions due this month or marked high/critical urgency."
            right={!locked && <LinkBtn onClick={() => update((c) => ({ ...c, nextFocus: [...new Set([...lines(c.nextFocus), ...dashboardNextFocus(project, period)])].join("\n") }))}><RefreshCw size="0.75rem" /> Refill from dashboard</LinkBtn>}>
            <LinesField value={content.nextFocus} onChange={(v) => update({ nextFocus: v })} disabled={locked} minRows={4} />
          </Card>
    </EditorShell>
  );
}
