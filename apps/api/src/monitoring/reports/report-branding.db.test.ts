// The Agency brand on the monthly PDF (D-C71, D-C75): a month with a grant follows the grant's
// white-label flag, a month without one the tier it was opened with, and only with the account's
// branding switched on; Pro gets the plain FluxRadar PDF even with branding enabled.

import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { buildMonitoringApp, type SignedInUser } from '../../test-utils/monitoring-app.ts';
import { extractPdfPages } from '../../test-utils/pdf-text.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { AFTER_FINAL, JANUARY, seedMonthGrantScan, seedSignedInOwner } from './test-support.ts';

const pdfPath = (siteId: string) => `/monitoring/sites/${siteId}/reports/${JANUARY.key}.pdf`;
const listPath = (siteId: string) => `/monitoring/sites/${siteId}/reports`;
const textOf = (body: Buffer): string => extractPdfPages(body).join('\n').replaceAll(/\s+/g, ' ');

describeDb('the branded monthly report', () => {
  let db: TestDb;
  let app: Express;

  beforeEach(async () => {
    db = await createTestDb();
    app = buildMonitoringApp(db.prisma, { now: () => AFTER_FINAL });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const owner = (email: string, tier: 'Monitor' | 'Pro' | 'Agency') =>
    seedSignedInOwner(app, db.prisma, email, tier);
  const getPdf = (user: SignedInUser, path: string) =>
    request(app).get(path).set('Cookie', user.cookie).buffer(true);

  async function enableBranding(accountId: string): Promise<void> {
    await db.prisma.reportBranding.create({
      data: {
        accountId,
        enabled: true,
        displayName: 'Northwind Partners',
        contactLine: 'hello@northwind.test',
      },
    });
  }

  it('brands an Agency month and leaves the product name out of the file', async () => {
    const { user, world } = await owner('agency@example.com', 'Agency');
    await enableBranding(user.accountId);
    const response = await getPdf(user, pdfPath(world.siteId));
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="report-agency.example.com-sm-2027-01-10-en.pdf"',
    );
    const text = textOf(response.body);
    expect(text).toContain('Northwind Partners');
    expect(text).toContain('hello@northwind.test');
    expect(text).not.toContain('FluxRadar');
    expect(response.body.toString('latin1')).not.toContain('FluxRadar');
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.body.data.items[0].branded).toBe(true);
  });

  it('gives a Pro month the plain FluxRadar PDF even with branding enabled', async () => {
    const { user, world } = await owner('pro@example.com', 'Pro');
    await enableBranding(user.accountId);
    const response = await getPdf(user, pdfPath(world.siteId));
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="fluxradar-pro.example.com-sm-2027-01-10-en.pdf"',
    );
    const text = textOf(response.body);
    expect(text).toContain('FluxRadar');
    expect(text).not.toContain('Northwind Partners');
    const list = await request(app).get(listPath(world.siteId)).set('Cookie', user.cookie);
    expect(list.body.data.items[0].branded).toBe(false);
  });

  it('gives an Agency month the plain PDF while branding is switched off', async () => {
    const { user, world } = await owner('agency@example.com', 'Agency');
    await enableBranding(user.accountId);
    await db.prisma.reportBranding.update({
      where: { accountId: user.accountId },
      data: { enabled: false },
    });
    const response = await getPdf(user, pdfPath(world.siteId));
    expect(response.headers['content-disposition']).toContain('filename="fluxradar-');
    expect(textOf(response.body)).not.toContain('Northwind Partners');
  });

  it('follows the grant when it disagrees with the tier the month was opened with', async () => {
    const agency = await owner('agency-grant@example.com', 'Agency');
    await enableBranding(agency.user.accountId);
    await seedMonthGrantScan(db.prisma, agency.world, { whiteLabel: false });
    const plain = await getPdf(agency.user, pdfPath(agency.world.siteId));
    expect(plain.status).toBe(200);
    expect(plain.headers['content-disposition']).toContain('filename="fluxradar-');
    expect(textOf(plain.body)).not.toContain('Northwind Partners');
    const agencyList = await request(app)
      .get(listPath(agency.world.siteId))
      .set('Cookie', agency.user.cookie);
    expect(agencyList.body.data.items[0].branded).toBe(false);

    const pro = await owner('pro-grant@example.com', 'Pro');
    await enableBranding(pro.user.accountId);
    await seedMonthGrantScan(db.prisma, pro.world, { whiteLabel: true });
    const branded = await getPdf(pro.user, pdfPath(pro.world.siteId));
    expect(branded.headers['content-disposition']).toContain('filename="report-');
    expect(textOf(branded.body)).toContain('Northwind Partners');
  });
});
