// Preview / PDF markup for reports built from an imported client template.
// Same conventions as PsrDocument.jsx: every direct child of .pdf-page carries
// data-pdf-block so exportPdf.js can paginate it, and only inline styles with
// hex colours are used (html2canvas can't read Tailwind's oklch palette).
// Fonts, sizes and table colours are approximations captured at import; the
// Word export (templateDocx.js) uses the client's exact formatting.

import { lines } from "./psrModel.js";
import { renderTitle, templateFigureNumbers, rowCells } from "./templateModel.js";
import { pageOf, templateSlots, visibleSections } from "./templateLayout.js";
import { slotSize } from "./psrImages.js";

const BLOCK = { display: "flow-root" };
const PT = 96 / 72;

function fontStack(name) {
  const n = String(name ?? "").trim();
  const fallback = /condensed|narrow/i.test(n) ? '"Arial Narrow", "Helvetica Neue", Arial, sans-serif' : "Calibri, Arial, sans-serif";
  return n ? `"${n}", ${fallback}` : fallback;
}

export function templateTextStyle(template) {
  const css = template?.css ?? {};
  return {
    fontFamily: fontStack(css.font),
    fontSize: Math.round((css.size ?? 11) * PT * 10) / 10,
    lineHeight: 1.22,
    color: css.color ?? "#000000",
    background: "#ffffff",
  };
}

function styles(template) {
  const css = template?.css ?? {};
  const headingFont = fontStack(css.headingFont ?? css.font);
  return {
    title: { fontFamily: headingFont, fontWeight: 700, fontSize: (css.titleSize ?? 16) * PT, textAlign: css.titleCenter === false ? "left" : "center", margin: "0 0 14px" },
    h1: { fontFamily: headingFont, fontWeight: 700, fontSize: (css.headingSize ?? css.size ?? 12) * PT, margin: "16px 0 6px" },
    h2: { fontFamily: headingFont, fontWeight: 700, fontSize: (css.subheadingSize ?? css.headingSize ?? css.size ?? 12) * PT, margin: "12px 0 6px" },
    p: { margin: "0 0 8px" },
    bullet: { position: "relative", paddingLeft: 24, margin: "0 0 2px" },
    dot: { position: "absolute", left: 7, top: 0 },
    caption: { fontStyle: "italic", fontSize: 12, color: css.captionColor ?? "#0E2841", margin: "4px 0 12px", lineHeight: 1.25 },
    table: { width: "100%", borderCollapse: "collapse", tableLayout: "fixed", margin: "2px 0 10px" },
    th: { border: "1.33px solid #000", background: css.headerFill ?? "#D9D9D9", color: css.headerColor ?? "#000000", fontWeight: 700, padding: "3px 5px 7px", textAlign: "left", verticalAlign: "top" },
    td: { border: "1.33px solid #000", padding: "3px 5px 7px", verticalAlign: "top", background: "#ffffff", whiteSpace: "pre-wrap" },
  };
}

/**
 * `images` maps section id / photo id → { src, w?, h? }.
 * `showPlaceholders` draws empty slots and keeps empty sections (editor preview).
 */
export default function TemplateDocument({ template, content, period, images = {}, showPlaceholders = false }) {
  const S = styles(template);
  const pg = pageOf(template);
  const slots = templateSlots(template);
  const figs = templateFigureNumbers(template, content);
  const pageStyle = templateTextStyle(template);

  const placeholder = (w, h, label) => (
    <div style={{ width: w, height: h, background: "#F3F4F6", border: "1px dashed #D1D5DB", color: "#9CA3AF", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>{label}</div>
  );
  const img = (key, slot, label) => {
    const im = images[key];
    const { w, h } = im?.w && im?.h ? slotSize(slot, im.w, im.h) : { w: slot.w, h: slot.crop ? slot.h : Math.round(slot.w * 0.6) };
    if (!im?.src) return showPlaceholders ? placeholder(w, h, label) : null;
    return <img src={im.src} alt="" crossOrigin="anonymous" style={{ width: w, height: h, objectFit: "cover", display: "block" }} />;
  };
  const caption = (id, text) => {
    const n = figs[id];
    const t = String(text ?? "").trim();
    if (!n && !showPlaceholders) return null;
    return <div style={S.caption}>{`Figure ${n ?? "#"}${t ? `: ${t}` : ""}`}</div>;
  };
  const Heading = ({ sec }) => (sec.heading?.trim() ? <div style={sec.level === 2 ? S.h2 : S.h1}>{sec.heading}</div> : null);
  const bullets = (text) => lines(text).map((t, i) => <div key={i} data-pdf-flow-item="" style={S.bullet}><span style={S.dot}>•</span>{t}</div>);
  const paras = (text, flow = false) => lines(text).map((t, i) => <div key={i} {...(flow ? { "data-pdf-flow-item": "" } : {})} style={S.p}>{t}</div>);

  const blocks = [];

  for (const sec of visibleSections(template, content, { showEmpty: showPlaceholders })) {
    const v = content.values?.[sec.id] ?? {};
    switch (sec.kind) {
      case "page_break":
        blocks.push(<div key={sec.id} data-pdf-block="page-break" />);
        break;
      case "heading":
        blocks.push(<div key={sec.id} data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}><Heading sec={sec} /></div>);
        break;
      case "cover": {
        if (!v.image && !showPlaceholders) break;
        const bleed = slots.cover.fullBleed;
        blocks.push(
          <div key={sec.id} data-pdf-block="atomic" style={{ ...BLOCK, ...(bleed ? { marginLeft: -pg.left, width: pg.w } : { display: "flex", justifyContent: "center" }), marginBottom: 8 }}>
            {img(sec.id, slots.cover, "Cover image")}
          </div>,
        );
        break;
      }
      case "bullets":
      case "text": {
        const intro = sec.kind === "bullets" ? lines(v.intro) : [];
        const items = sec.kind === "bullets" ? bullets(v.text) : paras(v.text, true);
        if (!items.length && !intro.length && !showPlaceholders) break;
        if (intro.length) {
          blocks.push(
            <div key={`${sec.id}-i`} data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
              <Heading sec={sec} />
              {paras(v.intro)}
            </div>,
          );
        }
        blocks.push(
          <div key={sec.id} data-pdf-block="flow" data-pdf-no-continued="" style={BLOCK}>
            {!intro.length && sec.heading?.trim() && <div data-pdf-flow-label="" style={sec.level === 2 ? S.h2 : S.h1}>{sec.heading}</div>}
            <div data-pdf-flow-list="">{items.length ? items : showPlaceholders ? <div style={{ ...S.p, color: "#9CA3AF" }}>(empty)</div> : null}</div>
          </div>,
        );
        break;
      }
      case "image": {
        blocks.push(
          <div key={`${sec.id}-h`} data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
            <Heading sec={sec} />
            {paras(v.intro)}
            {lines(v.list).length > 0 && <div style={{ margin: "0 0 6px" }}>{bullets(v.list)}</div>}
          </div>,
        );
        if (v.image || showPlaceholders) {
          blocks.push(
            <div key={sec.id} data-pdf-block="atomic" style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 6 }}>
              {img(sec.id, slots.image, "Image")}
              <div style={{ alignSelf: "stretch" }}>{caption(sec.id, v.caption)}</div>
            </div>,
          );
        }
        break;
      }
      case "photos": {
        const perRow = (v.perRow ?? sec.perRow) === 1 ? 1 : 2;
        const slot = perRow === 2 ? slots.photo2 : slots.photo1;
        const items = (v.items ?? []).filter((p) => p.image || showPlaceholders);
        blocks.push(
          <div key={`${sec.id}-h`} data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
            <Heading sec={sec} />
            {paras(v.intro)}
          </div>,
        );
        for (let i = 0; i < items.length; i += perRow) {
          const row = items.slice(i, i + perRow);
          blocks.push(
            <div key={`${sec.id}-${i}`} data-pdf-block="atomic" style={{ display: "flex", justifyContent: perRow === 2 ? "space-between" : "center", gap: 12, marginTop: 6 }}>
              {row.map((p) => (
                <div key={p.id} style={{ width: slot.w }}>
                  {img(p.id, slot, "Photo")}
                  {caption(p.id, p.caption)}
                </div>
              ))}
            </div>,
          );
        }
        break;
      }
      case "table": {
        const cols = sec.columns ?? [];
        const widths = sec.widths?.length === cols.length ? sec.widths : cols.map(() => 100 / Math.max(1, cols.length));
        const rows = (v.rows ?? []).map((r) => rowCells(r, cols)).filter((r) => r.some((c) => c.trim()));
        const intro = lines(v.intro);
        if (intro.length) {
          blocks.push(
            <div key={`${sec.id}-i`} data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
              <Heading sec={sec} />
              {paras(v.intro)}
            </div>,
          );
        }
        blocks.push(
          <div key={sec.id} data-pdf-block="group" data-pdf-no-continued="" style={BLOCK}>
            {!intro.length && sec.heading?.trim() && <div data-pdf-group-label="" style={sec.level === 2 ? S.h2 : S.h1}>{sec.heading}</div>}
            <table style={S.table}>
              <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
              <thead><tr>{cols.map((h, i) => <th key={i} style={S.th}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => <tr key={i} data-pdf-row="">{r.map((c, j) => <td key={j} style={S.td}>{c}</td>)}</tr>)}
                {rows.length === 0 && showPlaceholders && <tr data-pdf-row=""><td colSpan={cols.length} style={{ ...S.td, color: "#9CA3AF" }}>(no rows)</td></tr>}
              </tbody>
            </table>
          </div>,
        );
        if (lines(v.note).length) blocks.push(<div key={`${sec.id}-n`} data-pdf-block="atomic" style={BLOCK}>{paras(v.note)}</div>);
        break;
      }
      default:
        break;
    }
  }

  return (
    <div style={pageStyle}>
      <section className="pdf-page" style={pageStyle}>
        <div data-pdf-block="atomic" style={BLOCK}><div style={S.title}>{renderTitle(template, content, period)}</div></div>
        {blocks}
      </section>
    </div>
  );
}

/** Wrap one paginated content page in a full page frame with the client's letterhead. */
export function templateFrame(template, { headerSrc, footerSrc }) {
  const pg = pageOf(template);
  const text = templateTextStyle(template);
  return (page) => {
    const frame = document.createElement("div");
    Object.assign(frame.style, { position: "relative", width: `${pg.w}px`, height: `${pg.h}px`, overflow: "hidden", background: "#ffffff" });
    const band = (info, src) => {
      if (!info || !src) return null;
      const el = document.createElement("img");
      el.src = src;
      Object.assign(el.style, { position: "absolute", left: `${info.left ?? 0}px`, top: `${info.top ?? 0}px`, width: `${info.w}px`, height: `${info.h}px` });
      return el;
    };
    const body = document.createElement("div");
    Object.assign(body.style, { position: "absolute", top: `${pg.top}px`, left: `${pg.left}px`, width: `${pg.contentW}px` });
    Object.assign(body.style, Object.fromEntries(Object.entries(text).map(([k, v]) => [k, typeof v === "number" && k !== "lineHeight" ? `${v}px` : String(v)])));
    page.style.minHeight = "";
    body.appendChild(page);
    const header = band(template.header, headerSrc);
    const footer = band(template.footer, footerSrc);
    // Letterhead sits behind the body, as in Word.
    if (header) frame.appendChild(header);
    if (footer) frame.appendChild(footer);
    frame.appendChild(body);
    return frame;
  };
}
