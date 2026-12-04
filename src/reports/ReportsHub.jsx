import { useEffect, useState, useCallback, useRef } from "react";
import { ChevronRight, Trash2, Loader2, FileUp, Settings2, LayoutTemplate, CalendarDays, Upload, ListChecks, PenLine } from "lucide-react";
import * as db from "../db.js";
import { PSR_TYPE, periodFromDate, periodLabel, shiftPeriod, createInitialPsr, rollPsr, activityPeriod } from "./psrModel.js";
import { templateReportType, startTemplateReport } from "./templateModel.js";
import PsrEditor, { TestModeNotice } from "./PsrEditor.jsx";
import TemplateReportEditor from "./TemplateReportEditor.jsx";
import TemplateBuilder from "./TemplateBuilder.jsx";
import { AI_TEMPLATE_PROVIDERS, reportTemplateAiSections, applyTemplateSuggestions } from "./aiTemplateImport.js";
import { inputCls, PrimaryBtn, SmallBtn, LinkBtn, BackLink, StatusPill, MonthStrip } from "./editorParts.jsx";

const TPL_EDIT_RE = /^t-(.+)-edit$/;
const TPL_RE = /^t-(.+?)(?:-(\d{4}-\d{2}))?$/;

function useReports(projectId, reportType) {
  const [reports, setReports] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!reportType) return;
    try {
      setReports(await db.listProjectReports(projectId, reportType));
      setError("");
    } catch (e) {
      setError(e.message);
      setReports([]);
    }
  }, [projectId, reportType]);
  useEffect(() => { setReports(null); load(); }, [load]);
  const replace = useCallback((r) => setReports((list) => (list ?? []).map((x) => (x.id === r.id ? { ...x, ...r } : x))), []);
  return { reports, error, load, replace };
}

/** Reports for every template, for the landing page's month strips. */
function useTemplateReports(projectId, templates) {
  const [byTemplate, setByTemplate] = useState({});
  useEffect(() => {
    if (!templates?.length) return undefined;
    let cancelled = false;
    Promise.all(templates.map((t) => db.listProjectReports(projectId, templateReportType(t.id)).then((r) => [t.id, r]).catch(() => [t.id, []])))
      .then((pairs) => { if (!cancelled) setByTemplate(Object.fromEntries(pairs)); });
    return () => { cancelled = true; };
  }, [projectId, templates]);
  return byTemplate;
}

/** The month a new report would be for: the one after the latest, else this month. */
const nextPeriod = (reports) => (reports?.[0] ? shiftPeriod(reports[0].period, 1) : periodFromDate(new Date()));

/**
 * Reports tab. `subPage` comes from the URL (…/reports/<subPage>):
 *   null → landing · "psr" → PSR list · "psr-YYYY-MM" → that month's PSR · "custom" → template studio
 *   "import" → import a client .docx · "t-<templateId>" → that template's reports
 *   "t-<templateId>-YYYY-MM" → that month's report · "t-<templateId>-edit" → edit the template
 */
export default function ReportsHub({ project, programId, subPage, onNavigate, notify, renderCustom }) {
  const psr = useReports(project.id, PSR_TYPE);
  const [templates, setTemplates] = useState(null);
  const [tplError, setTplError] = useState("");

  const loadTemplates = useCallback(async () => {
    if (!programId) { setTemplates([]); return; }
    try {
      setTemplates(await db.listReportTemplates(programId));
      setTplError("");
    } catch (e) {
      setTplError(e.message);
      setTemplates([]);
    }
  }, [programId]);
  useEffect(() => { loadTemplates(); }, [loadTemplates]);

  const editMatch = TPL_EDIT_RE.exec(subPage ?? "");
  const tplMatch = !editMatch && TPL_RE.exec(subPage ?? "");
  const activeTemplate = templates?.find((t) => t.id === (editMatch?.[1] ?? tplMatch?.[1]));
  const tplReports = useReports(project.id, tplMatch && activeTemplate ? templateReportType(activeTemplate.id) : null);
  const landingTemplateReports = useTemplateReports(project.id, subPage ? null : templates);

  if (subPage === "custom") {
    return (
      <div>
        <BackLink onClick={() => onNavigate(null)} />
        {renderCustom()}
      </div>
    );
  }

  if (subPage === "import") {
    return (
      <TemplateImport key={project.id} project={project} notify={notify} onCancel={() => onNavigate(null)}
        onSaved={async (t) => { await loadTemplates(); onNavigate(`t-${t.id}`); }} />
    );
  }

  if (editMatch || tplMatch) {
    if (templates == null) return <Loading />;
    if (!activeTemplate) return <Missing what="template" onBack={() => onNavigate(null)} />;

    if (editMatch) {
      return (
        <TemplateBuilder key={activeTemplate.id} template={activeTemplate} project={project} notify={notify}
          onCancel={() => onNavigate(`t-${activeTemplate.id}`)}
          onSaved={async () => { await loadTemplates(); onNavigate(`t-${activeTemplate.id}`); }}
          onDelete={async () => {
            if (!window.confirm(`Delete the “${activeTemplate.name}” template? Reports already made from it stay in each project but can no longer be opened or exported.`)) return;
            try {
              await db.deleteReportTemplate(activeTemplate.ownerProjectId, activeTemplate.id);
              await loadTemplates();
              onNavigate(null);
            } catch (e) { notify?.(e.message); }
          }} />
      );
    }

    const month = tplMatch[2];
    if (month) {
      if (tplReports.reports == null) return <Loading />;
      const report = tplReports.reports.find((r) => r.period.slice(0, 7) === month);
      if (!report) return <Missing what="report" onBack={() => onNavigate(`t-${activeTemplate.id}`)} />;
      return (
        <TemplateReportEditor key={report.id} project={project} template={activeTemplate} report={report} notify={notify}
          onBack={() => onNavigate(`t-${activeTemplate.id}`)} onSaved={tplReports.replace}
          onEditTemplate={() => onNavigate(`t-${activeTemplate.id}-edit`)} />
      );
    }

    const fromDocument = activeTemplate.seed && activeTemplate.sourceProjectId === project.id;
    return (
      <ReportList
        title={activeTemplate.name}
        subtitle={`Monthly, in the client's Word format${activeTemplate.ownerProjectName ? ` (imported on ${activeTemplate.ownerProjectName})` : ""}.`}
        reports={tplReports.reports} loadError={tplReports.error} notify={notify} reload={tplReports.load}
        onBack={() => onNavigate(null)}
        onOpen={(r) => onNavigate(`t-${activeTemplate.id}-${r.period.slice(0, 7)}`)}
        extra={<SmallBtn onClick={() => onNavigate(`t-${activeTemplate.id}-edit`)}><Settings2 size="0.8125rem" /> Edit template</SmallBtn>}
        create={async (chosen, prev) => {
          const content = startTemplateReport(activeTemplate, project, chosen, prev);
          await db.insertProjectReport(project.id, templateReportType(activeTemplate.id), chosen, content);
        }}
        describe={(chosen, prev) => prev
          ? `Starts from your ${periodLabel(prev.period)} report. Sections marked “copy last month” carry over; milestones, risks, approvals and actions refresh from the dashboard.`
          : fromDocument
            ? "Starts from the Word document you imported, moved on a month, with milestones, risks, approvals and actions refreshed from the dashboard."
            : "Starts with this project's milestones, risks, approvals and open actions already filled in."}
      />
    );
  }

  const openMatch = /^psr-(\d{4}-\d{2})$/.exec(subPage ?? "");
  if (openMatch) {
    if (psr.reports == null) return <Loading />;
    const report = psr.reports.find((r) => r.period.slice(0, 7) === openMatch[1]);
    if (!report) return <Missing what="report" onBack={() => onNavigate("psr")} />;
    return <PsrEditor key={report.id} project={project} report={report} notify={notify} onBack={() => onNavigate("psr")} onSaved={psr.replace} />;
  }

  if (subPage === "psr") {
    return (
      <ReportList
        title="Project Status Report"
        subtitle="Monthly, in the Western Downs Regional Council format."
        reports={psr.reports} loadError={psr.error} notify={notify} reload={psr.load}
        onBack={() => onNavigate(null)}
        onOpen={(r) => onNavigate(`psr-${r.period.slice(0, 7)}`)}
        create={async (chosen, prev) => {
          const content = prev ? rollPsr(prev.content, project, chosen, prev.period) : createInitialPsr(project, chosen);
          await db.insertProjectReport(project.id, PSR_TYPE, chosen, content);
        }}
        describe={(chosen, prev) => prev
          ? `Starts from your ${periodLabel(prev.period)} report. The cover, site map, financial wording and risks carry over; last month's forecast becomes this month's list to confirm.`
          : "Starts with this project's milestones, risks, approvals and open actions already filled in."}
      />
    );
  }

  // Landing
  const types = [
    { key: "psr", title: "Project Status Report", detail: "Western Downs Regional Council format", reports: psr.reports, open: (r) => onNavigate(`psr-${r.period.slice(0, 7)}`), go: () => onNavigate("psr") },
    ...(templates ?? []).map((t) => ({
      key: t.id, title: t.name, detail: "Client Word template",
      reports: landingTemplateReports[t.id] ?? null,
      open: (r) => onNavigate(`t-${t.id}-${r.period.slice(0, 7)}`), go: () => onNavigate(`t-${t.id}`),
    })),
  ];
  const thisMonth = periodFromDate(new Date());

  return (
    <div className="max-w-4xl">
      <h1 className="xb-head text-lg text-gray-900">Reports</h1>
      <p className="mt-0.5 mb-5 text-sm text-gray-500">Monthly reports for {project.name || "this project"}. Pick one to see past months or start the next.</p>

      <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
        {types.map((t) => {
          const latest = t.reports?.[0];
          const next = nextPeriod(t.reports);
          return (
            <div key={t.key} role="button" tabIndex={0} onClick={t.go} onKeyDown={(e) => { if (e.key === "Enter") t.go(); }}
              className="group flex cursor-pointer flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 hover:bg-gray-50/70 focus-visible:outline-2 focus-visible:outline-gray-400">
              <div className="min-w-[13.75rem] flex-1">
                <div className="xb-head text-sm text-gray-900">{t.title}</div>
                <div className="mt-0.5 text-xs text-gray-500">
                  {t.detail}
                  {t.reports == null ? "" : latest ? <> — latest {periodLabel(latest.period)} <StatusPill issued={latest.status === "issued"} /></> : " — no reports yet"}
                </div>
              </div>
              {t.reports == null ? <Loader2 size="0.875rem" className="animate-spin text-gray-300" />
                : <MonthStrip reports={t.reports} through={next > thisMonth ? next : thisMonth} onOpen={t.open} />}
              <ChevronRight size="1rem" className="text-gray-300 group-hover:text-gray-600" />
            </div>
          );
        })}
      </div>
      {psr.error && <p className="mt-2 text-xs text-red-600">{psr.error}</p>}
      {tplError && <p className="mt-2 text-xs text-red-600">{tplError}</p>}
      <p className="mt-2 flex items-center gap-3 text-[0.6875rem] text-gray-400">
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: "#92D050" }} /> Issued</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm border border-gray-400 bg-white" /> Draft</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm border border-gray-200 bg-gray-50" /> Not started</span>
      </p>

      <h2 className="xb-head mt-8 mb-2 text-sm text-gray-700">Add a report type</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <AddOption icon={FileUp} title="Use a client's Word template" onClick={() => onNavigate("import")}
          desc="Upload a report the client already uses. Its layout, letterhead and sections become a monthly report any project in this program can fill in." />
        <AddOption icon={LayoutTemplate} title="Design a custom template" onClick={() => onNavigate("custom")}
          desc="Lay out your own report from scratch, or start from a client's PDF letterhead." />
      </div>
    </div>
  );
}

function AddOption({ icon: Icon, title, desc, onClick }) {
  return (
    <button type="button" onClick={onClick}
      className="flex items-start gap-3 rounded-lg border border-dashed border-gray-300 px-4 py-3.5 text-left hover:border-gray-400 hover:bg-white focus-visible:outline-2 focus-visible:outline-gray-400">
      <Icon size="1.125rem" className="mt-0.5 shrink-0 text-gray-400" />
      <span>
        <span className="xb-head block text-sm text-gray-800">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-gray-500">{desc}</span>
      </span>
    </button>
  );
}

function Loading() {
  return <div className="flex items-center gap-2 py-6 text-sm text-gray-400"><Loader2 size="0.9375rem" className="animate-spin" /> Loading reports…</div>;
}

function Missing({ what, onBack }) {
  return (
    <div className="py-6 text-sm text-gray-600">
      <p>This {what} doesn't exist any more — it may have been deleted.</p>
      <div className="mt-2"><SmallBtn onClick={onBack}>Back to reports</SmallBtn></div>
    </div>
  );
}

/** Month-by-month list of one report type, with "start next month". */
function ReportList({ title, subtitle, reports, loadError, notify, reload, onBack, onOpen, create, describe, extra }) {
  const [creating, setCreating] = useState(false);
  const [period, setPeriod] = useState(null);
  const [picking, setPicking] = useState(false);
  if (reports == null) return <Loading />;

  const existing = new Set(reports.map((r) => r.period.slice(0, 7)));
  const chosen = period ?? nextPeriod(reports);
  const taken = existing.has(chosen.slice(0, 7));
  const prevForChosen = reports.find((r) => r.period < chosen) ?? null;
  const draft = reports.find((r) => r.status !== "issued");
  const thisMonth = periodFromDate(new Date());

  const start = async () => {
    setCreating(true);
    try {
      await create(chosen, prevForChosen);
      await reload();
      onOpen({ period: chosen });
    } catch (e) {
      notify?.(e.message);
    } finally {
      setCreating(false);
    }
  };

  const remove = async (r) => {
    if (!window.confirm(`Delete the ${periodLabel(r.period)} draft? Its text and photos can't be recovered.`)) return;
    try { await db.deleteProjectReport(r.id); await reload(); } catch (e) { notify?.(e.message); }
  };

  return (
    <div className="max-w-3xl">
      <BackLink onClick={onBack} />
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="xb-head text-lg text-gray-900">{title}</h1>
          <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>
        </div>
        {extra}
      </div>

      {db.reportStorageMode() === "extra" && <div className="mb-4"><TestModeNotice /></div>}

      {loadError ? (
        <p className="rounded-md border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{loadError}</p>
      ) : (
        <section className="mb-6 rounded-lg border border-gray-200 bg-white p-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <MonthStrip reports={reports} through={chosen > thisMonth ? chosen : thisMonth} onOpen={onOpen} />
            <div className="flex flex-col items-end gap-1.5">
              {taken ? (
                <PrimaryBtn onClick={() => onOpen(reports.find((r) => r.period.slice(0, 7) === chosen.slice(0, 7)))}>
                  <PenLine size="0.8125rem" /> Open {periodLabel(chosen)}
                </PrimaryBtn>
              ) : (
                <PrimaryBtn onClick={start} busy={creating}>
                  {!creating && <CalendarDays size="0.8125rem" />} Start {periodLabel(chosen)} report
                </PrimaryBtn>
              )}
              {picking ? (
                <input type="month" value={chosen.slice(0, 7)} autoFocus aria-label="Reporting month"
                  onChange={(e) => e.target.value && setPeriod(`${e.target.value}-01`)}
                  className="rounded-md border border-gray-200 px-2 py-1 text-xs outline-none focus:border-gray-400" />
              ) : (
                <LinkBtn onClick={() => setPicking(true)}>Choose a different month</LinkBtn>
              )}
            </div>
          </div>
          {!taken && (
            <p className="mt-4 border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-500">
              {describe(chosen, prevForChosen)} It covers work done in {periodLabel(activityPeriod(chosen))}.
            </p>
          )}
          {draft && draft.period.slice(0, 7) !== chosen.slice(0, 7) && (
            <p className="mt-2 text-xs text-gray-500">
              {periodLabel(draft.period)} is still a draft. <LinkBtn onClick={() => onOpen(draft)}>Finish it</LinkBtn>
            </p>
          )}
        </section>
      )}

      <h2 className="xb-head mb-2 text-sm text-gray-700">All months</h2>
      <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
        {reports.length === 0 && <p className="px-5 py-8 text-center text-sm text-gray-400">No reports yet — start the first one above.</p>}
        {reports.map((r) => (
          <div key={r.id} className="group flex items-center gap-3 px-5 py-3 hover:bg-gray-50/70">
            <button type="button" onClick={() => onOpen(r)} className="flex flex-1 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-gray-400">
              <span className="min-w-[8.75rem] text-sm text-gray-900">{periodLabel(r.period)}</span>
              <StatusPill issued={r.status === "issued"} />
              <span className="text-xs text-gray-400">Edited {new Date(r.updatedAt).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}</span>
            </button>
            {r.status !== "issued" && (
              <button type="button" onClick={() => remove(r)} title="Delete this draft" aria-label={`Delete the ${periodLabel(r.period)} draft`}
                className="rounded p-1 text-gray-300! opacity-0 hover:text-red-600! focus-visible:opacity-100 group-hover:opacity-100"><Trash2 size="0.875rem" /></button>
            )}
            <ChevronRight size="0.9375rem" className="text-gray-300" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Pick a .docx, run the importer, then hand over to the builder to review and save. */
function TemplateImport({ project, notify, onCancel, onSaved }) {
  const [draft, setDraft] = useState(null);
  const [file, setFile] = useState(null);
  const [provider, setProvider] = useState("openai");
  const [apiKey, setApiKey] = useState("");
  const [progress, setProgress] = useState("");
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const input = useRef(null);
  const busy = Boolean(progress);
  const selectedProvider = AI_TEMPLATE_PROVIDERS[provider];

  const pick = (selected) => {
    if (!selected || busy) return;
    setFile(null);
    if (!/\.docx$/i.test(selected.name)) { setError("Choose a .docx file. Older .doc files can be saved as .docx in Word."); return; }
    setFile(selected);
    setError("");
  };

  const importDocument = async (useAi) => {
    if (!file || busy || (useAi && !apiKey.trim())) return;
    setProgress("Reading the Word document…");
    setError("");
    let imported;
    try {
      const { importDocxTemplate } = await import("./docxTemplateImport.js");
      imported = await importDocxTemplate(await file.arrayBuffer(), { projectId: project.id });
      if (useAi) {
        const sections = reportTemplateAiSections(imported.template);
        if (!sections.length) {
          imported.importNote = "There were no sections with monthly settings to analyse. Review the imported template below.";
        } else {
          if (sections.length > 60) throw new Error("AI import supports up to 60 editable sections per document. You can import this document without AI.");
          setProgress(`Getting suggestions from ${selectedProvider.label}…`);
          const suggestions = await db.suggestReportTemplate({ projectId: project.id, provider, apiKey: apiKey.trim(), sections });
          const { template, suggestedSettings } = applyTemplateSuggestions(imported.template, sections, suggestions);
          const changed = Object.keys(suggestedSettings).length;
          imported = {
            ...imported, template, suggestedSettings,
            importNote: changed
              ? `${selectedProvider.label} suggested monthly settings for ${changed} ${changed === 1 ? "section" : "sections"}. Review them before saving.`
              : `${selectedProvider.label} reviewed the monthly settings. Check them before saving.`,
          };
        }
      }
      setApiKey("");
      setDraft(imported);
    } catch (e) {
      setError(imported ? e.message : `Couldn't read ${file.name}: ${e.message}`);
    } finally {
      setProgress("");
    }
  };

  if (draft) {
    return <TemplateBuilder template={draft.template} base={draft.base} seedImages={draft.seedImages} warnings={draft.warnings}
      importNote={draft.importNote} suggestedSettings={draft.suggestedSettings}
      project={project} notify={notify} onCancel={() => setDraft(null)} onSaved={onSaved} />;
  }

  const steps = [
    [Upload, "Upload a recent report", "A finished one in the client's format works best — its text and photos become the starting point."],
    [ListChecks, "Check the sections", "Rename, reorder or remove sections, and choose what each one starts with each month."],
    [PenLine, "Write reports from it", "Every project in the program can use it. Export to Word or PDF."],
  ];

  return (
    <div className="max-w-2xl">
      <BackLink onClick={onCancel} />
      <h1 className="xb-head text-lg text-gray-900">Use a client's Word template</h1>
      <p className="mt-0.5 mb-5 text-sm text-gray-500">Turn a report the client already uses into a monthly report you can fill in from the dashboard.</p>

      <button type="button" disabled={busy}
        onDragOver={(e) => { e.preventDefault(); if (!busy) setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}
        onClick={() => input.current?.click()}
        className={`flex w-full min-w-0 cursor-pointer flex-col items-center rounded-lg border-2 border-dashed px-6 py-8 text-center focus-visible:outline-2 focus-visible:outline-gray-400 disabled:cursor-default ${over ? "border-gray-500 bg-gray-50" : "border-gray-300 bg-white hover:border-gray-400"}`}>
        <FileUp size="1.375rem" className="mb-2 text-gray-400" />
        <span className="xb-head max-w-full break-all text-sm text-gray-800">{file?.name || "Drop a Word document here"}</span>
        <span className="mt-1 text-xs text-gray-500">{file ? "Click to choose a different file" : "or click to choose a .docx file"}</span>
      </button>
      <input ref={input} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden"
        onChange={(e) => { const selected = e.target.files?.[0]; e.target.value = ""; pick(selected); }} />

      <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-gray-700">
            AI provider
            <select className={`${inputCls} mt-1`} value={provider} disabled={busy}
              onChange={(e) => { setProvider(e.target.value); setApiKey(""); setError(""); }}>
              {Object.entries(AI_TEMPLATE_PROVIDERS).map(([id, option]) => <option key={id} value={id}>{option.label}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-gray-700">
            API key
            <input type="password" className={`${inputCls} mt-1`} value={apiKey}
              onChange={(e) => { setApiKey(e.target.value); setError(""); }} aria-describedby="report-ai-details"
              autoComplete="off" spellCheck={false} maxLength={1024} disabled={busy} />
          </label>
        </div>
        <p id="report-ai-details" className="mt-2 text-xs text-gray-500">
          AI import sends section headings and table column names to your selected provider. The dashboard does not save the key. {" "}
          <a className="underline" href={selectedProvider.keyUrl} target="_blank" rel="noreferrer">Get an API key</a>
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <PrimaryBtn onClick={() => importDocument(true)} busy={busy} disabled={!file || !apiKey.trim()}>Import with AI</PrimaryBtn>
          <SmallBtn onClick={() => importDocument(false)} disabled={!file || busy}>Import without AI</SmallBtn>
          {progress && <span role="status" className="text-xs text-gray-600">{progress}</span>}
        </div>
      </div>
      {error && <p role="alert" className="mt-3 rounded-md border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

      <ol className="mt-6 grid gap-4 sm:grid-cols-3">
        {steps.map(([, title, desc], i) => (
          <li key={title} className="text-xs leading-relaxed text-gray-500">
            <span className="mb-1.5 flex items-center gap-1.5 text-gray-800">
              <span className="xb-head flex h-5 w-5 items-center justify-center rounded-full bg-gray-100 text-[0.6875rem] text-gray-600">{i + 1}</span>
              <span className="xb-head">{title}</span>
            </span>
            {desc}
          </li>
        ))}
      </ol>
    </div>
  );
}
