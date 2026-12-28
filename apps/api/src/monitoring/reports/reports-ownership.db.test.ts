// The monthly report routes end to end: who may read which month, what the list says about each
// month (Interface H), the PDF's refusals and its rate limits. Branding: report-branding.db.test.ts.

import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { monthlyReportsResponseSchema } from '@fluxradar/contracts';

import { buildMonitoringApp, type SignedInUser } from '../../test-utils/monitoring-app.ts';
import { extractPdfPages } from '../../test-utils/pdf-text.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { REPORT_LIST_LIMITS, REPORT_PDF_LIMITS } from './routes.ts';
import {
  AFTER_FINAL,
  BEFORE_FINAL,
  CANARY,
  JANUARY,
  seedJanuaryAnswers,
  seedMonthGrantScan,
  seedSignedInOwner,
} from './test-support.ts';

type Tier = 'Monitor' | 'Pro' | 'Agency';

const pdfPath = (siteId: string, file = `${JANUARY.key}.pdf`) =>
  `/monitoring/sites/${siteId}/reports/${file}`;
const listPath = (siteId: string) => `/monitoring/sites/${siteId}/reports`;

const textOf = (body: Buffer): string => extractPdfPages(body).join('\n').replaceAll(/\s+/g, ' ');

describe('the report rate limits', () => {
  it('allows 600 list reads per account and 1200 per IP in 10 minutes', () => {
    expect(REPORT_LIST_LIMITS).toEqual({ account: 600, ip: 1200, windowMs: 600_000 });
  });

  it('allows 20 PDFs per account and 60 per IP in an hour', () => {
    expect(REPORT_PDF_LIMITS).toEqual({ account: 20, ip: 60, windowMs: 3_600_000 });
  });
});

describeDb('monthly report routes', () => {
  let db: TestDb;
  let now: Date;
  let app: Express;

  beforeEach(async () => {
    db = await createTestDb();
    now = AFTER_FINAL;
    app = buildMonitoringApp(db.prisma, { now: () => now });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const owner = (email: string, tier: Tier = 'Pro') =>
    seedSignedInOwner(app, db.prisma, email, tier);

  const getPdf = (user: SignedInUser, path: string) =>
    request(app).get(path).set('Cookie', user.cookie).buffer(true);

  it('needs a session', async () => {
    const { world } = await owner('owner@example.com');
    expect((await request(app).get(listPath(world.siteId))).status).toBe(401);
    expect((await request(app).get(pdfPath(world.siteId))).status).toBe(401);
  });

  it('lists a finished month with its grant scan, final date and availability', async () => {
    const { user, world } = await owner('owner@example.com');
    const { scanId } = await seedMonthGrantScan(db.prisma, world);
    const response = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(response.status).toBe(200);
    const body = monthlyReportsResponseSchema.parse(response.body.data);
    expect(body.report).toBe('pdf');
    expect(body.firstReportDate).toBeNull();
    expect(body.items).toEqual([
      {
        periodKey: 'sm-2027-01-10',
        from: '2027-01-10T12:00:00.000Z',
        to: '2027-02-10T11:59:59.999Z',
        finalAt: '2027-02-17T11:59:59.999Z',
        available: true,
        unavailableReason: null,
        branded: false,
        grantScan: {
          status: 'finished',
          plan: 'Complete',
          scanId,
          reportPath: `/scans/${scanId}`,
          partialReason: null,
          requestLimit: 100,
        },
      },
    ]);
  });

  it('says when the first report will be final before any month has ended', async () => {
    now = new Date('2027-01-20T10:00:00Z');
    const { user, world } = await owner('owner@example.com');
    const response = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(response.status).toBe(200);
    expect(response.body.data.items).toEqual([]);
    expect(response.body.data.firstReportDate).toBe('2027-02-17T11:59:59.999Z');
    expect(response.body.data.site).not.toHaveProperty('paused');
  });

  it('promises no first report for a paused site, whose months are outside what is kept', async () => {
    now = new Date('2027-01-20T10:00:00Z');
    const { user, world } = await owner('owner@example.com');
    await db.prisma.monitoredSite.update({
      where: { id: world.siteId },
      data: { status: 'paused', pausedAt: now, pausedReason: 'user' },
    });
    const response = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(response.status).toBe(200);
    expect(response.body.data.items).toEqual([]);
    expect(response.body.data.firstReportDate).toBeNull();
    expect(response.body.data.site.paused).toBe(true);
  });

  it('downloads a final month as a PDF that is never stored', async () => {
    const { user, world } = await owner('owner@example.com');
    await seedJanuaryAnswers(db.prisma, world);
    const response = await getPdf(user, `${pdfPath(world.siteId)}?language=uk`);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="fluxradar-owner.example.com-sm-2027-01-10-uk.pdf"',
    );
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(textOf(response.body)).not.toContain(CANARY);
  });

  it('answers 409 REPORT_NOT_FINAL while the month is being finalised, and lists why', async () => {
    now = BEFORE_FINAL;
    const { user, world } = await owner('owner@example.com');
    const pdf = await getPdf(user, pdfPath(world.siteId));
    expect(pdf.status).toBe(409);
    expect(pdf.body.error.code).toBe('REPORT_NOT_FINAL');
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.body.data.items[0]).toMatchObject({
      available: false,
      unavailableReason: 'not-final',
      finalAt: '2027-02-17T11:59:59.999Z',
    });
  });

  it('answers 403 REPORT_NOT_IN_PLAN for a Monitor month, which still lists its grant scan', async () => {
    const { user, world } = await owner('owner@example.com', 'Monitor');
    const { scanId } = await seedMonthGrantScan(db.prisma, world, { plan: 'Basic' });
    const pdf = await getPdf(user, pdfPath(world.siteId));
    expect(pdf.status).toBe(403);
    expect(pdf.body.error.code).toBe('REPORT_NOT_IN_PLAN');
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.body.data.report).toBe('none');
    expect(list.body.data.items[0]).toMatchObject({
      available: false,
      unavailableReason: 'not-in-plan',
      grantScan: { scanId, reportPath: `/scans/${scanId}`, plan: 'Basic', requestLimit: 50 },
    });
  });

  it('keeps the PDF of a month bought on Pro after a downgrade to Monitor', async () => {
    const { user, world } = await owner('owner@example.com', 'Pro');
    await db.prisma.subscription.update({
      where: { id: world.subscriptionId },
      data: { tier: 'Monitor' },
    });
    expect((await getPdf(user, pdfPath(world.siteId))).status).toBe(200);
  });

  it('answers 403 REPORT_VOID for a refunded month and links no scan report', async () => {
    const { user, world } = await owner('owner@example.com');
    await seedMonthGrantScan(db.prisma, world, { grantStatus: 'void' });
    const pdf = await getPdf(user, pdfPath(world.siteId));
    expect(pdf.status).toBe(403);
    expect(pdf.body.error.code).toBe('REPORT_VOID');
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.body.data.items[0]).toMatchObject({
      available: false,
      unavailableReason: 'void',
      grantScan: { reportPath: null },
    });
  });

  it('answers 404 for a foreign site, a removed site, an unknown month and a bad file name', async () => {
    const { user, world } = await owner('owner@example.com');
    const intruder = await owner('intruder@example.com');
    for (const path of [listPath(world.siteId), pdfPath(world.siteId)]) {
      expect((await getPdf(intruder.user, path)).status).toBe(404);
    }
    expect((await getPdf(user, pdfPath(world.siteId, 'sm-2026-12-10.pdf'))).status).toBe(404);
    expect((await getPdf(user, pdfPath(world.siteId, 'sm-2027-01-10.txt'))).status).toBe(404);
    expect((await getPdf(user, pdfPath(world.siteId, '..%2Fsecret.pdf'))).status).toBe(404);
    await db.prisma.monitoredSite.update({
      where: { id: world.siteId },
      data: { status: 'removed' },
    });
    expect((await getPdf(user, listPath(world.siteId))).status).toBe(404);
    expect((await getPdf(user, pdfPath(world.siteId))).status).toBe(404);
  });

  it('lists a failed grant scan as failed with its scan link', async () => {
    const { user, world } = await owner('owner@example.com');
    const { scanId } = await seedMonthGrantScan(db.prisma, world, { scanStatus: 'Failed' });
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(monthlyReportsResponseSchema.parse(list.body.data).items[0]?.grantScan).toEqual({
      status: 'failed',
      plan: 'Complete',
      scanId,
      reportPath: `/scans/${scanId}`,
      partialReason: null,
      requestLimit: 100,
    });
  });

  it("lists a void month's cancelled scan as none, with no scan to link to", async () => {
    const { user, world } = await owner('owner@example.com');
    await seedMonthGrantScan(db.prisma, world, { grantStatus: 'void', scanStatus: 'Cancelled' });
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(monthlyReportsResponseSchema.parse(list.body.data).items[0]).toMatchObject({
      unavailableReason: 'void',
      grantScan: { status: 'none', scanId: null, reportPath: null, partialReason: null },
    });
  });

  // January's evidence window starts on Monday 2026-12-14 (three weeks before the ISO week of
  // 2027-01-10), and retention keeps evidence 365 days: January is listed until 2027-12-14.
  it('lists and serves a month while retention still keeps its whole evidence window', async () => {
    now = new Date('2027-12-13T23:00:00Z');
    const { user, world } = await owner('owner@example.com');
    await seedJanuaryAnswers(db.prisma, world);
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.body.data.items.map((item: { periodKey: string }) => item.periodKey)).toEqual([
      JANUARY.key,
    ]);
    expect((await getPdf(user, pdfPath(world.siteId))).status).toBe(200);
  });

  it('neither lists nor serves a month whose evidence window retention has started to clear', async () => {
    now = new Date('2027-12-14T01:00:00Z');
    const { user, world } = await owner('owner@example.com');
    await seedJanuaryAnswers(db.prisma, world);
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toEqual([]);
    const pdf = await getPdf(user, pdfPath(world.siteId));
    expect(pdf.status).toBe(404);
  });

  it('reads a month after the subscription has ended', async () => {
    now = new Date('2027-04-01T09:00:00Z');
    const { user, world } = await owner('owner@example.com');
    await db.prisma.subscription.update({
      where: { id: world.subscriptionId },
      data: { status: 'canceled', accountActiveKey: null },
    });
    expect((await getPdf(user, pdfPath(world.siteId))).status).toBe(200);
  });

  it('refuses the 21st PDF request of an account within the hour', async () => {
    now = BEFORE_FINAL;
    const { user, world } = await owner('owner@example.com');
    for (let index = 0; index < 20; index += 1) {
      expect((await getPdf(user, pdfPath(world.siteId))).status).toBe(409);
    }
    const refused = await getPdf(user, pdfPath(world.siteId));
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
  });
});
