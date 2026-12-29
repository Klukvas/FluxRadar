// The monthly PDF: a pure renderer from a month's report data and an optional brand to bytes.
//
// It reuses the scan report's layout vocabulary (export/pdf/document.ts), fonts and glyph guard,
// read only, so a Ukrainian or Russian name renders and an unsupported character is escaped
// rather than dropped. Nothing is fetched: the only image is the brand's validated PNG.
//
// Deterministic on purpose (D-C65): the same data renders the same bytes. The document's creation
// date is the month's final date, never the time of the download, and PDFKit's file id is derived
// from it; nothing random goes in. Cited URLs are written as text, never as links.
//
// Bounded: at most 12 pages and 2 MiB. Every list is already capped by the data, so the limit is a
// guard, and a render beyond it is refused (the route answers 413) rather than cut short.

import type { MonthlyReportLanguage } from '@fluxradar/contracts';
import { ruleTitle, type FindingLanguage } from '@fluxradar/rules';

import type { ReportBrand } from '../../branding/load.ts';
import { brandPalette } from '../../export/pdf/branding.ts';
import { ReportDocument, type ReportInfo, type TableColumn } from '../../export/pdf/document.ts';
import { displayDomain } from '../../export/pdf/report-format.ts';
import { actionDescription, actionTitle, type ActionSummary } from '../actions/top-actions.ts';
import { LONG_TEXT_MAX, cleanText } from './content-limits.ts';
import { ISSUE_SEVERITIES } from './grant-summary.ts';
import type { MonthlyReportData, ReportGrantScan, ReportShare } from './monthly-report.ts';
import { MONTHLY_REPORT_COPY, type MonthlyReportCopy } from './report-copy.ts';

export const MONTHLY_PDF_LIMITS = { maxPages: 12, maxBytes: 2 * 1024 * 1024 } as const;
export type MonthlyPdfLimits = { readonly maxPages: number; readonly maxBytes: number };

/** Done and resolved items listed per group; open items are already capped by their ranking. */
const CLOSED_ACTIONS_SHOWN = 15;
const LOGO_BOX = { width: 150, height: 36 } as const;
const NAME_X_AFTER_LOGO = 180;
/** Share of the content width left empty between two columns of a crowded table. */
const COLUMN_GUTTER = 0.025;

export class MonthlyPdfTooLargeError extends Error {
  readonly pages: number;
  readonly bytes: number;

  constructor(pages: number, bytes: number) {
    super(`the monthly report would be ${pages} pages and ${bytes} bytes`);
    this.name = 'MonthlyPdfTooLargeError';
    this.pages = pages;
    this.bytes = bytes;
  }
}

interface Context {
  readonly doc: ReportDocument;
  readonly copy: MonthlyReportCopy;
  readonly language: MonthlyReportLanguage;
  readonly data: MonthlyReportData;
}

/** UTC calendar date: the same on every server, whatever its zone. */
function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function percent(share: number | null): string {
  return share === null ? '—' : `${Math.round(share * 100)}%`;
}

function shareCell(row: ReportShare): string {
  return row.answered === 0 ? '—' : `${percent(row.share)} (${row.mentioned}/${row.answered})`;
}

function weeks(window: { fromWeek: string; toWeek: string } | null): string {
  return window === null ? '—' : `${window.fromWeek} – ${window.toWeek}`;
}

/** Rule titles exist in en and uk; Russian reads the Ukrainian ones, as the scan report does. */
function ruleLanguage(language: MonthlyReportLanguage): FindingLanguage {
  return language === 'en' ? 'en' : 'uk';
}

/**
 * `ReportDocument.table` lays its columns edge to edge, so a right-aligned figure is printed
 * against the left-aligned cell after it. An empty column between each two keeps them apart;
 * the given widths must leave room for those gutters.
 */
function spacedTable(
  doc: ReportDocument,
  columns: readonly TableColumn[],
  rows: readonly (readonly string[])[],
): void {
  const gutter: TableColumn = { heading: '', width: COLUMN_GUTTER };
  const spaced = <T>(cells: readonly T[], empty: T): T[] =>
    cells.flatMap((cell, index) => (index === 0 ? [cell] : [empty, cell]));
  doc.table(
    spaced(columns, gutter),
    rows.map((row) => spaced(row, '')),
  );
}

function header(doc: ReportDocument, brand: ReportBrand | null, copy: MonthlyReportCopy): number {
  if (brand === null) {
    return doc.textAt('FluxRadar', doc.contentLeft, doc.y, {
      font: 'bold',
      size: 11,
      colour: 'accent',
    });
  }
  const top = doc.y;
  const left = doc.contentLeft;
  if (brand.logo !== null) doc.imageAt(brand.logo.png, left, top, LOGO_BOX);
  const textX = brand.logo === null ? left : NAME_X_AFTER_LOGO;
  const width = left + doc.contentWidth - textX;
  const name = cleanText(brand.displayName, LONG_TEXT_MAX);
  const nameBottom = doc.textAt(name, textX, top + 2, {
    font: 'bold',
    size: 12,
    colour: 'structure',
    width,
  });
  const contactLine = brand.contactLine === null ? '' : cleanText(brand.contactLine, LONG_TEXT_MAX);
  const contact = [copy.preparedBy(name), contactLine].filter((part) => part !== '').join(' · ');
  const contactBottom = doc.textAt(contact, textX, nameBottom + 3, {
    size: 8,
    colour: 'muted',
    width,
  });
  return Math.max(brand.logo === null ? 0 : top + LOGO_BOX.height, contactBottom);
}

function cover({ doc, copy, data }: Context, brand: ReportBrand | null): void {
  const ruleY = header(doc, brand, copy) + 10;
  doc.line([doc.contentLeft, ruleY], [doc.contentLeft + doc.contentWidth, ruleY], 'brand', 2);
  doc.moveTo(ruleY + 18);
  doc.heading(copy.title(displayDomain(data.site.domain)), 1, 18);
  doc.capsLabel(copy.periodLabel);
  doc.text(`${data.month.periodKey}: ${copy.range(day(data.month.start), day(data.month.end))}`);
  doc.moveTo(doc.y + 6);
  doc.capsLabel(copy.finalLabel);
  doc.text(day(data.month.finalAt));
  doc.moveTo(doc.y + 6);
}

function headlineSection({ doc, copy, data }: Context): void {
  const { headline } = data;
  doc.heading(copy.headlineHeading, 2);
  if (headline.window === null || headline.endingOn === null || headline.answered === 0) {
    doc.paragraph(copy.headlineNone);
  } else {
    doc.paragraph(
      copy.headlineShare(percent(headline.share), headline.mentioned, headline.answered),
      { font: 'bold' },
    );
    doc.paragraph(
      `${copy.engineNames.headline}, ${copy.headlineWindow(
        day(headline.endingOn),
        headline.window.fromWeek,
        headline.window.toWeek,
      )}`,
      { colour: 'muted', size: 9 },
    );
  }
  if (headline.weeklyPoints.length === 0) return;
  doc.heading(copy.weeklyHeading, 3);
  doc.table(
    [
      { heading: copy.weekColumn, width: 0.4 },
      { heading: copy.shareColumn, width: 0.3, align: 'right' },
      { heading: copy.answersColumn, width: 0.3, align: 'right' },
    ],
    headline.weeklyPoints.map((point) => [
      point.periodKey,
      percent(point.share),
      String(point.answered),
    ]),
  );
}

function enginesSection({ doc, copy, data }: Context): void {
  doc.heading(copy.enginesHeading, 2);
  spacedTable(
    doc,
    [
      { heading: copy.engineColumn, width: 0.15 },
      { heading: copy.searchColumn, width: 0.35 },
      { heading: copy.shareColumn, width: 0.2, align: 'right' },
      { heading: copy.windowColumn, width: 0.225 },
    ],
    data.engines.map((row) => [
      copy.engineNames[row.engine],
      copy.searchModes[row.searchMode],
      row.availability === 'measured' ? shareCell(row) : copy.availability[row.availability],
      weeks(row.window),
    ]),
  );
  doc.heading(copy.monthlyHeading, 3);
  if (data.monthly.length === 0) {
    doc.paragraph(copy.monthlyNone, { colour: 'muted', size: 9 });
    return;
  }
  doc.bullets(
    data.monthly.map(
      (observation) =>
        `${copy.engineNames[observation.engine]} (${copy.searchModes[observation.searchMode]}): ` +
        `${shareCell(observation)}, ${copy.singleObservation(day(data.month.start))}`,
    ),
  );
}

function sourcesSection({ doc, copy, data }: Context): void {
  const window = weeks(data.sourcesWindow);
  doc.heading(copy.competitorsHeading, 2);
  doc.paragraph(copy.competitorsLead(window), { colour: 'muted', size: 9 });
  // The dashboard tells the site's own name and its tracked rivals apart with the profile as it
  // is now; the profile keeps no history to read it as of the month, so the page says so.
  doc.paragraph(copy.profileNote, { colour: 'muted', size: 9 });
  if (data.competitors.length === 0) doc.paragraph(copy.competitorsNone, { size: 9 });
  else {
    doc.table(
      [
        { heading: copy.nameColumn, width: 0.75 },
        { heading: copy.answersColumn, width: 0.25, align: 'right' },
      ],
      data.competitors.map((competitor) => [competitor.name, String(competitor.answers)]),
    );
  }
  doc.heading(copy.domainsHeading, 2);
  if (data.citedDomains.length === 0) doc.paragraph(copy.domainsNone, { size: 9 });
  else {
    doc.table(
      [
        { heading: copy.domainColumn, width: 0.6 },
        { heading: copy.answersColumn, width: 0.2, align: 'right' },
        { heading: copy.citationsColumn, width: 0.2, align: 'right' },
      ],
      data.citedDomains.map((row) => [row.domain, String(row.answers), String(row.citations)]),
    );
  }
  if (data.citedUrls.length === 0) return;
  doc.heading(copy.urlsHeading, 3);
  doc.paragraph(copy.urlsLead, { colour: 'muted', size: 9 });
  for (const url of data.citedUrls) doc.text(url, { font: 'mono', size: 8 });
}

function grantStatusLine(copy: MonthlyReportCopy, scan: ReportGrantScan): string {
  if (scan.status !== 'partial') return copy.grantStatus[scan.status];
  return scan.partialReason === 'budget' ? copy.grantPartialBudget : copy.grantPartialNoReason;
}

/** The plan, what became of the scan and when it ended, each its own sentence. */
function grantSummaryLine(copy: MonthlyReportCopy, scan: ReportGrantScan): string {
  const plan = scan.plan === null ? null : copy.grantPlan(scan.plan);
  const finished = scan.finishedAt === null ? null : copy.grantFinished(day(scan.finishedAt));
  // "Finished 2027-01-21." already says the status of a finished scan.
  const status =
    scan.status === 'finished' && finished !== null ? null : grantStatusLine(copy, scan);
  return [plan, status, finished].filter((sentence) => sentence !== null).join(' ');
}

function grantSection({ doc, copy, data, language }: Context): void {
  const scan = data.grantScan;
  if (scan === null) return;
  doc.heading(copy.grantHeading, 2);
  if (scan.requestLimit !== null) {
    doc.paragraph(copy.grantRequestLabel(scan.requestLimit), { colour: 'muted', size: 9 });
  }
  if (scan.isVoid) {
    doc.paragraph(copy.grantVoid);
    return;
  }
  doc.paragraph(grantSummaryLine(copy, scan));
  if (scan.issues !== null) {
    const counts = ISSUE_SEVERITIES.map(
      (severity) => `${copy.severities[severity]} ${scan.issues?.bySeverity[severity] ?? 0}`,
    ).join(' · ');
    doc.paragraph(`${copy.grantIssues(scan.issues.total)} ${counts}`);
    if (scan.issues.topRuleIds.length > 0) {
      doc.heading(copy.grantTopIssues, 3);
      doc.bullets(
        scan.issues.topRuleIds.map((ruleId) =>
          cleanText(ruleTitle(ruleId, ruleLanguage(language)), LONG_TEXT_MAX),
        ),
      );
    }
  }
  if (scan.reportPath !== null) {
    doc.paragraph(copy.grantReportPath(scan.reportPath), { colour: 'muted', size: 9 });
  }
}

function actionLine(
  action: ActionSummary,
  language: MonthlyReportLanguage,
  copy: MonthlyReportCopy,
  date: string | null,
): string {
  const title = cleanText(actionTitle(action, language), LONG_TEXT_MAX);
  const description = cleanText(actionDescription(action, language), LONG_TEXT_MAX * 2);
  const dated = date === null ? title : copy.actionDated(title, day(new Date(date)));
  if (description === '') return dated;
  // A title can be a question, which needs no full stop after it.
  return /[.?!…]$/.test(dated) ? `${dated} ${description}` : `${dated}. ${description}`;
}

function actionGroup(
  context: Context,
  heading: string,
  actions: readonly ActionSummary[],
  dateOf: (action: ActionSummary) => string | null,
): void {
  const { doc, copy, language } = context;
  doc.heading(heading, 3);
  if (actions.length === 0) {
    doc.paragraph(copy.actionsNone, { colour: 'muted', size: 9 });
    return;
  }
  const shown = actions.slice(0, CLOSED_ACTIONS_SHOWN);
  doc.bullets(shown.map((action) => actionLine(action, language, copy, dateOf(action))));
  if (actions.length > shown.length) {
    doc.paragraph(copy.moreRows(actions.length - shown.length), { colour: 'muted', size: 9 });
  }
}

function actionsSection(context: Context): void {
  const { doc, copy, data } = context;
  doc.heading(copy.actionsHeading, 2);
  actionGroup(context, copy.actionsOpen(day(data.month.end)), data.actions.open, () => null);
  actionGroup(context, copy.actionsDone, data.actions.done, (action) => action.doneAt);
  actionGroup(context, copy.actionsResolved, data.actions.resolved, (action) => action.resolvedAt);
}

function questionsSection({ doc, copy, data }: Context): void {
  doc.heading(copy.questionsHeading(data.questions.total), 2);
  if (data.questions.texts.length === 0) {
    doc.paragraph(copy.questionsNone, { colour: 'muted', size: 9 });
    return;
  }
  doc.bullets(data.questions.texts);
  const more = data.questions.total - data.questions.texts.length;
  if (more > 0) doc.paragraph(copy.moreRows(more), { colour: 'muted', size: 9 });
}

function methodSection({ doc, copy, data }: Context): void {
  doc.heading(copy.methodHeading, 2);
  for (const line of copy.methodLines) doc.paragraph(line, { size: 9 });
  doc.paragraph(copy.finalNote(day(data.month.finalAt)), { colour: 'muted', size: 9 });
  if (doc.escapedCharacterCount > 0) {
    doc.paragraph(copy.unsupportedGlyphs(doc.escapedCharacterCount), { colour: 'muted', size: 8 });
  }
}

function documentFor(
  data: MonthlyReportData,
  brand: ReportBrand | null,
  copy: MonthlyReportCopy,
): ReportDocument {
  const domain = displayDomain(data.site.domain);
  const title = brand === null ? copy.documentTitle(domain) : copy.brandedDocumentTitle(domain);
  // The creation date is part of the file id: the month's final date keeps both fixed.
  const fixed = { CreationDate: data.month.finalAt };
  const info: ReportInfo =
    brand === null
      ? { Title: title, Producer: 'FluxRadar', Creator: 'FluxRadar', ...fixed }
      : { Title: title, Producer: 'Monthly report', Creator: 'Monthly report', ...fixed };
  return new ReportDocument(
    title,
    undefined,
    brand === null ? { info } : { palette: brandPalette(brand), info },
  );
}

/** The month's PDF. Throws MonthlyPdfTooLargeError past the page or size limit. */
export async function renderMonthlyPdf(
  data: MonthlyReportData,
  brand: ReportBrand | null,
  language: MonthlyReportLanguage,
  limits: MonthlyPdfLimits = MONTHLY_PDF_LIMITS,
): Promise<Uint8Array> {
  const copy = MONTHLY_REPORT_COPY[language];
  const doc = documentFor(data, brand, copy);
  const context: Context = { doc, copy, language, data };
  cover(context, brand);
  headlineSection(context);
  enginesSection(context);
  sourcesSection(context);
  grantSection(context);
  actionsSection(context);
  questionsSection(context);
  methodSection(context);
  const pages = doc.pageCount;
  const bytes = await doc.finish(brand === null ? copy.footer : copy.brandedFooter, {
    left: copy.title(displayDomain(data.site.domain)),
    right: brand === null ? 'FluxRadar' : cleanText(brand.displayName, LONG_TEXT_MAX),
  });
  if (pages > limits.maxPages || bytes.byteLength > limits.maxBytes) {
    throw new MonthlyPdfTooLargeError(pages, bytes.byteLength);
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
