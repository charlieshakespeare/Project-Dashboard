// The PSR body as paginatable "flow" markup (see exportPdf.js paginateReport):
// every direct child of .pdf-page carries data-pdf-block so it can be laid out
// across A4 pages. Inline styles and hex colours only — html2canvas can't read
// Tailwind v4's oklch() palette, and these nodes are moved into page frames
// outside any Tailwind-styled ancestor.
//
// Used three ways: on-screen preview (signed image URLs), PDF export (pre-cropped
// data URLs) — both through wdrcFrame() below — and as the reference layout the
// Word export (psrDocx.js) mirrors.

import { lines, reportTitle, figureNumbers, PSR_TEMPLATES } from "./psrModel.js";
import { SLOTS, slotSize } from "./psrImages.js";
import headerUrl from "../assets/wdrc/psr-header.jpg";
import footerUrl from "../assets/wdrc/psr-footer.jpg";

export const WDRC_ASSETS = { headerUrl, footerUrl };

// Page geometry in px @96dpi, from the WDRC .docx: top margin 2410tw, side margins
// 720tw, header image 21×3.9cm full-bleed, footer image 21×1.78cm, 243tw from the bottom.
export const PSR_PAGE = {
  w: 794, h: 1123,
  marginTop: 161, marginSide: 48,
  headerH: 147, footerH: 67, footerBottom: 16,
  get contentW() { return this.w - this.marginSide * 2; },
  get contentH() { return this.h - this.marginTop - (this.footerBottom + this.footerH + 14); },
};

export function baseTextStyle(template = PSR_TEMPLATES.wdrc) {
  return { fontFamily: template.cssFont, fontSize: 16, lineHeight: 1.22, color: "#000000", background: "#ffffff" };
}

// flow-root: each block contains its children's margins, so the height the
// paginator measures for a block is the height it really takes on the page
// (otherwise a heading's top margin collapses outside the block and every page
// runs ~16px per section over budget, pushing text under the footer).
const BLOCK = { display: "flow-root" };

const S = {
  title: { fontWeight: 700, fontSize: 21.3, textAlign: "center", margin: "0 0 14px" },
  h: { fontWeight: 700, margin: "16px 0 6px" },
  p: { margin: "0 0 8px" },
  bulletWrap: { margin: "0 0 6px" },
  bullet: { position: "relative", paddingLeft: 24, margin: "0 0 2px" },
  dot: { position: "absolute", left: 7, top: 0 },
  caption: { fontStyle: "italic", fontSize: 12, color: "#0E2841", margin: "4px 0 12px", lineHeight: 1.25 },
  table: { width: "100%", borderCollapse: "collapse", tableLayout: "fixed", margin: "2px 0 10px" },
  // Extra bottom padding: html2canvas draws text ~3px lower than the browser lays
  // it out, which otherwise lets a cell's last line touch its bottom border in the PDF.
  th: { border: "1.33px solid #000", background: "#546421", color: "#ffffff", fontWeight: 700, padding: "3px 5px 7px", textAlign: "left", verticalAlign: "top" },
  td: { border: "1.33px solid #000", padding: "3px 5px 7px", verticalAlign: "top", background: "#ffffff" },
};

function Bullets({ items }) {
  return items.map((t, i) => (
    <div key={i} data-pdf-flow-item="" style={S.bullet}><span style={S.dot}>•</span>{t}</div>
  ));
}

function FlowList({ heading, items, keyName }) {
  if (items.length === 0) return null;
  return (
    <div key={keyName} data-pdf-block="flow" data-pdf-no-continued="" style={{ ...BLOCK, ...S.bulletWrap }}>
      {heading && <div data-pdf-flow-label="" style={S.h}>{heading}</div>}
      <div data-pdf-flow-list="">
        <Bullets items={items} />
      </div>
    </div>
  );
}

function Table({ heading, headers, widths, rows }) {
  const filled = rows.filter((r) => r.some((c) => String(c ?? "").trim()));
  if (filled.length === 0) return null;
  return (
    <div data-pdf-block="group" data-pdf-no-continued="" style={BLOCK}>
      {heading && <div data-pdf-group-label="" style={S.h}>{heading}</div>}
      <table style={S.table}>
        <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
        <thead>
          <tr>{headers.map((h) => <th key={h} style={S.th}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {filled.map((r, i) => (
            <tr key={i} data-pdf-row="">{r.map((c, j) => <td key={j} style={S.td}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `images` maps "cover" | "siteMap" | photo id → { src, w?, h? } (w/h of the source image). */
export default function PsrDocument({ content, period, images = {}, template = PSR_TEMPLATES.wdrc, showPlaceholders = false }) {
  const figs = figureNumbers(content);
  const pageStyle = baseTextStyle(template);
  const placeholder = (w, h, label) => (
    <div style={{ width: w, height: h, background: "#F3F4F6", border: "1px dashed #D1D5DB", color: "#9CA3AF", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>{label}</div>
  );
  const img = (key, slot, label) => {
    const im = images[key];
    const { w, h } = im?.w && im?.h ? slotSize(slot, im.w, im.h) : { w: slot.w, h: slot.crop ? slot.h : Math.round(slot.w * 0.6) };
    if (!im?.src) return showPlaceholders ? placeholder(w, h, label) : null;
    return <img src={im.src} alt="" crossOrigin="anonymous" style={{ width: w, height: h, objectFit: "cover", display: "block" }} />;
  };

  const photos = (content.photos?.items ?? []).filter((p) => p.image || showPlaceholders);
  const perRow = content.photos?.perRow === 1 ? 1 : 2;
  const photoRows = [];
  for (let i = 0; i < photos.length; i += perRow) photoRows.push(photos.slice(i, i + perRow));
  const photoSlot = perRow === 2 ? SLOTS.photo2 : SLOTS.photo1;

  const progress = (content.progress ?? []).map((p) => ({ ...p, items: lines(p.text) })).filter((p) => p.items.length);
  const stakeholder = lines(content.stakeholder);
  const financialParas = content.financial?.enabled ? lines(content.financial.text) : [];
  const riskIntroParas = lines(content.risks?.intro);
  const completed = lines(content.approvals?.completed);
  const underway = lines(content.approvals?.underway);
  const siteMap = content.siteMap?.enabled ? content.siteMap : null;
  const caption = (id, text) => {
    const n = figs[id];
    const t = String(text ?? "").trim();
    if (!n && !showPlaceholders) return null;
    return <div style={S.caption}>{`Figure ${n ?? "#"}${t ? `: ${t}` : ""}`}</div>;
  };

  return (
    <div style={pageStyle}>
      <section className="pdf-page" style={pageStyle}>
        <div data-pdf-block="atomic" style={BLOCK}><div style={S.title}>{reportTitle(content, period, template)}</div></div>

        {(content.cover?.image || showPlaceholders) && (
          <div data-pdf-block="atomic" style={{ ...BLOCK, marginLeft: -PSR_PAGE.marginSide, width: PSR_PAGE.w, marginBottom: 8 }}>
            {img("cover", SLOTS.cover, "Cover image")}
          </div>
        )}
        {(content.cover?.image || showPlaceholders) && <div data-pdf-block="page-break" />}

        <FlowList heading="Project Snapshot & Key Highlights" items={lines(content.highlights)} />

        {photoRows.length > 0 && (
          <div data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
            <div style={S.h}>Site Images</div>
            {content.photos?.intro?.trim() && <div style={S.p}>{content.photos.intro}</div>}
          </div>
        )}
        {photoRows.map((row, ri) => (
          <div key={ri} data-pdf-block="atomic" style={{ display: "flex", justifyContent: perRow === 2 ? "space-between" : "center", gap: 12, marginTop: 6 }}>
            {row.map((p) => (
              <div key={p.id} style={{ width: perRow === 2 ? SLOTS.photo2.w : SLOTS.photo1.w }}>
                {img(p.id, photoSlot, "Photo")}
                {caption(p.id, p.caption)}
              </div>
            ))}
          </div>
        ))}

        {siteMap && (
          <div data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
            <div style={S.h}>Site Map</div>
            {siteMap.intro?.trim() && <div style={S.p}>{siteMap.intro}</div>}
            {lines(siteMap.zones).length > 0 && <div style={S.bulletWrap}><Bullets items={lines(siteMap.zones)} /></div>}
          </div>
        )}
        {siteMap && (siteMap.image || showPlaceholders) && (
          <div data-pdf-block="atomic" style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 6 }}>
            {img("siteMap", SLOTS.siteMap, "Site map image")}
            <div style={{ alignSelf: "stretch" }}>{caption("siteMap", siteMap.caption)}</div>
          </div>
        )}

        {(progress.length > 0 || stakeholder.length > 0) && (
          <div data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}><div style={S.h}>Project Progress</div></div>
        )}
        {progress.map((p) => <FlowList key={p.id} heading={p.heading} items={p.items} />)}
        <FlowList heading="Stakeholder Engagement" items={stakeholder} />

        <Table heading="Milestones/Activities achieved this period" headers={["Milestone", "Start Date", "Completion Date/Status"]}
          widths={[33, 35, 32]} rows={(content.achieved ?? []).map((r) => [r.milestone, r.start, r.status])} />
        <Table heading="Forecast Milestones/Activities for the upcoming reporting period" headers={["Milestone", "Forecast Date"]}
          widths={[47, 53]} rows={(content.forecast ?? []).map((r) => [r.milestone, r.date])} />

        {financialParas.length > 0 && (
          <div data-pdf-block="flow" data-pdf-no-continued="" style={BLOCK}>
            <div data-pdf-flow-label="" style={S.h}>Financial Status</div>
            <div data-pdf-flow-list="">{financialParas.map((t, i) => <div key={i} data-pdf-flow-item="" style={S.p}>{t}</div>)}</div>
          </div>
        )}

        {content.pageBreakBeforeRisks && <div data-pdf-block="page-break" />}
        {(content.risks?.rows ?? []).some((r) => r.description?.trim()) && (
          <>
            <div data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}>
              <div style={S.h}>Key Risk &amp; Focus Areas</div>
              {riskIntroParas.map((t, i) => <div key={i} style={S.p}>{t}</div>)}
            </div>
            <Table headers={["No", "Risk Description", "Rating", "Control Measures", "Residual Risk", "Risk Acceptable?"]}
              widths={[7, 28, 10.5, 30, 12.5, 12]}
              rows={(content.risks.rows ?? []).filter((r) => r.description?.trim()).map((r, i) => [String(i + 1), r.description, r.rating, r.controls, r.residual, r.acceptable])} />
            {content.risks.note?.trim() && <div data-pdf-block="atomic" style={BLOCK}><div style={S.p}>{content.risks.note}</div></div>}
          </>
        )}

        {(completed.length > 0 || underway.length > 0) && (
          <div data-pdf-block="atomic" data-pdf-keep-next="" style={BLOCK}><div style={S.h}>Approvals/Certification</div></div>
        )}
        <FlowList heading="Completed" items={completed} />
        <FlowList heading="Underway" items={underway} />

        <FlowList heading="Next Reporting Period Focus" items={lines(content.nextFocus)} />
      </section>
    </div>
  );
}

/** Wraps one paginated content page in a full A4 WDRC frame (letterhead + footer). */
export function wdrcFrame(headerSrc, footerSrc, template = PSR_TEMPLATES.wdrc) {
  return (page) => {
    const frame = document.createElement("div");
    Object.assign(frame.style, {
      position: "relative", width: `${PSR_PAGE.w}px`, height: `${PSR_PAGE.h}px`, overflow: "hidden", background: "#ffffff",
    });
    const header = document.createElement("img");
    header.src = headerSrc;
    Object.assign(header.style, { position: "absolute", left: "0", top: "0", width: `${PSR_PAGE.w}px`, height: `${PSR_PAGE.headerH}px` });
    const footer = document.createElement("img");
    footer.src = footerSrc;
    Object.assign(footer.style, { position: "absolute", left: "0", bottom: `${PSR_PAGE.footerBottom}px`, width: `${PSR_PAGE.w}px`, height: `${PSR_PAGE.footerH}px` });
    const body = document.createElement("div");
    Object.assign(body.style, {
      position: "absolute", top: `${PSR_PAGE.marginTop}px`, left: `${PSR_PAGE.marginSide}px`, width: `${PSR_PAGE.contentW}px`,
    });
    Object.assign(body.style, Object.fromEntries(Object.entries(baseTextStyle(template)).map(([k, v]) => [k, typeof v === "number" && k !== "lineHeight" ? `${v}px` : String(v)])));
    page.style.minHeight = "";
    body.appendChild(page);
    frame.append(header, body, footer);
    return frame;
  };
}
