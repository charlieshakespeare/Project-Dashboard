// Auto-drafting and Word (.docx) export for Monthly Project Status Reports.
// Pulls milestones, risks, approvals, financial status, and next-period focus
// directly from the live project dashboard data so users only input monthly
// highlights, progress notes, and site photos.

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function currentMonthLabel(date = new Date()) {
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function draftFinancialStatus(project) {
  const health = project?.budgetHealth ?? "green";
  if (health === "red") {
    return "Budget pressures have been identified and are under active review by the project team. Cost mitigation options and contingency impacts are being assessed with Council to bring expenditure back in line with the approved budget.";
  }
  if (health === "amber") {
    return "The project budget is being closely monitored, with potential cost pressures and pending variations currently under review. Ongoing tracking of construction activities and contingency provisions continues to maintain alignment with the approved budget.";
  }
  return "The project remains financially on track, with sufficient contingency still available. Ongoing monitoring of all construction activities and cost items is being undertaken by the project team to ensure expenditure remains aligned with the approved budget.";
}

export function extractDashboardSnapshot(project) {
  const milestones = Array.isArray(project?.milestones) ? project.milestones : [];
  const achievedMilestones = milestones
    .filter((m) => m.code === "C" && (m.name || "").trim())
    .map((m) => ({
      id: m.id || crypto.randomUUID(),
      milestone: m.name.trim(),
      startDate: "",
      completionStatus: m.date ? `Achieved during ${m.date}` : "Completed",
    }));

  const forecastMilestones = milestones
    .filter((m) => m.code !== "C" && (m.name || "").trim())
    .map((m) => ({
      id: m.id || crypto.randomUUID(),
      milestone: m.name.trim(),
      forecastDate: m.date || "",
    }));

  if (forecastMilestones.length === 0 && (project?.nextMilestone || "").trim()) {
    forecastMilestones.push({
      id: crypto.randomUUID(),
      milestone: project.nextMilestone.trim(),
      forecastDate: project.nextDate || "",
    });
  }

  const keyRisks = Array.isArray(project?.keyRisks) ? project.keyRisks : [];
  const topRisks = keyRisks
    .filter((r) => (r.item || "").trim())
    .slice(0, 5)
    .map((r) => ({
      id: r.id || crypto.randomUUID(),
      description: r.item.trim(),
      rating: "High",
      controls: (r.treatment || "").trim(),
      residualRisk: "Medium",
      acceptable: "Yes",
    }));

  const approvals = Array.isArray(project?.approvals) ? project.approvals : [];
  const approvalsCompleted = approvals
    .filter((a) => a.status === "approved" && (a.name || "").trim())
    .map((a) => a.name.trim());
  const approvalsUnderway = approvals
    .filter((a) => a.status === "in_progress" && (a.name || "").trim())
    .map((a) => a.name.trim());

  const actions = Array.isArray(project?.actions) ? project.actions : [];
  const nextPeriodFocus = actions
    .filter((a) => !a.closed && (a.text || "").trim())
    .slice(0, 8)
    .map((a) => a.text.trim());

  return {
    achievedMilestones,
    forecastMilestones,
    topRisks,
    approvalsCompleted,
    approvalsUnderway,
    nextPeriodFocus,
    financialStatus: draftFinancialStatus(project),
  };
}

/** Create a brand-new report pre-populated from the live project data. */
export function buildInitialMonthlyReport(project) {
  const name = project?.name || "Project";
  const snap = extractDashboardSnapshot(project);
  return {
    reportMonth: currentMonthLabel(),
    heroImage: null,
    includeSiteMap: false,
    siteMapIntro: `The below image shows a site plan for the ${name} project.`,
    siteMapZones: "",
    siteMapImage: null,
    siteMapCaption: `${name} project site plan.`,
    highlights: [],
    siteImagesIntro: `The images below show progress across the ${name} site.`,
    siteImages: [],
    includeDetailedDesign: false,
    progressDesign: [],
    progressConstruction: [],
    progressStakeholder: [],
    achievedMilestones: snap.achievedMilestones,
    forecastMilestones: snap.forecastMilestones,
    includeFinancial: true,
    financialStatus: snap.financialStatus,
    riskIntro: `The project team continues to hold risk workshops monthly in line with the reporting calendar that has been approved for the project throughout ${new Date().getFullYear()}.`,
    topRisks: snap.topRisks,
    riskNote: "",
    approvalsCompleted: snap.approvalsCompleted,
    approvalsUnderway: snap.approvalsUnderway,
    nextPeriodFocus: snap.nextPeriodFocus,
  };
}

/** Refresh auto-sourced tables/lists from the live dashboard while preserving manual notes & images. */
export function syncReportWithDashboard(project, current) {
  const base = current ?? buildInitialMonthlyReport(project);
  const snap = extractDashboardSnapshot(project);
  return {
    ...base,
    achievedMilestones: snap.achievedMilestones.length ? snap.achievedMilestones : base.achievedMilestones,
    forecastMilestones: snap.forecastMilestones.length ? snap.forecastMilestones : base.forecastMilestones,
    topRisks: snap.topRisks.length ? snap.topRisks : base.topRisks,
    approvalsCompleted: snap.approvalsCompleted.length ? snap.approvalsCompleted : base.approvalsCompleted,
    approvalsUnderway: snap.approvalsUnderway.length ? snap.approvalsUnderway : base.approvalsUnderway,
    nextPeriodFocus: snap.nextPeriodFocus.length ? snap.nextPeriodFocus : base.nextPeriodFocus,
    financialStatus: base.financialStatus?.trim() ? base.financialStatus : snap.financialStatus,
  };
}

/** Start a fresh month: advances month label, clears last month's site photos & monthly bullets, keeps hero/site map & re-syncs dashboard data. */
export function rollReportToNewMonth(project, current) {
  const base = current ?? buildInitialMonthlyReport(project);
  const snap = extractDashboardSnapshot(project);
  return {
    ...base,
    reportMonth: currentMonthLabel(),
    highlights: [],
    siteImages: [],
    progressDesign: [],
    progressConstruction: [],
    progressStakeholder: [],
    achievedMilestones: snap.achievedMilestones,
    forecastMilestones: snap.forecastMilestones,
    topRisks: snap.topRisks,
    approvalsCompleted: snap.approvalsCompleted,
    approvalsUnderway: snap.approvalsUnderway,
    nextPeriodFocus: snap.nextPeriodFocus,
    financialStatus: snap.financialStatus,
  };
}

function dataUrlToBytes(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  const type = rawType === "jpeg" ? "jpg" : rawType;
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  return { bytes, type };
}

function fitDimensions(origW, origH, maxW, maxH) {
  const w = origW || maxW;
  const h = origH || Math.round(maxW * 0.6);
  const ratio = Math.min(maxW / w, maxH / h, 1);
  return { width: Math.round(w * ratio), height: Math.round(h * ratio) };
}

function cleanBullets(list) {
  return (Array.isArray(list) ? list : [])
    .map((s) => String(s ?? "").trim())
    .filter(Boolean);
}

/** Build a styled Word (.docx) Blob/Uint8Array matching the XBURO Monthly Project Status Report layout. */
export async function buildMonthlyReportDocxBuffer(projectName, report) {
  const {
    Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
    ImageRun, Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType,
    VerticalAlign,
  } = await import("docx");

  const FONT = "Segoe UI";
  const DARK = "111827";
  const MUTED = "4B5563";
  const ACCENT_HEX = "92D050";
  const BORDER_GRAY = "D1D5DB";

  const makeHeading = (text) =>
    new Paragraph({
      spacing: { before: 280, after: 120 },
      border: { bottom: { color: ACCENT_HEX, space: 4, style: BorderStyle.SINGLE, size: 12 } },
      children: [
        new TextRun({ text, font: FONT, bold: true, size: 28, color: DARK }),
      ],
    });

  const makeSubheading = (text) =>
    new Paragraph({
      spacing: { before: 180, after: 80 },
      children: [
        new TextRun({ text, font: FONT, bold: true, size: 22, color: "374151" }),
      ],
    });

  const makeBody = (text, opts = {}) =>
    new Paragraph({
      spacing: { before: 60, after: 100 },
      alignment: opts.align,
      children: [
        new TextRun({
          text,
          font: FONT,
          size: opts.size ?? 20,
          color: opts.color ?? DARK,
          italics: !!opts.italics,
          bold: !!opts.bold,
        }),
      ],
    });

  const makeBullet = (text) =>
    new Paragraph({
      bullet: { level: 0 },
      spacing: { before: 40, after: 60 },
      children: [new TextRun({ text, font: FONT, size: 20, color: DARK })],
    });

  const tableBorders = {
    top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
    left: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
    right: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
    insideVertical: { style: BorderStyle.SINGLE, size: 4, color: BORDER_GRAY },
  };

  const makeHeaderCell = (text, widthPct) =>
    new TableCell({
      width: { size: widthPct, type: WidthType.PERCENTAGE },
      shading: { fill: "111827", type: ShadingType.CLEAR },
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 100, bottom: 100, left: 120, right: 120 },
      children: [
        new Paragraph({
          children: [new TextRun({ text, font: FONT, bold: true, size: 18, color: "FFFFFF" })],
        }),
      ],
    });

  const makeDataCell = (text, widthPct, opts = {}) =>
    new TableCell({
      width: { size: widthPct, type: WidthType.PERCENTAGE },
      shading: opts.fill ? { fill: opts.fill, type: ShadingType.CLEAR } : undefined,
      verticalAlign: VerticalAlign.TOP,
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
      children: [
        new Paragraph({
          alignment: opts.align,
          children: [
            new TextRun({
              text: String(text ?? ""),
              font: FONT,
              size: 18,
              color: opts.color ?? DARK,
              bold: !!opts.bold,
            }),
          ],
        }),
      ],
    });

  const ratingStyle = (rating) => {
    const r = String(rating ?? "").toLowerCase();
    if (r.includes("high") || r.includes("extreme") || r.includes("critical")) {
      return { fill: "FEE2E2", color: "B91C1C", bold: true, align: AlignmentType.CENTER };
    }
    if (r.includes("med")) {
      return { fill: "FEF3C7", color: "92400E", bold: true, align: AlignmentType.CENTER };
    }
    if (r.includes("low")) {
      return { fill: "EAF6DA", color: "3F6B16", bold: true, align: AlignmentType.CENTER };
    }
    return { align: AlignmentType.CENTER };
  };

  const children = [];
  let figureNum = 1;

  // 1. Report Title
  const titleText = `Monthly Project Status Report - ${projectName || "Project"} ${report.reportMonth || ""}`.trim();
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { before: 0, after: 200 },
      children: [new TextRun({ text: titleText, font: FONT, bold: true, size: 36, color: DARK })],
    })
  );

  // Hero Image
  if (report.heroImage?.dataUrl) {
    const img = dataUrlToBytes(report.heroImage.dataUrl);
    if (img) {
      const dims = fitDimensions(report.heroImage.width, report.heroImage.height, 600, 340);
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: 200 },
          children: [new ImageRun({ data: img.bytes, type: img.type, transformation: dims })],
        })
      );
    }
  }

  // 2. Project Snapshot & Key Highlights
  const highlights = cleanBullets(report.highlights);
  if (highlights.length > 0) {
    children.push(makeHeading("Project Snapshot & Key Highlights"));
    highlights.forEach((h) => children.push(makeBullet(h)));
  }

  // 3. Site Images
  const validPhotos = (report.siteImages ?? []).filter((p) => p?.dataUrl);
  if (validPhotos.length > 0) {
    children.push(makeHeading("Site Images"));
    if (report.siteImagesIntro?.trim()) {
      children.push(makeBody(report.siteImagesIntro.trim()));
    }
    for (const photo of validPhotos) {
      const img = dataUrlToBytes(photo.dataUrl);
      if (!img) continue;
      const dims = fitDimensions(photo.width, photo.height, 560, 360);
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 60 },
          children: [new ImageRun({ data: img.bytes, type: img.type, transformation: dims })],
        })
      );
      const caption = (photo.caption || "").trim();
      children.push(
        makeBody(`Figure ${figureNum++}: ${caption || "Site progress photo."}`, {
          italics: true,
          size: 18,
          color: MUTED,
          align: AlignmentType.CENTER,
        })
      );
    }
  }

  // 4. Site Map (optional)
  if (report.includeSiteMap && report.siteMapImage?.dataUrl) {
    children.push(makeHeading("Site Map"));
    if (report.siteMapIntro?.trim()) children.push(makeBody(report.siteMapIntro.trim()));
    const zones = cleanBullets((report.siteMapZones || "").split("\n"));
    zones.forEach((z) => children.push(makeBullet(z)));
    const img = dataUrlToBytes(report.siteMapImage.dataUrl);
    if (img) {
      const dims = fitDimensions(report.siteMapImage.width, report.siteMapImage.height, 580, 380);
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 100, after: 60 },
          children: [new ImageRun({ data: img.bytes, type: img.type, transformation: dims })],
        })
      );
      children.push(
        makeBody(`Figure ${figureNum++}: ${(report.siteMapCaption || `${projectName} project site plan.`).trim()}`, {
          italics: true,
          size: 18,
          color: MUTED,
          align: AlignmentType.CENTER,
        })
      );
    }
  }

  // 5. Project Progress
  const designBullets = report.includeDetailedDesign ? cleanBullets(report.progressDesign) : [];
  const constructionBullets = cleanBullets(report.progressConstruction);
  const stakeholderBullets = cleanBullets(report.progressStakeholder);
  if (designBullets.length || constructionBullets.length || stakeholderBullets.length) {
    children.push(makeHeading("Project Progress"));
    if (designBullets.length) {
      children.push(makeSubheading("Detailed Design"));
      designBullets.forEach((b) => children.push(makeBullet(b)));
    }
    if (constructionBullets.length) {
      children.push(makeSubheading("Construction & Delivery"));
      constructionBullets.forEach((b) => children.push(makeBullet(b)));
    }
    if (stakeholderBullets.length) {
      children.push(makeSubheading("Stakeholder Engagement"));
      stakeholderBullets.forEach((b) => children.push(makeBullet(b)));
    }
  }

  // 6a. Milestones Achieved
  const achieved = (report.achievedMilestones ?? []).filter((m) => (m.milestone || "").trim());
  if (achieved.length > 0) {
    children.push(makeSubheading("Milestones/Activities achieved this period"));
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: tableBorders,
        rows: [
          new TableRow({
            tableHeader: true,
            children: [
              makeHeaderCell("Milestone", 44),
              makeHeaderCell("Start Date", 20),
              makeHeaderCell("Completion Date/Status", 36),
            ],
          }),
          ...achieved.map((m, idx) =>
            new TableRow({
              children: [
                makeDataCell(m.milestone, 44, { fill: idx % 2 === 1 ? "F9FAFB" : undefined }),
                makeDataCell(m.startDate, 20, { fill: idx % 2 === 1 ? "F9FAFB" : undefined }),
                makeDataCell(m.completionStatus, 36, { fill: idx % 2 === 1 ? "F9FAFB" : undefined }),
              ],
            })
          ),
        ],
      })
    );
  }

  // 6b. Forecast Milestones
  const forecast = (report.forecastMilestones ?? []).filter((m) => (m.milestone || "").trim());
  if (forecast.length > 0) {
    children.push(makeSubheading("Forecast Milestones/Activities for the upcoming reporting period"));
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: tableBorders,
        rows: [
          new TableRow({
            tableHeader: true,
            children: [
              makeHeaderCell("Milestone", 72),
              makeHeaderCell("Forecast Date", 28),
            ],
          }),
          ...forecast.map((m, idx) =>
            new TableRow({
              children: [
                makeDataCell(m.milestone, 72, { fill: idx % 2 === 1 ? "F9FAFB" : undefined }),
                makeDataCell(m.forecastDate, 28, { fill: idx % 2 === 1 ? "F9FAFB" : undefined }),
              ],
            })
          ),
        ],
      })
    );
  }

  // 7. Financial Status
  if (report.includeFinancial && report.financialStatus?.trim()) {
    children.push(makeHeading("Financial Status"));
    children.push(makeBody(report.financialStatus.trim()));
  }

  // 8. Key Risk & Focus Areas
  const risks = (report.topRisks ?? []).filter((r) => (r.description || "").trim());
  if (risks.length > 0) {
    children.push(makeHeading("Key Risk & Focus Areas"));
    if (report.riskIntro?.trim()) children.push(makeBody(report.riskIntro.trim()));
    children.push(makeBody(`The top ${risks.length} risk${risks.length === 1 ? "" : "s"} from the risk workshop are as follows:`));
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: tableBorders,
        rows: [
          new TableRow({
            tableHeader: true,
            children: [
              makeHeaderCell("No", 6),
              makeHeaderCell("Risk Description", 28),
              makeHeaderCell("Rating", 10),
              makeHeaderCell("Control Measures", 34),
              makeHeaderCell("Residual Risk", 12),
              makeHeaderCell("Risk Acceptable?", 10),
            ],
          }),
          ...risks.map((r, idx) =>
            new TableRow({
              children: [
                makeDataCell(String(idx + 1), 6, { align: AlignmentType.CENTER }),
                makeDataCell(r.description, 28),
                makeDataCell(r.rating || "High", 10, ratingStyle(r.rating || "High")),
                makeDataCell(r.controls, 34),
                makeDataCell(r.residualRisk || "Medium", 12, ratingStyle(r.residualRisk || "Medium")),
                makeDataCell(r.acceptable || "Yes", 10, { align: AlignmentType.CENTER }),
              ],
            })
          ),
        ],
      })
    );
    if (report.riskNote?.trim()) {
      children.push(makeBody(report.riskNote.trim()));
    }
  }

  // 9. Approvals / Certification
  const appDone = cleanBullets(report.approvalsCompleted);
  const appUnderway = cleanBullets(report.approvalsUnderway);
  if (appDone.length || appUnderway.length) {
    children.push(makeHeading("Approvals/Certification"));
    if (appDone.length) {
      children.push(makeSubheading("Completed"));
      appDone.forEach((a) => children.push(makeBullet(a)));
    }
    if (appUnderway.length) {
      children.push(makeSubheading("Underway"));
      appUnderway.forEach((a) => children.push(makeBullet(a)));
    }
  }

  // 10. Next Reporting Period Focus
  const focus = cleanBullets(report.nextPeriodFocus);
  if (focus.length > 0) {
    children.push(makeHeading("Next Reporting Period Focus"));
    focus.forEach((f) => children.push(makeBullet(f)));
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 }, // 0.75 in margins
          },
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

export async function downloadMonthlyReportDocx(projectName, report) {
  const blob = await buildMonthlyReportDocxBuffer(projectName, report);
  const safeName = `${projectName || "Project"} - Monthly Status Report - ${report.reportMonth || "Draft"}`
    .replace(/[<>:"/\\|?*]+/g, "")
    .trim();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
