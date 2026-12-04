import { useState } from "react";
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, ClipboardList, FileQuestion,
  GitBranch, LayoutTemplate, Ruler, Trash2,
} from "lucide-react";
import { formatMoney } from "../format.js";
import RiskRegisterSheet from "../RiskRegisterSheet.jsx";
import {
  REGISTER_CATEGORIES,
  createStarterWorkbook,
  getStatusPillStyle,
  isValidRegisterCategory,
  summarizeAllRegisters,
} from "./registerModel.js";

const CATEGORY_ICONS = {
  rfi: FileQuestion,
  variations: GitBranch,
  decisions: Check,
  "shop-drawings": Ruler,
};

function BackToOverview({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 text-xs text-gray-500! hover:text-gray-900!"
    >
      <ArrowLeft size="0.8125rem" /> Registers
    </button>
  );
}

/* ---------------- Overview ---------------- */

function RegistersOverview({ project, templates = [], onNavigate, onDeleteTemplate }) {
  const summary = summarizeAllRegisters(project);

  return (
    <div className="w-full space-y-6">
      <div className="flex items-center gap-2">
        <ClipboardList size="1.125rem" className="text-gray-400" />
        <h2 className="xb-head text-lg text-black">Registers</h2>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-4">
        {REGISTER_CATEGORIES.map((cat) => {
          const Icon = CATEGORY_ICONS[cat.key] ?? ClipboardList;
          const catSummary = summary.byCategory[cat.key];
          const sheetSummary = catSummary?.sheet;
          const configured = Boolean(sheetSummary?.hasSheet);

          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => onNavigate(cat.key)}
              className="group flex flex-col rounded-lg border border-gray-200 bg-white p-4 text-left transition-colors hover:border-[#92D050] focus-visible:border-[#92D050] focus-visible:outline-none"
            >
              <div className="flex items-center gap-2.5 w-full">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-gray-100 text-gray-600 group-hover:bg-[#EAF6DA] group-hover:text-[#4F7A1F] transition-colors">
                  <Icon size="0.9375rem" />
                </span>
                <span className="xb-head text-sm text-black truncate">{cat.label}</span>
                {configured && (
                  <span className="ml-auto rounded-full bg-gray-100 px-2 py-0.5 text-[0.6875rem] text-gray-600 xb-head">
                    {sheetSummary.dataRowCount}
                  </span>
                )}
                <span className={`${configured ? "" : "ml-auto "}text-xs text-gray-300 group-hover:text-black transition-colors`}>
                  â†’
                </span>
              </div>

              <div className="mt-3 text-xs">
                {configured ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sheetSummary.statusCounts.slice(0, 3).map((sc) => (
                      <span
                        key={sc.label}
                        className="rounded-full px-2 py-0.5 text-[0.625rem] xb-head"
                        style={{ background: sc.bg, color: sc.fg }}
                      >
                        {sc.count} {sc.label}
                      </span>
                    ))}
                    {sheetSummary.overdueCount > 0 && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.625rem] xb-head"
                        style={{ background: "#FDECEC", color: "#C81E1E" }}
                      >
                        {sheetSummary.overdueCount} overdue
                      </span>
                    )}
                    {sheetSummary.statusCounts.length === 0 && sheetSummary.overdueCount === 0 && (
                      <span className="text-[#4F7A1F] xb-head">
                        {sheetSummary.dataRowCount} row{sheetSummary.dataRowCount === 1 ? "" : "s"} Â· {sheetSummary.columnCount} cols
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-gray-400">Not set up</span>
                )}
                {configured && cat.key === "variations" && (sheetSummary.approvedValue !== 0 || sheetSummary.pendingValue !== 0) && (
                  <div className="mt-1.5 flex items-center gap-2 text-[0.6875rem] text-gray-500">
                    {sheetSummary.approvedValue !== 0 && (
                      <span className="text-[#4F7A1F] xb-head">{formatMoney(sheetSummary.approvedValue)} approved</span>
                    )}
                    {sheetSummary.pendingValue !== 0 && (
                      <span className="text-[#B45309]">{formatMoney(sheetSummary.pendingValue)} pending</span>
                    )}
                  </div>
                )}
              </div>

              {configured && (
                <div className="mt-3 flex-1 border-t border-gray-100 pt-2.5 space-y-1.5 w-full">
                  {sheetSummary.previewRows.length === 0 ? (
                    <p className="text-xs text-gray-300">Empty table</p>
                  ) : (
                    sheetSummary.previewRows.map((row, idx) => {
                      const statusCol = sheetSummary.statusCol;
                      const rawStatus = statusCol >= 0 ? String(row[statusCol] ?? "").trim() : "";
                      const pill = rawStatus ? getStatusPillStyle(rawStatus) : null;
                      const cells = row
                        .map((v, colIdx) => (colIdx === statusCol ? "" : String(v ?? "").trim()))
                        .filter(Boolean);
                      return (
                        <div key={idx} className="flex items-center gap-2 text-xs">
                          <span className="shrink-0 font-mono text-[0.6875rem] text-gray-400">{cells[0] ?? `Row ${idx + 2}`}</span>
                          <span className="flex-1 min-w-0 truncate text-gray-700">{cells.slice(1).join(" Â· ") || cells[0] || "â€”"}</span>
                          {pill && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] xb-head"
                              style={{ background: pill.bg, color: pill.fg }}
                            >
                              {rawStatus}
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {templates.length > 0 && (
        <div className="rounded-lg border border-gray-200 bg-white">
          <div className="flex items-center gap-2 px-4 py-2.5 border-b border-gray-100">
            <LayoutTemplate size="0.875rem" className="text-gray-400" />
            <span className="xb-head text-xs text-gray-700">Templates</span>
            <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[0.625rem] text-gray-500">
              {templates.length}
            </span>
          </div>
          <div className="divide-y divide-gray-100">
            {templates.map((t) => {
              const headerRow = t.workbook?.sheets?.[0]?.rows?.[0] ?? [];
              const colCount = headerRow.filter((h) => String(h ?? "").trim() !== "").length;
              const targetCat = isValidRegisterCategory(t.category) ? t.category : null;
              return (
                <div key={t.id} className="group flex items-center justify-between gap-3 px-4 py-2 text-xs hover:bg-gray-50/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="xb-head text-gray-900 truncate">{t.name}</span>
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[0.625rem] text-gray-500 shrink-0">
                      {t.category === "any" ? "All" : REGISTER_CATEGORIES.find((cat) => cat.key === t.category)?.shortLabel ?? t.category}
                    </span>
                    <span className="text-[0.6875rem] text-gray-400 shrink-0">{colCount} cols</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {targetCat && (
                      <button
                        type="button"
                        onClick={() => onNavigate(targetCat)}
                        className="text-xs text-gray-400! hover:text-black!"
                      >
                        Open â†’
                      </button>
                    )}
                    {onDeleteTemplate && (
                      <button
                        type="button"
                        onClick={() => onDeleteTemplate(t)}
                        title="Delete template"
                        className="rounded p-1 text-gray-300! hover:text-red-500! hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Trash2 size="0.8125rem" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Category Spreadsheet View ---------------- */

function RegisterCategorySheetView({
  project,
  category,
  setProject,
  onBack,
  contacts = [],
  templates = [],
  onSaveTemplate,
  onDeleteTemplate,
  renderDecisions,
  renderApprovals,
}) {
  const [showExecutiveSummary, setShowExecutiveSummary] = useState(false);
  const cat = REGISTER_CATEGORIES.find((c) => c.key === category) ?? REGISTER_CATEGORIES[0];
  const workbook = project.registerSheets?.[category] ?? null;

  const handleSheetChange = (nextWorkbook) => {
    const curSheets = project.registerSheets ?? {};
    const nextSheets = { ...curSheets };
    if (nextWorkbook == null) delete nextSheets[category];
    else nextSheets[category] = nextWorkbook;
    setProject(project.id, { registerSheets: nextSheets });
  };

  return (
    <div className="w-[calc(100%+1.5rem)] -mx-3 -mt-3 space-y-2">
      <div className="px-1">
        <BackToOverview onClick={onBack} />
      </div>

      <RiskRegisterSheet
        key={`${project.id}:${category}`}
        projectName={project.name}
        register={workbook}
        onChange={handleSheetChange}
        title={cat.label}
        emptyHeading={cat.label}
        emptySubtext="Drop an Excel or CSV file here, or start a new table."
        createBlank={(name) => createStarterWorkbook(category, name)}
        category={category}
        templates={templates}
        onSaveTemplate={onSaveTemplate}
        onDeleteTemplate={onDeleteTemplate}
        contacts={contacts}
        className=""
      />

      {category === "decisions" && (
        <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowExecutiveSummary((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs text-gray-600! hover:bg-gray-50"
          >
            <span className="xb-head text-gray-600">Print report summary</span>
            {showExecutiveSummary ? <ChevronDown size="0.875rem" /> : <ChevronRight size="0.875rem" />}
          </button>
          {showExecutiveSummary && (
            <div className="border-t border-gray-100 p-4 space-y-4 bg-gray-50/40">
              {renderDecisions?.()}
              <div className="[&>div]:mt-0">
                {renderApprovals?.()}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- Main Hub ---------------- */

export default function RegistersHub({
  project,
  subPage,
  onNavigate,
  setProject,
  contacts = [],
  templates = [],
  onSaveTemplate,
  onDeleteTemplate,
  renderDecisions,
  renderApprovals,
}) {
  if (isValidRegisterCategory(subPage)) {
    return (
      <RegisterCategorySheetView
        project={project}
        category={subPage}
        setProject={setProject}
        onBack={() => onNavigate(null)}
        contacts={contacts}
        templates={templates}
        onSaveTemplate={onSaveTemplate}
        onDeleteTemplate={onDeleteTemplate}
        renderDecisions={renderDecisions}
        renderApprovals={renderApprovals}
      />
    );
  }

  return (
    <RegistersOverview
      project={project}
      templates={templates}
      onNavigate={onNavigate}
      onDeleteTemplate={onDeleteTemplate}
    />
  );
}
