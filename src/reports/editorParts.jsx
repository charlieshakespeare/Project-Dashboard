// UI building blocks shared by the Reports screens: the PSR editor, the
// imported-template editor, the template builder and the report lists.
//
// Visual rules (keep new screens consistent):
//   • One primary (brand green) button per screen — the next thing to do.
//   • Sentence case, no uppercase micro-labels, plain-language hints.
//   • Forms are one white panel split into sections, not a stack of cards.
import { useEffect, useRef, useState } from "react";
import {
  ImagePlus, Trash2, ChevronUp, ChevronDown, Plus, Sparkles, ArrowLeft, Download, FileText,
  Loader2, Check, Eye, EyeOff, ChevronDown as Caret,
} from "lucide-react";
import { lines, periodLabel, shiftPeriod } from "./psrModel.js";

export const ACCENT = "#92D050";
export const ACCENT_INK = "#4F7A1F";
export const ACCENT_TINT = "#EAF6DA";
export const inputCls = "w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-800 outline-none placeholder:text-gray-300 focus:border-gray-400 focus:ring-2 focus:ring-gray-100 disabled:bg-gray-50 disabled:text-gray-500";

/* ---------------- buttons ---------------- */

export function PrimaryBtn({ onClick, children, disabled, busy, title, type = "button" }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy} title={title}
      className="xb-head inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-black! shadow-sm hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-400 disabled:opacity-40"
      style={{ background: ACCENT }}>
      {busy && <Loader2 size="0.8125rem" className="animate-spin" />}{children}
    </button>
  );
}

export function SmallBtn({ onClick, children, title, disabled }) {
  return (
    <button type="button" onClick={onClick} title={title} disabled={disabled}
      className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600! hover:border-gray-300 hover:text-gray-900! focus-visible:outline-2 focus-visible:outline-gray-400 disabled:opacity-40">
      {children}
    </button>
  );
}

/** Borderless text action, e.g. "Add an intro paragraph". */
export function LinkBtn({ onClick, children, title, disabled, danger }) {
  return (
    <button type="button" onClick={onClick} title={title} disabled={disabled}
      className={`inline-flex items-center gap-1 rounded text-xs ${danger ? "text-gray-400! hover:text-red-600!" : "text-gray-500! hover:text-gray-900!"} focus-visible:outline-2 focus-visible:outline-gray-400 disabled:opacity-40`}>
      {children}
    </button>
  );
}

export function BackLink({ onClick, children = "All reports" }) {
  return (
    <button type="button" onClick={onClick} className="mb-4 inline-flex items-center gap-1 text-xs text-gray-500! hover:text-gray-900!">
      <ArrowLeft size="0.8125rem" /> {children}
    </button>
  );
}

/* ---------------- status ---------------- */

export function StatusPill({ issued }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem]"
      style={issued ? { background: ACCENT_TINT, color: ACCENT_INK } : { background: "#F3F4F6", color: "#4B5563" }}>
      {issued ? <><Check size="0.6875rem" /> Issued</> : "Draft"}
    </span>
  );
}

/**
 * The last `count` months up to `through`, one cell each: filled = issued,
 * outlined = draft, empty = no report. The signature element of the Reports
 * screens — answers "where are we up to?" without reading a list.
 */
export function MonthStrip({ reports, through, count = 12, onOpen, size = "md" }) {
  const byMonth = new Map((reports ?? []).map((r) => [r.period.slice(0, 7), r]));
  const months = Array.from({ length: count }, (_, i) => shiftPeriod(through, i - count + 1));
  const w = size === "sm" ? 14 : 22;
  const h = size === "sm" ? 14 : 26;
  return (
    <div className="flex min-w-0 max-w-full items-end gap-1" style={{ width: count * (w + 4) }} role="list" aria-label="Reports by month">
      {months.map((m) => {
        const r = byMonth.get(m.slice(0, 7));
        const label = new Date(`${m}T00:00:00`).toLocaleDateString("en-AU", { month: "short" }).slice(0, 1);
        const style = r?.status === "issued" ? { background: ACCENT, borderColor: ACCENT }
          : r ? { background: "#fff", borderColor: "#9CA3AF" } : { background: "#F9FAFB", borderColor: "#E5E7EB" };
        const cell = <span className="block w-full rounded-[0.1875rem] border" style={{ height: h, ...style }} />;
        const title = `${periodLabel(m)}: ${r ? (r.status === "issued" ? "issued" : "draft") : "no report"}`;
        return (
          <div key={m} role="listitem" className="flex min-w-[0.5rem] flex-1 flex-col items-center gap-0.5">
            {r && onOpen ? (
              <button type="button" title={title} onClick={(e) => { e.stopPropagation(); onOpen(r); }} className="block w-full rounded-[0.1875rem] hover:opacity-80 focus-visible:outline-2 focus-visible:outline-gray-400">{cell}</button>
            ) : <span title={title} className="block w-full">{cell}</span>}
            {size !== "sm" && <span className="text-[0.625rem] leading-none text-gray-400">{label}</span>}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- editor shell ---------------- */

/** Word / PDF export behind one button. */
export function ExportMenu({ onExport, exporting, disabled }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <SmallBtn onClick={() => setOpen((v) => !v)} disabled={disabled || !!exporting}>
        {exporting ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Download size="0.8125rem" />}
        {exporting ? `Exporting ${exporting === "docx" ? "Word" : "PDF"}…` : "Export"} <Caret size="0.75rem" />
      </SmallBtn>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-52 overflow-hidden rounded-md border border-gray-200 bg-white py-1 shadow-lg">
          {[["docx", "Word document", "Editable, in the client's format"], ["pdf", "PDF", "Ready to send"]].map(([k, label, hint]) => (
            <button key={k} type="button" onClick={() => { setOpen(false); onExport(k); }}
              className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-gray-50">
              <FileText size="0.875rem" className="mt-0.5 text-gray-400" />
              <span><span className="block text-xs text-gray-800">{label}</span><span className="block text-[0.6875rem] text-gray-400">{hint}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Three-column report editor: section outline │ form │ live preview.
 * `outline` items: { id, label, done, level }.
 */
export function EditorShell({ title, subtitle, issued, saveState, uploading, onBack, actions, outline = [], preview, notices, children }) {
  const [showPreview, setShowPreview] = useState(true);
  const done = outline.filter((o) => o.done).length;
  const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div className="max-w-[90rem]">
      <header className="sticky top-0 z-20 -mx-1 mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-white/95 px-1 py-2.5 backdrop-blur">
        <div className="flex min-w-0 items-center gap-2.5">
          <button onClick={onBack} className="rounded-md p-1.5 text-gray-500! hover:bg-gray-100 hover:text-gray-900!" title="Back to the report list" aria-label="Back"><ArrowLeft size="1rem" /></button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="xb-head truncate text-[0.9375rem] text-gray-900">{title}</h1>
              <StatusPill issued={issued} />
            </div>
            <p className="truncate text-xs text-gray-500">
              {subtitle}
              <span className="ml-2 text-gray-400">
                {uploading > 0 ? `Uploading ${uploading} image${uploading === 1 ? "" : "s"}…`
                  : saveState === "saving" ? "Saving…" : saveState === "error" ? <span className="text-red-600">Not saved — check your connection</span> : "All changes saved"}
              </span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {preview && (
            <SmallBtn onClick={() => setShowPreview((v) => !v)} title={showPreview ? "Hide the page preview" : "Show the page preview"}>
              {showPreview ? <EyeOff size="0.8125rem" /> : <Eye size="0.8125rem" />} {showPreview ? "Hide preview" : "Preview"}
            </SmallBtn>
          )}
          {actions}
        </div>
      </header>

      <div className="flex items-start gap-6">
        {outline.length > 0 && (
          <nav className="sticky top-20 hidden w-48 shrink-0 xl:block" aria-label="Sections">
            <p className="mb-2 text-xs text-gray-500">{done} of {outline.length} sections filled in</p>
            <div className="mb-3 h-1 overflow-hidden rounded-full bg-gray-100"><div className="h-full rounded-full" style={{ width: `${(done / Math.max(1, outline.length)) * 100}%`, background: ACCENT }} /></div>
            <ul className="space-y-0.5">
              {outline.map((o) => (
                <li key={o.id}>
                  <button type="button" onClick={() => jump(o.id)}
                    className={`flex w-full items-start gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-gray-100 ${o.level === 2 ? "pl-5" : ""} ${o.done ? "text-gray-700!" : "text-gray-500!"}`}>
                    <span className="mt-[0.1875rem] flex h-3 w-3 shrink-0 items-center justify-center rounded-full border"
                      style={o.done ? { background: ACCENT, borderColor: ACCENT } : { borderColor: "#D1D5DB" }}>
                      {o.done && <Check size="0.5rem" strokeWidth={3} className="text-white" />}
                    </span>
                    <span className="leading-snug">{o.label}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[0.6875rem] leading-snug text-gray-400">Empty sections are left out of the exported report.</p>
          </nav>
        )}

        <div className="min-w-0 flex-1 space-y-4">
          {notices}
          <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">{children}</div>
        </div>

        {preview && showPreview && (
          <aside className="sticky top-20 hidden max-h-[calc(100vh-6.25rem)] w-[25.625rem] shrink-0 overflow-y-auto pr-1 lg:block" aria-label="Page preview">
            {preview}
          </aside>
        )}
      </div>
    </div>
  );
}

/* ---------------- form pieces ---------------- */

/** One section of an editor form (lives inside EditorShell's panel). */
export function Card({ title, hint, right, children, id, level = 1, muted }) {
  return (
    <section id={id} className={`scroll-mt-24 px-5 py-5 ${level === 2 ? "pl-10" : ""} ${muted ? "bg-gray-50/50" : ""}`}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={`xb-head text-gray-900 ${level === 2 ? "text-[0.8125rem]" : "text-sm"}`}>{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-gray-500">{hint}</p>}
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/** A heading that groups the sub-sections after it (e.g. "Project Progress"). */
export function GroupHeading({ children }) {
  return <div className="xb-head bg-gray-50 px-5 py-2 text-[0.8125rem] text-gray-600">{children}</div>;
}

export function LinesField({ value, onChange, placeholder, minRows = 3, disabled }) {
  const rows = Math.max(minRows, String(value ?? "").split("\n").length + 1);
  return (
    <textarea value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={Math.min(rows, 16)}
      disabled={disabled} className={`${inputCls} leading-relaxed`} />
  );
}

/**
 * Optional paragraph that stays out of the way until wanted: shows the text
 * box when it has text, otherwise a small "Add …" link.
 */
export function OptionalText({ value, onChange, disabled, label, placeholder, rows = 2 }) {
  const [open, setOpen] = useState(false);
  if (!String(value ?? "").trim() && !open) {
    return disabled ? null : <LinkBtn onClick={() => setOpen(true)}><Plus size="0.75rem" /> {label}</LinkBtn>;
  }
  return (
    <textarea autoFocus={open && !value} value={value ?? ""} onChange={(e) => onChange(e.target.value)} rows={rows} disabled={disabled}
      className={`${inputCls} leading-relaxed`} placeholder={placeholder}
      onBlur={() => { if (!String(value ?? "").trim()) setOpen(false); }} />
  );
}

export function Toggle({ checked, onChange, label, disabled }) {
  return (
    <label className={`inline-flex select-none items-center gap-2 text-xs text-gray-600 ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" style={{ background: checked ? ACCENT : "#D1D5DB" }}>
        <input type="checkbox" className="peer absolute inset-0 cursor-pointer opacity-0" checked={!!checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
        <span className="pointer-events-none absolute h-3 w-3 rounded-full bg-white shadow transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-gray-400" style={{ transform: `translateX(${checked ? 14 : 2}px)` }} />
      </span>
      {label}
    </label>
  );
}

/**
 * Dashboard-sourced lines to click into a list. Shows the first few; `collapsed`
 * starts it closed (used when several sections offer the same suggestions).
 */
export function Suggestions({ items, current, onAdd, disabled, collapsed = false, limit = 6 }) {
  const [open, setOpen] = useState(!collapsed);
  const [all, setAll] = useState(false);
  const have = new Set(lines(current).map((l) => l.toLowerCase()));
  const available = items.filter((s) => !have.has(s.text.toLowerCase()));
  if (available.length === 0 || disabled) return null;
  if (!open) {
    return <LinkBtn onClick={() => setOpen(true)}><Sparkles size="0.75rem" /> Show {available.length} suggestion{available.length === 1 ? "" : "s"} from the dashboard</LinkBtn>;
  }
  const shown = all ? available : available.slice(0, limit);
  return (
    <div>
      <p className="mb-1.5 flex items-center gap-1 text-xs text-gray-500"><Sparkles size="0.75rem" style={{ color: ACCENT_INK }} /> Suggested from the dashboard — click to add</p>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((s) => (
          <button key={s.id} type="button" onClick={() => onAdd(s.text)} title={s.source}
            className="max-w-full truncate rounded-md border border-gray-200 bg-white px-2 py-1 text-left text-xs text-gray-700! hover:border-gray-400 hover:bg-gray-50">
            <Plus size="0.6875rem" className="mr-1 inline -translate-y-px text-gray-400" />{s.text}
          </button>
        ))}
        {available.length > shown.length && <LinkBtn onClick={() => setAll(true)}>{available.length - shown.length} more</LinkBtn>}
      </div>
    </div>
  );
}

export const appendLine = (text, line) => (String(text ?? "").trim() ? `${String(text).replace(/\s+$/, "")}\n${line}` : line);

export function ImageSlot({ image, url, onPick, onRemove, busy, disabled, aspect = "4 / 3", label = "Upload image" }) {
  const ref = useRef(null);
  const [over, setOver] = useState(false);
  const pick = () => !disabled && !busy && ref.current?.click();
  return (
    <div className="flex items-start gap-3">
      <div
        role={disabled ? undefined : "button"} tabIndex={disabled ? undefined : 0}
        onClick={pick} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/")); if (f && !disabled) onPick(f); }}
        className={`relative w-48 shrink-0 overflow-hidden rounded-md border ${image && url ? "border-gray-200" : "border-dashed"} ${over ? "border-gray-500 bg-gray-100" : "border-gray-300 bg-gray-50"} ${disabled ? "" : "cursor-pointer hover:border-gray-400"}`}
        style={{ aspectRatio: aspect }}>
        {image && url ? <img src={url} alt="" className="h-full w-full object-cover" />
          : (
            <div className="flex h-full flex-col items-center justify-center gap-1 px-2 text-center text-xs text-gray-400">
              {busy ? <Loader2 size="1rem" className="animate-spin" /> : <ImagePlus size="1rem" />}
              {busy ? "Uploading…" : disabled ? "No image" : "Drop an image or click"}
            </div>
          )}
      </div>
      {!disabled && image && (
        <div className="flex flex-col items-start gap-2 pt-1">
          <LinkBtn onClick={pick} disabled={busy}><ImagePlus size="0.8125rem" /> Replace</LinkBtn>
          <LinkBtn onClick={onRemove} danger><Trash2 size="0.8125rem" /> Remove</LinkBtn>
        </div>
      )}
      <input ref={ref} type="file" accept="image/*" className="hidden" aria-label={label}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} />
    </div>
  );
}

/** Editable table: column headings once, one line of inputs per row. */
export function RowsTable({ columns, rows, onChange, disabled, addLabel = "Add row", newRow }) {
  const update = (id, patch) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const grid = `${columns.map((c) => c.w ?? "1fr").join(" ")} ${disabled ? "" : "56px"}`;
  return (
    <div>
      <div className="overflow-hidden rounded-md border border-gray-200">
        <div className="grid gap-2 border-b border-gray-200 bg-gray-50 px-2 py-1.5 text-xs text-gray-500" style={{ gridTemplateColumns: grid }}>
          {columns.map((c) => <div key={c.key} className="truncate">{c.label}</div>)}
          {!disabled && <div />}
        </div>
        {rows.length === 0 && <p className="px-3 py-4 text-center text-xs text-gray-400">No rows yet.</p>}
        {rows.map((r, i) => (
          <div key={r.id} className="group border-b border-gray-100 px-2 py-1.5 last:border-b-0">
            <div className="grid items-start gap-2" style={{ gridTemplateColumns: grid }}>
              {columns.map((c) => (
                <div key={c.key} className="min-w-0">
                  {c.options ? (
                    <select value={r[c.key] ?? ""} onChange={(e) => update(r.id, { [c.key]: e.target.value })} disabled={disabled} className={inputCls} aria-label={c.label}>
                      {c.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : c.multiline ? (
                    <textarea value={r[c.key] ?? ""} onChange={(e) => update(r.id, { [c.key]: e.target.value })} rows={2} disabled={disabled} aria-label={c.label}
                      placeholder={c.placeholder} className={`${inputCls} leading-snug`} />
                  ) : (
                    <input value={r[c.key] ?? ""} onChange={(e) => update(r.id, { [c.key]: e.target.value })} disabled={disabled} aria-label={c.label}
                      placeholder={c.placeholder} className={inputCls} />
                  )}
                </div>
              ))}
              {!disabled && (
                <div className="flex items-center justify-end gap-0.5 pt-1 text-gray-300 opacity-60 group-hover:opacity-100 group-focus-within:opacity-100">
                  <button type="button" onClick={() => move(i, -1)} className="rounded p-0.5 hover:text-gray-900!" title="Move up" aria-label="Move up"><ChevronUp size="0.875rem" /></button>
                  <button type="button" onClick={() => move(i, 1)} className="rounded p-0.5 hover:text-gray-900!" title="Move down" aria-label="Move down"><ChevronDown size="0.875rem" /></button>
                  <button type="button" onClick={() => onChange(rows.filter((x) => x.id !== r.id))} className="rounded p-0.5 hover:text-red-600!" title="Remove row" aria-label="Remove row"><Trash2 size="0.8125rem" /></button>
                </div>
              )}
            </div>
            {r.source && (
              <p className="mt-1 text-[0.6875rem]" style={{ color: r.source.includes("confirm") ? "#B45309" : "#9CA3AF" }}>{r.source}</p>
            )}
          </div>
        ))}
      </div>
      {!disabled && <div className="mt-2"><LinkBtn onClick={() => onChange([...rows, newRow()])}><Plus size="0.8125rem" /> {addLabel}</LinkBtn></div>}
    </div>
  );
}

/** Merge dashboard rows into existing ones without duplicating by `key`. */
export function mergeRows(existing, incoming, key) {
  const have = new Set(existing.map((r) => String(r[key] ?? "").trim().toLowerCase()));
  return [...existing, ...incoming.filter((r) => !have.has(String(r[key] ?? "").trim().toLowerCase()))];
}
