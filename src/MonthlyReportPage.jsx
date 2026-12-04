import { useState, useRef, useMemo } from "react";
import {
  FileText, Download, RefreshCw, CalendarPlus, Upload, X, Plus,
  ChevronDown, ChevronRight, Eye, Sparkles, Image as ImageIcon,
  ArrowUp, ArrowDown,
} from "lucide-react";
import {
  buildInitialMonthlyReport,
  syncReportWithDashboard,
  rollReportToNewMonth,
  downloadMonthlyReportDocx,
} from "./monthlyReportExport.js";

const ACCENT = "#92D050";

/** Compress an uploaded image file to a crisp <=1200px JPEG dataUrl so it persists fast and renders cleanly in Word. */
function compressImageFile(file, maxWidth = 1200, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file"));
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
        resolve({
          dataUrl: canvas.toDataURL("image/jpeg", quality),
          width,
          height,
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function linesToArray(text) {
  return String(text ?? "").split("\n");
}
function arrayToLines(arr) {
  return (Array.isArray(arr) ? arr : []).join("\n");
}
function nonEmpty(arr) {
  return (Array.isArray(arr) ? arr : []).map((s) => String(s ?? "").trim()).filter(Boolean);
}

export default function MonthlyReportPage({ project, onChange }) {
  const heroInputRef = useRef(null);
  const siteMapInputRef = useRef(null);
  const photosInputRef = useRef(null);

  const [tab, setTab] = useState("input"); // "input" | "autofilled" | "preview"
  const [showStandingAssets, setShowStandingAssets] = useState(!project.monthlyReport?.heroImage);
  const [exporting, setExporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [confirmNewMonth, setConfirmNewMonth] = useState(false);

  // If the project has no saved monthlyReport yet, initialize from live dashboard data in-memory
  // (saved to Supabase on first edit or sync).
  const report = useMemo(
    () => project.monthlyReport ?? buildInitialMonthlyReport(project),
    [project]
  );

  const patchReport = (patch) => {
    onChange({ ...report, ...patch });
  };

  const handleSyncDashboard = () => {
    const synced = syncReportWithDashboard(project, report);
    onChange(synced);
    setStatusMsg("Synced milestones, top risks, approvals, financial status, and actions from the dashboard.");
    setTimeout(() => setStatusMsg(""), 4000);
  };

  const handleNewMonth = () => {
    const fresh = rollReportToNewMonth(project, report);
    onChange(fresh);
    setConfirmNewMonth(false);
    setStatusMsg("Started a fresh monthly report — standing hero & site map kept, dashboard tables refreshed.");
    setTimeout(() => setStatusMsg(""), 4000);
  };

  const handleDownloadDocx = async () => {
    setExporting(true);
    setStatusMsg("");
    try {
      await downloadMonthlyReportDocx(project.name, report);
    } catch (e) {
      setStatusMsg(`Export failed: ${e.message || "unknown error"}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePickSingleImage = async (file, field) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      patchReport({ [field]: compressed });
    } catch (e) {
      setStatusMsg(e.message);
    }
  };

  const handleAddSitePhotos = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    try {
      const uploaded = await Promise.all(
        files.map(async (f) => {
          const img = await compressImageFile(f);
          return { id: crypto.randomUUID(), ...img, caption: "" };
        })
      );
      patchReport({ siteImages: [...(report.siteImages ?? []), ...uploaded] });
    } catch (e) {
      setStatusMsg(e.message);
    }
  };

  const movePhoto = (idx, dir) => {
    const list = [...(report.siteImages ?? [])];
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    patchReport({ siteImages: list });
  };

  const autoFilledCount =
    (report.achievedMilestones?.length ?? 0) +
    (report.forecastMilestones?.length ?? 0) +
    (report.topRisks?.length ?? 0) +
    nonEmpty(report.approvalsCompleted).length +
    nonEmpty(report.approvalsUnderway).length +
    nonEmpty(report.nextPeriodFocus).length;

  return (
    <div className="max-w-5xl space-y-4">
      {/* Hidden file inputs */}
      <input
        ref={heroInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => { handlePickSingleImage(e.target.files?.[0], "heroImage"); e.target.value = ""; }}
      />
      <input
        ref={siteMapInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => { handlePickSingleImage(e.target.files?.[0], "siteMapImage"); e.target.value = ""; }}
      />
      <input
        ref={photosInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => { handleAddSitePhotos(e.target.files); e.target.value = ""; }}
      />

      {/* Top Header & Action Bar */}
      <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="grid h-8 w-8 place-items-center rounded-md" style={{ background: "#F1F8E6", color: "#4F7A1F" }}>
              <FileText size="1rem" />
            </div>
            <div>
              <h2 className="xb-head text-sm text-black">Monthly Project Status Report</h2>
              <p className="text-[0.6875rem] text-gray-500">
                Auto-populates risks, milestones, approvals &amp; focus items from this project — just add this month&apos;s highlights &amp; photos.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={report.reportMonth || ""}
              onChange={(e) => patchReport({ reportMonth: e.target.value })}
              placeholder="e.g. December 2026"
              className="w-36 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
              title="Reporting month shown in the report title"
            />
            <button
              type="button"
              onClick={handleSyncDashboard}
              className="flex items-center gap-1.5 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
              title="Refresh risks, milestones, approvals, financial status and open actions from live dashboard data"
            >
              <RefreshCw size="0.75rem" /> Sync from dashboard
            </button>
            {!confirmNewMonth ? (
              <button
                type="button"
                onClick={() => setConfirmNewMonth(true)}
                className="flex items-center gap-1.5 rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs hover:bg-gray-50"
                title="Clear last month's photos & notes while keeping Hero image, Site Map, and re-syncing dashboard data"
              >
                <CalendarPlus size="0.75rem" /> New month
              </button>
            ) : (
              <span className="flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs">
                <span className="text-amber-800">Reset monthly notes &amp; photos?</span>
                <button type="button" onClick={handleNewMonth} className="xb-head" style={{ color: "#b45309" }}>Yes</button>
                <button type="button" onClick={() => setConfirmNewMonth(false)} style={{ color: "#6b7280" }}>Cancel</button>
              </span>
            )}
            <button
              type="button"
              disabled={exporting}
              onClick={handleDownloadDocx}
              className="flex items-center gap-1.5 rounded px-3 py-1.5 text-xs xb-head disabled:opacity-50"
              style={{ background: ACCENT, color: "#000" }}
            >
              <Download size="0.8125rem" /> {exporting ? "Generating…" : "Download Word (.docx)"}
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="mt-3 flex items-center gap-1 border-t border-gray-100 pt-2.5">
          {[
            { key: "input", label: "1. Monthly Input", icon: Sparkles },
            { key: "autofilled", label: `2. Auto-filled Sections (${autoFilledCount})`, icon: RefreshCw },
            { key: "preview", label: "3. Live Preview", icon: Eye },
          ].map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="flex items-center gap-1.5 rounded px-3 py-1.5 text-xs"
              style={tab === key
                ? { background: "#F1F8E6", color: "#3F6B16", fontWeight: 600 }
                : { color: "#4b5563" }}
            >
              <Icon size="0.8125rem" /> {label}
            </button>
          ))}
        </div>

        {statusMsg && (
          <div className="mt-2 rounded bg-[#F1F8E6] px-3 py-1.5 text-xs text-[#3F6B16]">
            {statusMsg}
          </div>
        )}
      </div>

      {/* TAB 1: MINIMAL MONTHLY INPUT */}
      {tab === "input" && (
        <div className="space-y-4">
          {/* Key Highlights */}
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between mb-1.5">
              <label className="xb-head text-xs uppercase tracking-wide text-gray-700">
                Project Snapshot &amp; Key Highlights
              </label>
              <span className="text-[0.6875rem] text-gray-400">One bullet per line</span>
            </div>
            <textarea
              rows={5}
              value={arrayToLines(report.highlights)}
              onChange={(e) => patchReport({ highlights: linesToArray(e.target.value) })}
              placeholder={"Blockwork walls and base slab for the basement area were completed.\nReinforcement and initial pours for the ground level slab commenced.\nPrecast shop drawings were submitted for Zone A."}
              className="w-full rounded border border-gray-200 bg-white p-2.5 text-xs leading-relaxed outline-none focus:border-gray-400"
            />
          </div>

          {/* Site Progress Photos */}
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <span className="xb-head text-xs uppercase tracking-wide text-gray-700">Site Images</span>
                <span className="ml-2 text-[0.6875rem] text-gray-400">Auto-numbered as Figure 1, Figure 2…</span>
              </div>
              <button
                type="button"
                onClick={() => photosInputRef.current?.click()}
                className="flex items-center gap-1 rounded border border-gray-200 bg-white px-2.5 py-1 text-xs hover:bg-gray-50"
              >
                <Upload size="0.75rem" /> Add photos
              </button>
            </div>
            <input
              type="text"
              value={report.siteImagesIntro || ""}
              onChange={(e) => patchReport({ siteImagesIntro: e.target.value })}
              placeholder="Intro sentence for Site Images section…"
              className="mb-3 w-full rounded border border-gray-200 bg-gray-50/50 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400 focus:bg-white"
            />

            {(report.siteImages ?? []).length === 0 ? (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); handleAddSitePhotos(e.dataTransfer.files); }}
                onClick={() => photosInputRef.current?.click()}
                className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-gray-300 py-8 text-center hover:bg-gray-50"
              >
                <ImageIcon size="1.25rem" className="text-gray-400 mb-1.5" />
                <p className="text-xs text-gray-600">Drop site progress photos here, or click to select multiple</p>
              </div>
            ) : (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); handleAddSitePhotos(e.dataTransfer.files); }}
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              >
                {(report.siteImages ?? []).map((photo, idx) => (
                  <div key={photo.id} className="rounded-md border border-gray-200 overflow-hidden bg-gray-50/50">
                    <div className="relative h-40 bg-gray-100">
                      <img src={photo.dataUrl} alt="" className="h-full w-full object-cover" />
                      <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => movePhoto(idx, -1)}
                            className="rounded bg-black/60 p-1 hover:bg-black/80"
                            style={{ color: "#fff" }}
                            title="Move earlier"
                          >
                            <ArrowUp size="0.6875rem" />
                          </button>
                        )}
                        {idx < (report.siteImages ?? []).length - 1 && (
                          <button
                            type="button"
                            onClick={() => movePhoto(idx, 1)}
                            className="rounded bg-black/60 p-1 hover:bg-black/80"
                            style={{ color: "#fff" }}
                            title="Move later"
                          >
                            <ArrowDown size="0.6875rem" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => patchReport({ siteImages: report.siteImages.filter((p) => p.id !== photo.id) })}
                          className="rounded bg-black/60 p-1 hover:bg-red-600"
                          style={{ color: "#fff" }}
                          title="Remove photo"
                        >
                          <X size="0.6875rem" />
                        </button>
                      </div>
                      <span className="absolute left-1.5 bottom-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[0.625rem] text-white xb-head">
                        Figure {idx + 1}
                      </span>
                    </div>
                    <div className="p-2">
                      <input
                        type="text"
                        value={photo.caption || ""}
                        onChange={(e) => patchReport({
                          siteImages: report.siteImages.map((p) => (p.id === photo.id ? { ...p, caption: e.target.value } : p)),
                        })}
                        placeholder={`Caption for Figure ${idx + 1}…`}
                        className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs outline-none focus:border-gray-400"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Project Progress */}
          <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="xb-head text-xs uppercase tracking-wide text-gray-700">Project Progress</span>
              <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!!report.includeDetailedDesign}
                  onChange={(e) => patchReport({ includeDetailedDesign: e.target.checked })}
                />
                Include Detailed Design section
              </label>
            </div>

            {report.includeDetailedDesign && (
              <div>
                <div className="mb-1 text-[0.6875rem] font-medium text-gray-600">Detailed Design (one bullet per line)</div>
                <textarea
                  rows={3}
                  value={arrayToLines(report.progressDesign)}
                  onChange={(e) => patchReport({ progressDesign: linesToArray(e.target.value) })}
                  placeholder="90% detailed design package approved by Council…"
                  className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
                />
              </div>
            )}

            <div>
              <div className="mb-1 text-[0.6875rem] font-medium text-gray-600">Construction &amp; Delivery (one bullet per line)</div>
              <textarea
                rows={4}
                value={arrayToLines(report.progressConstruction)}
                onChange={(e) => patchReport({ progressConstruction: linesToArray(e.target.value) })}
                placeholder="Key construction, shop drawing, and delivery updates this month…"
                className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
              />
            </div>

            <div>
              <div className="mb-1 text-[0.6875rem] font-medium text-gray-600">Stakeholder Engagement (one bullet per line)</div>
              <textarea
                rows={3}
                value={arrayToLines(report.progressStakeholder)}
                onChange={(e) => patchReport({ progressStakeholder: linesToArray(e.target.value) })}
                placeholder="Workshops, neighbour notices, authority meetings, funding reports…"
                className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
              />
            </div>
          </div>

          {/* Standing Project Assets (set once, reused every month) */}
          <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setShowStandingAssets((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-gray-50"
            >
              <span className="flex items-center gap-2 text-xs xb-head text-gray-700">
                {showStandingAssets ? <ChevronDown size="0.875rem" /> : <ChevronRight size="0.875rem" />}
                Standing Project Images (Cover Render &amp; Site Map — saved once, reused every month)
              </span>
              <span className="text-[0.6875rem] text-gray-400">
                {report.heroImage ? "Cover set" : "No cover"} · {report.includeSiteMap && report.siteMapImage ? "Site map on" : "Site map off"}
              </span>
            </button>
            {showStandingAssets && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-gray-100 p-4">
                {/* Cover / Hero image */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-gray-700">Cover / Hero Image</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => heroInputRef.current?.click()}
                        className="rounded border border-gray-200 px-2 py-0.5 text-[0.6875rem] hover:bg-gray-50"
                      >
                        {report.heroImage ? "Replace" : "Upload"}
                      </button>
                      {report.heroImage && (
                        <button
                          type="button"
                          onClick={() => patchReport({ heroImage: null })}
                          className="rounded p-0.5 hover:bg-red-50"
                          style={{ color: "#9ca3af" }}
                        >
                          <X size="0.75rem" />
                        </button>
                      )}
                    </div>
                  </div>
                  {report.heroImage ? (
                    <img src={report.heroImage.dataUrl} alt="" className="h-36 w-full rounded border border-gray-200 object-cover" />
                  ) : (
                    <div
                      onClick={() => heroInputRef.current?.click()}
                      className="grid h-36 cursor-pointer place-items-center rounded border border-dashed border-gray-300 text-xs text-gray-400 hover:bg-gray-50"
                    >
                      Click to upload cover render / aerial photo
                    </div>
                  )}
                </div>

                {/* Site Map */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!report.includeSiteMap}
                        onChange={(e) => patchReport({ includeSiteMap: e.target.checked })}
                      />
                      Include Site Map
                    </label>
                    {report.includeSiteMap && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => siteMapInputRef.current?.click()}
                          className="rounded border border-gray-200 px-2 py-0.5 text-[0.6875rem] hover:bg-gray-50"
                        >
                          {report.siteMapImage ? "Replace" : "Upload"}
                        </button>
                        {report.siteMapImage && (
                          <button
                            type="button"
                            onClick={() => patchReport({ siteMapImage: null })}
                            className="rounded p-0.5 hover:bg-red-50"
                            style={{ color: "#9ca3af" }}
                          >
                            <X size="0.75rem" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {report.includeSiteMap && (
                    <div className="space-y-2">
                      {report.siteMapImage ? (
                        <img src={report.siteMapImage.dataUrl} alt="" className="h-28 w-full rounded border border-gray-200 object-contain bg-gray-50" />
                      ) : (
                        <div
                          onClick={() => siteMapInputRef.current?.click()}
                          className="grid h-28 cursor-pointer place-items-center rounded border border-dashed border-gray-300 text-xs text-gray-400 hover:bg-gray-50"
                        >
                          Click to upload site plan image
                        </div>
                      )}
                      <textarea
                        rows={2}
                        value={report.siteMapZones || ""}
                        onChange={(e) => patchReport({ siteMapZones: e.target.value })}
                        placeholder={"Optional zone legend (one per line):\nZone A – Library and art gallery\nZone B – Pavilion"}
                        className="w-full rounded border border-gray-200 p-1.5 text-[0.6875rem] outline-none focus:border-gray-400"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: AUTO-FILLED SECTIONS (EDITABLE OVERRIDES) */}
      {tab === "autofilled" && (
        <div className="space-y-4">
          {/* Milestones Achieved */}
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="xb-head text-xs uppercase tracking-wide text-gray-700">
                Milestones / Activities Achieved This Period
              </span>
              <button
                type="button"
                onClick={() => patchReport({
                  achievedMilestones: [
                    ...(report.achievedMilestones ?? []),
                    { id: crypto.randomUUID(), milestone: "", startDate: "", completionStatus: "" },
                  ],
                })}
                className="flex items-center gap-1 text-xs text-gray-600 hover:text-black"
              >
                <Plus size="0.75rem" /> Add row
              </button>
            </div>
            <div className="space-y-1.5">
              {(report.achievedMilestones ?? []).map((m) => (
                <div key={m.id} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={m.milestone}
                    onChange={(e) => patchReport({
                      achievedMilestones: report.achievedMilestones.map((x) => (x.id === m.id ? { ...x, milestone: e.target.value } : x)),
                    })}
                    placeholder="Milestone"
                    className="col-span-5 rounded border border-gray-200 px-2 py-1 text-xs outline-none focus:border-gray-400"
                  />
                  <input
                    type="text"
                    value={m.startDate}
                    onChange={(e) => patchReport({
                      achievedMilestones: report.achievedMilestones.map((x) => (x.id === m.id ? { ...x, startDate: e.target.value } : x)),
                    })}
                    placeholder="Start date (e.g. Oct 2026)"
                    className="col-span-2 rounded border border-gray-200 px-2 py-1 text-xs outline-none focus:border-gray-400"
                  />
                  <input
                    type="text"
                    value={m.completionStatus}
                    onChange={(e) => patchReport({
                      achievedMilestones: report.achievedMilestones.map((x) => (x.id === m.id ? { ...x, completionStatus: e.target.value } : x)),
                    })}
                    placeholder="Completion date / status"
                    className="col-span-4 rounded border border-gray-200 px-2 py-1 text-xs outline-none focus:border-gray-400"
                  />
                  <button
                    type="button"
                    onClick={() => patchReport({ achievedMilestones: report.achievedMilestones.filter((x) => x.id !== m.id) })}
                    className="col-span-1 justify-self-end rounded p-1 hover:bg-red-50"
                    style={{ color: "#9ca3af" }}
                  >
                    <X size="0.75rem" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Forecast Milestones */}
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="xb-head text-xs uppercase tracking-wide text-gray-700">
                Forecast Milestones / Activities for Upcoming Period
              </span>
              <button
                type="button"
                onClick={() => patchReport({
                  forecastMilestones: [
                    ...(report.forecastMilestones ?? []),
                    { id: crypto.randomUUID(), milestone: "", forecastDate: "" },
                  ],
                })}
                className="flex items-center gap-1 text-xs text-gray-600 hover:text-black"
              >
                <Plus size="0.75rem" /> Add row
              </button>
            </div>
            <div className="space-y-1.5">
              {(report.forecastMilestones ?? []).map((m) => (
                <div key={m.id} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={m.milestone}
                    onChange={(e) => patchReport({
                      forecastMilestones: report.forecastMilestones.map((x) => (x.id === m.id ? { ...x, milestone: e.target.value } : x)),
                    })}
                    placeholder="Forecast milestone"
                    className="col-span-8 rounded border border-gray-200 px-2 py-1 text-xs outline-none focus:border-gray-400"
                  />
                  <input
                    type="text"
                    value={m.forecastDate}
                    onChange={(e) => patchReport({
                      forecastMilestones: report.forecastMilestones.map((x) => (x.id === m.id ? { ...x, forecastDate: e.target.value } : x)),
                    })}
                    placeholder="Forecast date (e.g. Nov 2026)"
                    className="col-span-3 rounded border border-gray-200 px-2 py-1 text-xs outline-none focus:border-gray-400"
                  />
                  <button
                    type="button"
                    onClick={() => patchReport({ forecastMilestones: report.forecastMilestones.filter((x) => x.id !== m.id) })}
                    className="col-span-1 justify-self-end rounded p-1 hover:bg-red-50"
                    style={{ color: "#9ca3af" }}
                  >
                    <X size="0.75rem" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Financial Status */}
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between mb-2">
              <label className="flex items-center gap-2 xb-head text-xs uppercase tracking-wide text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!report.includeFinancial}
                  onChange={(e) => patchReport({ includeFinancial: e.target.checked })}
                />
                Financial Status
              </label>
              <span className="text-[0.6875rem] text-gray-400">Auto-drafted from Budget health</span>
            </div>
            {report.includeFinancial && (
              <textarea
                rows={3}
                value={report.financialStatus || ""}
                onChange={(e) => patchReport({ financialStatus: e.target.value })}
                className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
              />
            )}
          </div>

          {/* Key Risk & Focus Areas (Top 5) */}
          <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="xb-head text-xs uppercase tracking-wide text-gray-700">
                Key Risk &amp; Focus Areas (Top 5)
              </span>
              <button
                type="button"
                onClick={() => patchReport({
                  topRisks: [
                    ...(report.topRisks ?? []),
                    { id: crypto.randomUUID(), description: "", rating: "High", controls: "", residualRisk: "Medium", acceptable: "Yes" },
                  ],
                })}
                className="flex items-center gap-1 text-xs text-gray-600 hover:text-black"
              >
                <Plus size="0.75rem" /> Add risk
              </button>
            </div>
            <div className="space-y-2">
              {(report.topRisks ?? []).map((r, i) => (
                <div key={r.id} className="grid grid-cols-12 gap-2 items-start rounded border border-gray-100 bg-gray-50/50 p-2">
                  <div className="col-span-4">
                    <div className="text-[0.625rem] text-gray-400 mb-0.5">#{i + 1} Risk Description</div>
                    <textarea
                      rows={2}
                      value={r.description}
                      onChange={(e) => patchReport({
                        topRisks: report.topRisks.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)),
                      })}
                      className="w-full rounded border border-gray-200 bg-white p-1.5 text-xs outline-none"
                    />
                  </div>
                  <div className="col-span-4">
                    <div className="text-[0.625rem] text-gray-400 mb-0.5">Control Measures</div>
                    <textarea
                      rows={2}
                      value={r.controls}
                      onChange={(e) => patchReport({
                        topRisks: report.topRisks.map((x) => (x.id === r.id ? { ...x, controls: e.target.value } : x)),
                      })}
                      className="w-full rounded border border-gray-200 bg-white p-1.5 text-xs outline-none"
                    />
                  </div>
                  <div className="col-span-3 grid grid-cols-3 gap-1">
                    <div>
                      <div className="text-[0.625rem] text-gray-400 mb-0.5">Rating</div>
                      <select
                        value={r.rating || "High"}
                        onChange={(e) => patchReport({
                          topRisks: report.topRisks.map((x) => (x.id === r.id ? { ...x, rating: e.target.value } : x)),
                        })}
                        className="w-full rounded border border-gray-200 bg-white px-1 py-1 text-[0.6875rem]"
                      >
                        <option>High</option><option>Medium</option><option>Low</option>
                      </select>
                    </div>
                    <div>
                      <div className="text-[0.625rem] text-gray-400 mb-0.5">Residual</div>
                      <select
                        value={r.residualRisk || "Medium"}
                        onChange={(e) => patchReport({
                          topRisks: report.topRisks.map((x) => (x.id === r.id ? { ...x, residualRisk: e.target.value } : x)),
                        })}
                        className="w-full rounded border border-gray-200 bg-white px-1 py-1 text-[0.6875rem]"
                      >
                        <option>High</option><option>Medium</option><option>Low</option>
                      </select>
                    </div>
                    <div>
                      <div className="text-[0.625rem] text-gray-400 mb-0.5">Accept?</div>
                      <select
                        value={r.acceptable || "Yes"}
                        onChange={(e) => patchReport({
                          topRisks: report.topRisks.map((x) => (x.id === r.id ? { ...x, acceptable: e.target.value } : x)),
                        })}
                        className="w-full rounded border border-gray-200 bg-white px-1 py-1 text-[0.6875rem]"
                      >
                        <option>Yes</option><option>No</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => patchReport({ topRisks: report.topRisks.filter((x) => x.id !== r.id) })}
                    className="col-span-1 justify-self-end mt-4 rounded p-1 hover:bg-red-50"
                    style={{ color: "#9ca3af" }}
                  >
                    <X size="0.75rem" />
                  </button>
                </div>
              ))}
            </div>
            <input
              type="text"
              value={report.riskNote || ""}
              onChange={(e) => patchReport({ riskNote: e.target.value })}
              placeholder="Optional note below table (e.g. The ratings of risks 1, 2 and 3 will decrease as confidence builds…)"
              className="w-full rounded border border-gray-200 px-2.5 py-1.5 text-xs outline-none focus:border-gray-400"
            />
          </div>

          {/* Approvals / Certification */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-gray-200 bg-white p-4">
              <div className="mb-1.5 xb-head text-xs uppercase tracking-wide text-gray-700">Approvals — Completed</div>
              <textarea
                rows={4}
                value={arrayToLines(report.approvalsCompleted)}
                onChange={(e) => patchReport({ approvalsCompleted: linesToArray(e.target.value) })}
                placeholder="One completed approval per line…"
                className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
              />
            </div>
            <div className="rounded-lg border border-gray-200 bg-white p-4">
              <div className="mb-1.5 xb-head text-xs uppercase tracking-wide text-gray-700">Approvals — Underway</div>
              <textarea
                rows={4}
                value={arrayToLines(report.approvalsUnderway)}
                onChange={(e) => patchReport({ approvalsUnderway: linesToArray(e.target.value) })}
                placeholder="One underway approval per line…"
                className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
              />
            </div>
          </div>

          {/* Next Reporting Period Focus */}
          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="xb-head text-xs uppercase tracking-wide text-gray-700">Next Reporting Period Focus</span>
              <span className="text-[0.6875rem] text-gray-400">Auto-pulled from open Actions · one bullet per line</span>
            </div>
            <textarea
              rows={5}
              value={arrayToLines(report.nextPeriodFocus)}
              onChange={(e) => patchReport({ nextPeriodFocus: linesToArray(e.target.value) })}
              placeholder="Key focus items for next month…"
              className="w-full rounded border border-gray-200 p-2 text-xs leading-relaxed outline-none focus:border-gray-400"
            />
          </div>
        </div>
      )}

      {/* TAB 3: LIVE DOCUMENT PREVIEW */}
      {tab === "preview" && (
        <ReportPreview projectName={project.name} report={report} />
      )}
    </div>
  );
}

function ReportPreview({ projectName, report }) {
  let figNum = 1;
  const highlights = nonEmpty(report.highlights);
  const photos = (report.siteImages ?? []).filter((p) => p?.dataUrl);
  const designBullets = report.includeDetailedDesign ? nonEmpty(report.progressDesign) : [];
  const constructionBullets = nonEmpty(report.progressConstruction);
  const stakeholderBullets = nonEmpty(report.progressStakeholder);
  const achieved = (report.achievedMilestones ?? []).filter((m) => (m.milestone || "").trim());
  const forecast = (report.forecastMilestones ?? []).filter((m) => (m.milestone || "").trim());
  const risks = (report.topRisks ?? []).filter((r) => (r.description || "").trim());
  const appDone = nonEmpty(report.approvalsCompleted);
  const appUnderway = nonEmpty(report.approvalsUnderway);
  const focus = nonEmpty(report.nextPeriodFocus);

  const SectionHead = ({ children }) => (
    <h3 className="xb-head mt-6 mb-2 border-b-2 pb-1 text-base text-black" style={{ borderColor: ACCENT }}>
      {children}
    </h3>
  );

  const ratingBadge = (val) => {
    const v = String(val || "").toLowerCase();
    if (v.includes("high")) return { background: "#FEE2E2", color: "#B91C1C" };
    if (v.includes("med")) return { background: "#FEF3C7", color: "#92400E" };
    return { background: "#EAF6DA", color: "#3F6B16" };
  };

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-8 shadow-xs text-sm leading-relaxed text-gray-800">
      <h1 className="xb-head text-xl text-black mb-4">
        Monthly Project Status Report - {projectName} {report.reportMonth}
      </h1>

      {report.heroImage?.dataUrl && (
        <img src={report.heroImage.dataUrl} alt="" className="mb-6 max-h-80 w-full rounded object-cover" />
      )}

      {highlights.length > 0 && (
        <>
          <SectionHead>Project Snapshot &amp; Key Highlights</SectionHead>
          <ul className="list-disc pl-5 space-y-1">
            {highlights.map((h, i) => <li key={i}>{h}</li>)}
          </ul>
        </>
      )}

      {photos.length > 0 && (
        <>
          <SectionHead>Site Images</SectionHead>
          {report.siteImagesIntro?.trim() && <p className="mb-3">{report.siteImagesIntro}</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {photos.map((p) => {
              const n = figNum++;
              return (
                <figure key={p.id} className="space-y-1">
                  <img src={p.dataUrl} alt="" className="w-full rounded border border-gray-200 object-cover max-h-64" />
                  <figcaption className="text-xs italic text-gray-500 text-center">
                    Figure {n}: {p.caption || "Site progress photo."}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </>
      )}

      {report.includeSiteMap && report.siteMapImage?.dataUrl && (() => {
        const n = figNum++;
        const zones = nonEmpty((report.siteMapZones || "").split("\n"));
        return (
          <>
            <SectionHead>Site Map</SectionHead>
            {report.siteMapIntro?.trim() && <p className="mb-2">{report.siteMapIntro}</p>}
            {zones.length > 0 && (
              <ul className="list-disc pl-5 mb-3 space-y-0.5 text-xs">
                {zones.map((z, i) => <li key={i}>{z}</li>)}
              </ul>
            )}
            <figure className="space-y-1">
              <img src={report.siteMapImage.dataUrl} alt="" className="w-full max-h-96 rounded border border-gray-200 object-contain" />
              <figcaption className="text-xs italic text-gray-500 text-center">
                Figure {n}: {report.siteMapCaption || `${projectName} project site plan.`}
              </figcaption>
            </figure>
          </>
        );
      })()}

      {(designBullets.length > 0 || constructionBullets.length > 0 || stakeholderBullets.length > 0) && (
        <>
          <SectionHead>Project Progress</SectionHead>
          {designBullets.length > 0 && (
            <div className="mb-3">
              <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1">Detailed Design</h4>
              <ul className="list-disc pl-5 space-y-1">{designBullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
            </div>
          )}
          {constructionBullets.length > 0 && (
            <div className="mb-3">
              <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1">Construction &amp; Delivery</h4>
              <ul className="list-disc pl-5 space-y-1">{constructionBullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
            </div>
          )}
          {stakeholderBullets.length > 0 && (
            <div className="mb-3">
              <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1">Stakeholder Engagement</h4>
              <ul className="list-disc pl-5 space-y-1">{stakeholderBullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
            </div>
          )}
        </>
      )}

      {achieved.length > 0 && (
        <div className="mt-4">
          <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1.5">Milestones/Activities achieved this period</h4>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-gray-900 text-white text-left">
                <th className="border border-gray-300 px-2.5 py-1.5">Milestone</th>
                <th className="border border-gray-300 px-2.5 py-1.5 w-32">Start Date</th>
                <th className="border border-gray-300 px-2.5 py-1.5">Completion Date/Status</th>
              </tr>
            </thead>
            <tbody>
              {achieved.map((m) => (
                <tr key={m.id} className="even:bg-gray-50">
                  <td className="border border-gray-200 px-2.5 py-1.5">{m.milestone}</td>
                  <td className="border border-gray-200 px-2.5 py-1.5">{m.startDate}</td>
                  <td className="border border-gray-200 px-2.5 py-1.5">{m.completionStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {forecast.length > 0 && (
        <div className="mt-4">
          <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1.5">Forecast Milestones/Activities for the upcoming reporting period</h4>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-gray-900 text-white text-left">
                <th className="border border-gray-300 px-2.5 py-1.5">Milestone</th>
                <th className="border border-gray-300 px-2.5 py-1.5 w-40">Forecast Date</th>
              </tr>
            </thead>
            <tbody>
              {forecast.map((m) => (
                <tr key={m.id} className="even:bg-gray-50">
                  <td className="border border-gray-200 px-2.5 py-1.5">{m.milestone}</td>
                  <td className="border border-gray-200 px-2.5 py-1.5">{m.forecastDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.includeFinancial && report.financialStatus?.trim() && (
        <>
          <SectionHead>Financial Status</SectionHead>
          <p>{report.financialStatus}</p>
        </>
      )}

      {risks.length > 0 && (
        <>
          <SectionHead>Key Risk &amp; Focus Areas</SectionHead>
          {report.riskIntro?.trim() && <p className="mb-1.5">{report.riskIntro}</p>}
          <p className="mb-2">The top {risks.length} risk{risks.length === 1 ? "" : "s"} from the risk workshop are as follows:</p>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-gray-900 text-white text-left">
                <th className="border border-gray-300 px-2 py-1.5 w-8 text-center">No</th>
                <th className="border border-gray-300 px-2 py-1.5">Risk Description</th>
                <th className="border border-gray-300 px-2 py-1.5 w-20 text-center">Rating</th>
                <th className="border border-gray-300 px-2 py-1.5">Control Measures</th>
                <th className="border border-gray-300 px-2 py-1.5 w-24 text-center">Residual Risk</th>
                <th className="border border-gray-300 px-2 py-1.5 w-20 text-center">Acceptable?</th>
              </tr>
            </thead>
            <tbody>
              {risks.map((r, i) => (
                <tr key={r.id}>
                  <td className="border border-gray-200 px-2 py-1.5 text-center">{i + 1}</td>
                  <td className="border border-gray-200 px-2 py-1.5">{r.description}</td>
                  <td className="border border-gray-200 px-2 py-1.5 text-center xb-head" style={ratingBadge(r.rating)}>
                    {r.rating || "High"}
                  </td>
                  <td className="border border-gray-200 px-2 py-1.5">{r.controls}</td>
                  <td className="border border-gray-200 px-2 py-1.5 text-center xb-head" style={ratingBadge(r.residualRisk)}>
                    {r.residualRisk || "Medium"}
                  </td>
                  <td className="border border-gray-200 px-2 py-1.5 text-center">{r.acceptable || "Yes"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.riskNote?.trim() && <p className="mt-2 text-xs text-gray-600">{report.riskNote}</p>}
        </>
      )}

      {(appDone.length > 0 || appUnderway.length > 0) && (
        <>
          <SectionHead>Approvals/Certification</SectionHead>
          {appDone.length > 0 && (
            <div className="mb-2">
              <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1">Completed</h4>
              <ul className="list-disc pl-5 space-y-0.5">{appDone.map((a, i) => <li key={i}>{a}</li>)}</ul>
            </div>
          )}
          {appUnderway.length > 0 && (
            <div>
              <h4 className="xb-head text-xs uppercase tracking-wide text-gray-600 mb-1">Underway</h4>
              <ul className="list-disc pl-5 space-y-0.5">{appUnderway.map((a, i) => <li key={i}>{a}</li>)}</ul>
            </div>
          )}
        </>
      )}

      {focus.length > 0 && (
        <>
          <SectionHead>Next Reporting Period Focus</SectionHead>
          <ul className="list-disc pl-5 space-y-1">
            {focus.map((f, i) => <li key={i}>{f}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}
