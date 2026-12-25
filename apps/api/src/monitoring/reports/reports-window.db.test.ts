// What the monthly report list and PDF say about time, kept evidence and a scan that is gone:
// the display zone (Interface H), the evidence window of a paused site (D-C75b, 8b carry-over 1),
// and a deleted grant scan (carry-over 6).

import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { monthlyReportsResponseSchema } from '@fluxradar/contracts';

import { buildMonitoringApp } from '../../test-utils/monitoring-app.ts';
import { extractPdfPages } from '../../test-utils/pdf-text.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedQuestion, seedRun } from '../dashboard/test-support.ts';
import {
  AFTER_FINAL,
  JANUARY,
  seedAnsweredWeek,
  seedJanuaryAnswers,
  seedMonthGrantScan,
  seedSignedInOwner,
} from './test-support.ts';

const listPath = (siteId: string) => `/monitoring/sites/${siteId}/reports`;
const pdfPath = (siteId: string) => `${listPath(siteId)}/${JANUARY.key}.pdf`;

describeDb('the monthly report list: zone, kept evidence and removed scans', () => {
  let db: TestDb;
  let app: Express;

  beforeEach(async () => {
    db = await createTestDb();
    app = buildMonitoringApp(db.prisma, { now: () => AFTER_FINAL });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function list(email: string) {
    const { user, world } = await seedSignedInOwner(app, db.prisma, email);
    return { user, world };
  }

  /** What retention's scan deletion leaves behind: the grant row, its link to the scan cleared. */
  async function dropScan(grantId: string): Promise<void> {
    await db.prisma.monthlyScanGrant.update({ where: { id: grantId }, data: { scanId: null } });
  }

  const read = async (cookie: string, siteId: string) => {
    const response = await request(app).get(listPath(siteId)).set('Cookie', cookie);
    expect(response.status).toBe(200);
    return monthlyReportsResponseSchema.parse(response.body.data);
  };

  it('states the account display zone: UTC until one is chosen, then the chosen one', async () => {
    const { user, world } = await list('owner@example.com');
    expect((await read(user.cookie, world.siteId)).displayTimeZone).toBe('UTC');
    await db.prisma.monitoringSettings.create({
      data: {
        accountId: user.accountId,
        timezone: 'Europe/Kyiv',
        unsubscribeToken: 'u'.repeat(43),
      },
    });
    expect((await read(user.cookie, world.siteId)).displayTimeZone).toBe('Europe/Kyiv');
  });

  it('reads the zone of the account that asks, never another account’s', async () => {
    const owner = await list('owner@example.com');
    const other = await list('other@example.com');
    await db.prisma.monitoringSettings.create({
      data: {
        accountId: other.user.accountId,
        timezone: 'Asia/Tokyo',
        unsubscribeToken: 'v'.repeat(43),
      },
    });
    expect((await read(owner.user.cookie, owner.world.siteId)).displayTimeZone).toBe('UTC');
  });

  // January's own window starts 2026-12-14 and is kept. A paused site's last finished week is
  // far older, and the report reads the windows that end on that week.
  it('skips a month, and refuses its PDF, when the paused site’s last finished week is out of retention', async () => {
    const { user, world } = await list('owner@example.com');
    const site = { id: world.siteId, accountId: world.accountId };
    await seedQuestion(db.prisma, { site, text: 'Best dentist in Kyiv?' });
    await seedRun(db.prisma, { site, periodKey: '2026-W05' });
    expect((await read(user.cookie, world.siteId)).items).toEqual([]);
    const pdf = await request(app).get(pdfPath(world.siteId)).set('Cookie', user.cookie);
    expect(pdf.status).toBe(404);
  });

  it('still lists the month when the site’s last finished week is recent', async () => {
    const { user, world } = await list('owner@example.com');
    const questions = [
      await seedQuestion(db.prisma, {
        site: { id: world.siteId, accountId: world.accountId },
        text: 'Best dentist in Kyiv?',
      }),
    ];
    await seedAnsweredWeek(db.prisma, world, '2027-W05', questions);
    expect((await read(user.cookie, world.siteId)).items.map((item) => item.periodKey)).toEqual([
      JANUARY.key,
    ]);
  });

  it.each(['scan-created', 'completed'] as const)(
    'says the scan report is no longer kept when its scan was deleted and the grant is "%s"',
    async (grantStatus) => {
      const { user, world } = await list('owner@example.com');
      const { grantId } = await seedMonthGrantScan(db.prisma, world, { grantStatus });
      await dropScan(grantId);
      const item = (await read(user.cookie, world.siteId)).items[0];
      expect(item?.grantScan).toMatchObject({
        status: 'removed',
        scanId: null,
        reportPath: null,
      });
    },
  );

  it('says it in the PDF too, in the words of the report', async () => {
    const { user, world } = await list('owner@example.com');
    const { grantId } = await seedMonthGrantScan(db.prisma, world);
    await seedJanuaryAnswers(db.prisma, world);
    await dropScan(grantId);
    const pdf = await request(app)
      .get(pdfPath(world.siteId))
      .set('Cookie', user.cookie)
      .buffer(true);
    expect(pdf.status).toBe(200);
    const text = extractPdfPages(pdf.body).join(' ').replaceAll(/\s+/g, ' ');
    expect(text).toContain('no longer kept');
  });

  it('keeps saying "no scan" for a grant that never made one', async () => {
    const { user, world } = await list('owner@example.com');
    const { grantId } = await seedMonthGrantScan(db.prisma, world, { grantStatus: 'granted' });
    await dropScan(grantId);
    const item = (await read(user.cookie, world.siteId)).items[0];
    expect(item?.grantScan?.status).toBe('none');
  });

  it('gives a refunded month’s failed scan no report path', async () => {
    const { user, world } = await list('owner@example.com');
    await seedMonthGrantScan(db.prisma, world, { grantStatus: 'void', scanStatus: 'Failed' });
    const item = (await read(user.cookie, world.siteId)).items[0];
    expect(item).toMatchObject({
      unavailableReason: 'void',
      grantScan: { status: 'failed', reportPath: null },
    });
  });
});
