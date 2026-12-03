// Word (.docx) export for the PSR, built to match the WDRC originals: Univers
// Condensed Light 12pt body, bold 12pt headings, bold 16pt centred title,
// full-bleed letterhead in the page header and mosaic footer, olive (#546421)
// table headers with 1pt black borders, italic 9pt navy figure captions.
//
// Images arrive pre-cropped to their slot (see psrImages.renderToSlot), so this
// module never touches the DOM and is unit-tested in Node.

import {
  Document, Packer, Paragraph, TextRun, ImageRun, Header, Footer, PageBreak,
  Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType, AlignmentType,
  LevelFormat, TableLayoutType, VerticalAlign,
  HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, TextWrappingType,
} from "docx";
import { lines, reportTitle, figureNumbers, PSR_TEMPLATES } from "./psrModel.js";

const EMU_PER_PX = 9525;
const PAGE_W_TW = 11906;
const MARGIN_SIDE_TW = 720;
const CONTENT_W_TW = PAGE_W_TW - MARGIN_SIDE_TW * 2;

export async function buildPsrDocx({ content, period, images = {}, header, footer, template = PSR_TEMPLATES.wdrc, asBuffer = false }) {
  const FONT = template.font;
  const run = (text, opts = {}) => new TextRun({ text: String(text ?? ""), font: FONT, size: 24, ...opts });
  const heading = (text) => new Paragraph({ spacing: { before: 240, after: 80 }, keepNext: true, children: [run(text, { bold: true })] });
  const para = (text, opts = {}) => new Paragraph({ spacing: { after: 120 }, ...opts, children: [run(text)] });
  const bullet = (text) => new Paragraph({ numbering: { reference: "psr-bullets", level: 0 }, spacing: { after: 40 }, children: [run(text)] });
  const caption = (text) => new Paragraph({ style: "Caption", children: [new TextRun({ text, font: FONT })] });
  const image = (im, extra = {}) => new ImageRun({ type: "jpg", data: im.bytes, transformation: { width: im.w, height: im.h }, ...extra });

  const figs = figureNumbers(content);
  const figText = (id, text) => {
    const t = String(text ?? "").trim();
    return `Figure ${figs[id]}${t ? `: ${t}` : ""}`;
  };

  const border = { style: BorderStyle.SINGLE, size: 8, color: "000000" };
  const cellBorders = { top: border, bottom: border, left: border, right: border };
  const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder, insideHorizontal: noBorder, insideVertical: noBorder };

  const dataTable = (headers, widthsPct, rows) => {
    const filled = rows.filter((r) => r.some((c) => String(c ?? "").trim()));
    if (filled.length === 0) return null;
    const cols = widthsPct.map((p) => Math.round((CONTENT_W_TW * p) / 100));
    const cell = (text, i, head) => new TableCell({
      width: { size: cols[i], type: WidthType.DXA },
      borders: cellBorders,
      margins: { top: 40, bottom: 40, left: 80, right: 80 },
      verticalAlign: VerticalAlign.TOP,
      shading: head ? { type: ShadingType.CLEAR, color: "auto", fill: template.tableHeaderFill } : undefined,
      children: [new Paragraph({ children: [run(text, head ? { bold: true, color: "FFFFFF" } : {})] })],
    });
    return new Table({
      width: { size: CONTENT_W_TW, type: WidthType.DXA },
      columnWidths: cols,
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((h, i) => cell(h, i, true)) }),
        ...filled.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, i, false)) })),
      ],
    });
  };

  const body = [];
  const push = (...items) => body.push(...items.filter(Boolean));

  // Title + full-bleed cover image, then the rest starts on page 2.
  push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [run(reportTitle(content, period, template), { bold: true, size: 32 })] }));
  if (images.cover) {
    push(new Paragraph({
      children: [image(images.cover, {
        floating: {
          horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
          verticalPosition: { relative: VerticalPositionRelativeFrom.PARAGRAPH, offset: 0 },
          wrap: { type: TextWrappingType.TOP_AND_BOTTOM },
        },
      })],
    }));
    push(new Paragraph({ children: [new PageBreak()] }));
  }

  const highlights = lines(content.highlights);
  if (highlights.length) push(heading("Project Snapshot & Key Highlights"), ...highlights.map(bullet));

  const photos = (content.photos?.items ?? []).filter((p) => p.image && images[p.id]);
  if (photos.length) {
    push(heading("Site Images"));
    if (content.photos.intro?.trim()) push(para(content.photos.intro));
    if (content.photos.perRow === 1) {
      for (const p of photos) {
        push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120 }, children: [image(images[p.id])] }));
        push(caption(figText(p.id, p.caption)));
      }
    } else {
      const rows = [];
      for (let i = 0; i < photos.length; i += 2) rows.push(photos.slice(i, i + 2));
      const half = Math.round(CONTENT_W_TW / 2);
      push(new Table({
        width: { size: CONTENT_W_TW, type: WidthType.DXA },
        columnWidths: [half, half],
        layout: TableLayoutType.FIXED,
        borders: noBorders,
        rows: rows.map((pair) => new TableRow({
          cantSplit: true,
          children: [0, 1].map((k) => {
            const p = pair[k];
            return new TableCell({
              width: { size: half, type: WidthType.DXA },
              borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
              margins: { top: 80, bottom: 40, left: k === 0 ? 0 : 120, right: k === 0 ? 120 : 0 },
              children: p
                ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [image(images[p.id])] }), caption(figText(p.id, p.caption))]
                : [new Paragraph({ children: [] })],
            });
          }),
        })),
      }));
    }
  }

  const sm = content.siteMap?.enabled ? content.siteMap : null;
  if (sm) {
    push(heading("Site Map"));
    if (sm.intro?.trim()) push(para(sm.intro));
    push(...lines(sm.zones).map(bullet));
    if (sm.image && images.siteMap) {
      push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120 }, children: [image(images.siteMap)] }));
      push(caption(figText("siteMap", sm.caption)));
    }
  }

  const progress = (content.progress ?? []).map((p) => ({ heading: p.heading, items: lines(p.text) })).filter((p) => p.items.length);
  const stakeholder = lines(content.stakeholder);
  if (progress.length || stakeholder.length) {
    push(heading("Project Progress"));
    for (const p of progress) push(heading(p.heading), ...p.items.map(bullet));
    if (stakeholder.length) push(heading("Stakeholder Engagement"), ...stakeholder.map(bullet));
  }

  const achieved = dataTable(["Milestone", "Start Date", "Completion Date/Status"], [33, 35, 32], (content.achieved ?? []).map((r) => [r.milestone, r.start, r.status]));
  if (achieved) push(heading("Milestones/Activities achieved this period"), achieved);
  const forecast = dataTable(["Milestone", "Forecast Date"], [47, 53], (content.forecast ?? []).map((r) => [r.milestone, r.date]));
  if (forecast) push(heading("Forecast Milestones/Activities for the upcoming reporting period"), forecast);

  const fin = content.financial?.enabled ? lines(content.financial.text) : [];
  if (fin.length) push(heading("Financial Status"), ...fin.map((t) => para(t)));

  const riskRows = (content.risks?.rows ?? []).filter((r) => r.description?.trim());
  if (riskRows.length) {
    if (content.pageBreakBeforeRisks) push(new Paragraph({ children: [new PageBreak()] }));
    push(heading("Key Risk & Focus Areas"), ...lines(content.risks.intro).map((t) => para(t, { keepNext: true })));
    push(dataTable(["No", "Risk Description", "Rating", "Control Measures", "Residual Risk", "Risk Acceptable?"], [7, 28, 10.5, 30, 12.5, 12],
      riskRows.map((r, i) => [String(i + 1), r.description, r.rating, r.controls, r.residual, r.acceptable])));
    if (content.risks.note?.trim()) push(para(content.risks.note, { spacing: { before: 120, after: 120 } }));
  }

  const completed = lines(content.approvals?.completed);
  const underway = lines(content.approvals?.underway);
  if (completed.length || underway.length) {
    push(heading("Approvals/Certification"));
    if (completed.length) push(heading("Completed"), ...completed.map(bullet));
    if (underway.length) push(heading("Underway"), ...underway.map(bullet));
  }

  const focus = lines(content.nextFocus);
  if (focus.length) push(heading("Next Reporting Period Focus"), ...focus.map(bullet));

  const fullBleed = (img, wPx, hPx, vertical) => new ImageRun({
    type: "jpg", data: img.bytes, transformation: { width: wPx, height: hPx },
    floating: {
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
      verticalPosition: vertical,
      behindDocument: true,
      wrap: { type: TextWrappingType.NONE },
    },
  });

  const doc = new Document({
    creator: "XBURO Program Dashboard",
    title: reportTitle(content, period, template),
    styles: {
      default: { document: { run: { font: FONT, size: 24 } } },
      paragraphStyles: [{
        id: "Caption", name: "caption", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { italics: true, color: template.captionColor, size: 18, font: FONT },
        paragraph: { spacing: { after: 200 } },
      }],
    },
    numbering: {
      config: [{
        reference: "psr-bullets",
        levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
      }],
    },
    sections: [{
      properties: {
        page: {
          size: { width: PAGE_W_TW, height: 16838 },
          margin: { top: 2410, right: MARGIN_SIDE_TW, bottom: 1500, left: MARGIN_SIDE_TW, header: 0, footer: 243 },
        },
      },
      headers: header ? {
        default: new Header({ children: [new Paragraph({ children: [fullBleed(header, 794, 147, { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 })] })] }),
      } : undefined,
      footers: footer ? {
        default: new Footer({ children: [new Paragraph({ children: [fullBleed(footer, 794, 67, { relative: VerticalPositionRelativeFrom.PAGE, offset: (1123 - 16 - 67) * EMU_PER_PX })] })] }),
      } : undefined,
      children: body,
    }],
  });

  return asBuffer ? Packer.toBuffer(doc) : Packer.toBlob(doc);
}
