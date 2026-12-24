// A finished month's report, built from the database as it stood at the month's end (D-C64, D-C65):
// pinned once final, free of answer text and evidence excerpts, honest about the grant scan.

import { afterEach, beforeEach, expect, it } from 'vitest';

import { extractPdfPages } from '../../test-utils/pdf-text.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { listActions, changeActionStatus, resetRefreshThrottle } from '../actions/service.ts';
import { readDeps, seedHealthRun, testClock } from '../actions/test-support.ts';
import { seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import { rollingWeekKeys } from '../metrics/visibility-metrics.ts';
import { latestWeeklySlot } from '../scheduler/periods.ts';
import { COMPETITORS_MAX, CITED_DOMAINS_MAX, QUESTIONS_MAX } from './content-limits.ts';
import { buildMonthlyReportData, type MonthlyReportData } from './monthly-report.ts';
import { renderMonthlyPdf } from './monthly-pdf.ts';
import { findFinishedMonth } from './report-months.ts';
import {
  AFTER_FINAL,
  CANARY,
  JANUARY,
  openMonth,
  seedAnsweredWeek,
  seedJanuaryAnswers,
  seedMonthGrantScan,
  seedReportWorld,
  type ReportWorld,
} from './test-support.ts';

const at = (iso: string): Date => new Date(iso);

describeDb('the monthly report of a finished month', () => {
  let db: TestDb;
  let world: ReportWorld;
  const clock = testClock();

  beforeEach(async () => {
    db = await createTestDb();
    resetRefreshThrottle();
    clock.set(at('2027-01-20T10:00:00Z'));
    world = await seedReportWorld(db.prisma, { tier: 'Pro' });
    await openMonth(db.prisma, world, 'Pro');
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function januaryData(): Promise<MonthlyReportData> {
    const site = await db.prisma.monitoredSite.findUniqueOrThrow({ where: { id: world.siteId } });
    const month = await findFinishedMonth(db.prisma, site, JANUARY.key, clock.now());
    if (month === null) throw new Error('January is not a finished month');
    return buildMonthlyReportData(
      { prisma: db.prisma, now: clock.now, graceDays: 7, operatorAiRequestLimit: null },
      site,
      month,
    );
  }

  async function januaryPdf(language: 'en' | 'uk' | 'ru' = 'en'): Promise<Buffer> {
    return Buffer.from(await renderMonthlyPdf(await januaryData(), null, language));
  }

  const textOf = (bytes: Buffer): string =>
    extractPdfPages(bytes).join('\n').replaceAll(/\s+/g, ' ');

  it('gives identical bytes twice after the final date whatever happens in between', async () => {
    const { questions } = await seedJanuaryAnswers(db.prisma, world);
    await seedMonthGrantScan(db.prisma, world);
    const items = (await listActions(readDeps(db.prisma, clock.now), world.accountId, world.siteId))
      .items;
    expect(items.length).toBeGreaterThan(0);

    clock.set(AFTER_FINAL);
    const first = await januaryPdf();

    // later answers, an edited question, a health run, an action marked done, a tier change,
    // a paused site and a new consent: none of it belongs to January
    await seedAnsweredWeek(db.prisma, world, '2027-W07', questions, {
      mentioned: true,
      competitor: 'Later Rival Clinic',
    });
    await db.prisma.monitoredQuestion.update({
      where: { id: questions[0]?.id ?? '' },
      data: { status: 'disabled', disabledAt: AFTER_FINAL },
    });
    await seedQuestion(db.prisma, {
      site: { id: world.siteId, accountId: world.accountId },
      text: 'Edited: best dentist near me?',
    });
    await seedHealthRun(
      db.prisma,
      { siteId: world.siteId },
      {
        periodKey: '2027-W07',
        finishedAt: at('2027-02-18T08:00:00Z'),
        findings: [{ kind: 'robots-blocks-ai', agents: ['GPTBot'], purposes: ['search'] }],
      },
    );
    // the subscription renews (on another tier) so the account may still mark actions done
    await db.prisma.subscription.update({
      where: { id: world.subscriptionId },
      data: {
        tier: 'Agency',
        siteLimit: 10,
        questionLimit: 300,
        currentPeriodStart: JANUARY.nextStart,
        currentPeriodEnd: at('2027-03-10T12:00:00Z'),
      },
    });
    await changeActionStatus(
      readDeps(db.prisma, clock.now),
      world.accountId,
      world.siteId,
      items[0]?.id ?? '',
      'done',
    );
    await db.prisma.monitoredSite.update({
      where: { id: world.siteId },
      data: { status: 'paused', pausedAt: AFTER_FINAL, pausedReason: 'customer' },
    });
    await db.prisma.monitoringConsent.create({
      data: {
        accountId: world.accountId,
        providersJson: JSON.stringify(['openai']),
        noticeVersion: 'test-notice-2',
        acceptedAt: AFTER_FINAL,
      },
    });

    clock.set(at('2027-03-01T09:00:00Z'));
    const second = await januaryPdf();
    expect(second.equals(first)).toBe(true);
    const text = textOf(second);
    expect(text).not.toContain('Later Rival Clinic');
    expect(text).not.toContain('Edited: best dentist near me?');
    expect(text).toContain('Best dentist in Kyiv?');
  });

  it('prints no answer text, evidence excerpt or recommendation in any language', async () => {
    await seedJanuaryAnswers(db.prisma, world);
    await seedMonthGrantScan(db.prisma, world);
    clock.set(AFTER_FINAL);
    for (const language of ['en', 'uk', 'ru'] as const) {
      const bytes = await januaryPdf(language);
      expect(textOf(bytes)).not.toContain('CANARY');
      expect(bytes.toString('latin1')).not.toContain(CANARY);
    }
  });

  it('labels the headline window and the monthly observation, and lists what was asked', async () => {
    await seedJanuaryAnswers(db.prisma, world);
    clock.set(AFTER_FINAL);
    const data = await januaryData();
    // the dashboard's window as of the month's end: it reaches the site's slot week if the slot
    // came before the month ended (the month ends on Wednesday of 2027-W06)
    const dueWeek = latestWeeklySlot(world.siteId, JANUARY.end).periodKey;
    const window = { fromWeek: rollingWeekKeys(dueWeek)[0], toWeek: dueWeek };
    expect(data.headline.window).toEqual(window);
    const endingOn = dueWeek === '2027-W06' ? JANUARY.end : at('2027-02-07T00:00:00Z');
    expect(data.headline.endingOn).toEqual(endingOn);
    // every trend week overlapping the month, up to the window's last week
    const trendWeeks = ['2027-W02', '2027-W03', '2027-W04', '2027-W05', '2027-W06'];
    expect(data.headline.weeklyPoints.map((point) => point.periodKey)).toEqual(
      trendWeeks.slice(0, trendWeeks.indexOf(dueWeek) + 1),
    );
    expect(data.monthly).toEqual([
      { engine: 'claude', searchMode: 'web-search', share: 1, mentioned: 2, answered: 2 },
    ]);
    expect(data.questions).toEqual({
      texts: ['Best dentist in Kyiv?', 'Teeth whitening price in Kyiv?'],
      total: 2,
    });
    // two questions, ChatGPT and Perplexity, in each answered week of the window
    const answeredWeeks = rollingWeekKeys(dueWeek).filter((week) => week <= '2027-W05').length;
    expect(data.competitors).toEqual([
      { name: 'Rival Dental Studio', answers: answeredWeeks * 2 * 2 },
    ]);
    const text = textOf(await januaryPdf());
    expect(text).toContain(
      `4 ISO weeks ending ${endingOn.toISOString().slice(0, 10)} (${window.fromWeek} – ${window.toWeek})`,
    );
    expect(text).toContain('single observation, month from 2027-01-10');
    expect(text).toContain('Model knowledge, no web search');
    expect(text).toContain('Names are matched against your current site profile.');
  });

  it('keeps 10 competitors, 20 cited domains and 50 questions of a month with more', async () => {
    const siteIds = { id: world.siteId, accountId: world.accountId };
    const questions = [];
    for (let index = 0; index < 60; index += 1) {
      const number = String(index).padStart(2, '0');
      questions.push(await seedQuestion(db.prisma, { site: siteIds, text: `Question ${number}?` }));
    }
    const run = await seedRun(db.prisma, { site: siteIds, periodKey: '2027-W04' });
    for (const [index, question] of questions.entries()) {
      const domain = `directory-${index % 25}.example.com`;
      await seedResult(db.prisma, {
        run,
        question,
        engine: 'chatgpt',
        mentioned: false,
        rawText: `${CANARY} ${index}`,
        competitors: [{ name: `Rival Clinic ${index % 12}`, source: 'extracted', domain: null }],
        citations: [{ url: `https://${domain}/page`, title: 'Directory', domain }],
        sourceDomains: [domain],
      });
    }
    clock.set(AFTER_FINAL);
    const data = await januaryData();
    expect([COMPETITORS_MAX, CITED_DOMAINS_MAX, QUESTIONS_MAX]).toEqual([10, 20, 50]);
    expect(data.competitors).toHaveLength(10);
    expect(data.citedDomains).toHaveLength(20);
    expect(data.questions.texts).toHaveLength(50);
    expect(data.questions.total).toBe(60);
    expect(data.questions.texts[49]).toBe('Question 49?');
    expect(textOf(await januaryPdf())).toContain('and 10 more');
  });

  it('summarises a finished grant scan with counts and rule titles, never its excerpts', async () => {
    const { scanId } = await seedMonthGrantScan(db.prisma, world);
    clock.set(AFTER_FINAL);
    const data = await januaryData();
    expect(data.grantScan).toMatchObject({
      status: 'finished',
      scanId,
      reportPath: `/scans/${scanId}`,
      partialReason: null,
      requestLimit: 100,
      isVoid: false,
      issues: {
        total: 3,
        bySeverity: { Critical: 0, High: 2, Medium: 0, Low: 1 },
        topRuleIds: ['SEO-TECH-015', 'NO-SUCH-RULE'],
      },
    });
    const text = textOf(await januaryPdf());
    expect(text).toContain(
      'Subscription monthly scan: up to 100 assistant requests, 1 search each',
    );
    expect(text).toContain('Finished.');
  });

  for (const scanStatus of ['Failed', 'Cancelled'] as const) {
    it(`reads a ${scanStatus} grant scan as failed and prints no issue counts`, async () => {
      const { scanId } = await seedMonthGrantScan(db.prisma, world, { scanStatus });
      clock.set(AFTER_FINAL);
      const data = await januaryData();
      expect(data.grantScan).toMatchObject({
        status: 'failed',
        scanId,
        reportPath: `/scans/${scanId}`,
        partialReason: null,
        finishedAt: null,
        issues: null,
      });
      const text = textOf(await januaryPdf());
      expect(text).toContain('The scan could not read the site this month; see the scan report.');
      expect(text).not.toContain('Findings:');
      expect(text).not.toContain('Most important problems');
    });
  }

  it('says "monthly cost limit reached" only for a budget stop', async () => {
    await seedMonthGrantScan(db.prisma, world, { scanStatus: 'Partial', stop: 'budget' });
    clock.set(AFTER_FINAL);
    expect((await januaryData()).grantScan?.partialReason).toBe('budget');
    expect(textOf(await januaryPdf())).toContain('Partial: monthly cost limit reached.');
  });

  it('reads a paused or safeguard stop as a Partial with no reason and no promised retry', async () => {
    await seedMonthGrantScan(db.prisma, world, { scanStatus: 'Partial', stop: 'safeguard' });
    clock.set(AFTER_FINAL);
    expect((await januaryData()).grantScan?.partialReason).toBeNull();
    const text = textOf(await januaryPdf());
    expect(text).toContain('Partial: some checks did not run.');
    expect(text).not.toContain('monthly cost limit');
    expect(text).not.toMatch(/retry|try again/i);
  });

  it('caps the grant request label at the operator limit', async () => {
    await seedMonthGrantScan(db.prisma, world, { plan: 'Basic', aiRequestLimit: 100 });
    clock.set(AFTER_FINAL);
    const site = await db.prisma.monitoredSite.findUniqueOrThrow({ where: { id: world.siteId } });
    const month = await findFinishedMonth(db.prisma, site, JANUARY.key, clock.now());
    if (month === null) throw new Error('January is not a finished month');
    const data = await buildMonthlyReportData(
      { prisma: db.prisma, now: clock.now, graceDays: 7, operatorAiRequestLimit: 30 },
      site,
      month,
    );
    expect(data.grantScan?.requestLimit).toBe(30);
  });

  it('writes nothing to the database while it builds a report', async () => {
    await seedJanuaryAnswers(db.prisma, world);
    clock.set(AFTER_FINAL);
    const before = await db.prisma.actionItem.findMany({ orderBy: { id: 'asc' } });
    await januaryPdf();
    expect(await db.prisma.actionItem.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });
});
