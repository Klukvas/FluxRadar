import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { API_PACKAGE_ROOT } from '../test-utils/template-db.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../test-utils/test-db.ts';
import { seedGrant, seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';

// BILLING-009: the monitoring migration is expand-only, and the PREVIOUS release
// (which has never heard of these tables) can still delete what it knows about
// while monitoring rows exist. It deletes scans, profiles and accounts with raw
// statements in its own order; none of those may be stopped by a foreign key the
// new tables added.

const MIGRATION = '20261224120000_monitoring_subscription';

describe('BILLING-009 monitoring migration', () => {
  it('only creates tables, indexes and constraints, plus one nullable marker column', () => {
    const sql = readFileSync(
      join(API_PACKAGE_ROOT, 'prisma', 'migrations', MIGRATION, 'migration.sql'),
      'utf8',
    );
    const statementLines = sql
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('--'));
    const alters = statementLines.filter((line) => /^ALTER TABLE/i.test(line));
    // The only ALTERs: constraints on the new tables, and the one nullable,
    // default-less marker column on Scan (a rollback-safe expand step).
    const markerColumn = 'ALTER TABLE "Scan" ADD COLUMN "monitoringGrantKey" TEXT;';
    for (const line of alters) {
      if (line === markerColumn) continue;
      expect(line).toMatch(/ADD CONSTRAINT/i);
    }
    expect(alters.filter((line) => line === markerColumn)).toHaveLength(1);
    expect(statementLines.join('\n')).not.toMatch(/\b(DROP|RENAME|TRUNCATE|DELETE\s+FROM)\b/i);
    expect(sql.match(/CREATE TABLE/gi)?.length).toBe(27);
  });

  describe('with a database', () => {
    let db: TestDb;

    beforeEach(async () => {
      db = await createTestDb();
    });

    afterEach(async () => {
      await db.cleanup();
    });

    it('lets the previous release delete a scan that carries a monthly grant', async () => {
      const account = await seedAccountWithProfile(db.prisma);
      const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
      const site = await seedMonitoredSite(db.prisma, {
        accountId: account.accountId,
        siteProfileId: account.siteProfileId,
        subscriptionId: subscription.id,
      });
      const { scan } = await seedScan(db.prisma, {
        account,
        status: 'Completed',
        plan: 'Basic',
        withPurchase: false,
      });
      const grant = await seedGrant(db.prisma, {
        accountId: account.accountId,
        monitoredSiteId: site.id,
        subscriptionId: subscription.id,
        scanId: scan.id,
      });

      await db.prisma.$transaction(async (tx) => {
        for (const table of ['ExportArtifact', 'Job', 'Issue', 'ScanModule', 'AiResponseRecord']) {
          await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "scanId" = $1`, scan.id);
        }
        await tx.$executeRawUnsafe('DELETE FROM "Scan" WHERE "id" = $1', scan.id);
      });

      expect(await db.prisma.scan.count({ where: { id: scan.id } })).toBe(0);
      // The grant stays, detached; the new release finds it with no scan.
      expect(
        await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grant.id } }),
      ).toMatchObject({ scanId: null });
    });

    it('lets the previous release delete an account that has monitoring rows', async () => {
      const account = await seedAccountWithProfile(db.prisma);
      const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
      const site = await seedMonitoredSite(db.prisma, {
        accountId: account.accountId,
        siteProfileId: account.siteProfileId,
        subscriptionId: subscription.id,
      });
      await db.prisma.monitoringConsent.create({
        data: {
          accountId: account.accountId,
          subscriptionId: subscription.id,
          providersJson: '["openai"]',
          noticeVersion: 'monitoring-processing-notice-v1',
          acceptedAt: new Date(),
        },
      });
      await db.prisma.siteActivation.create({
        data: {
          accountId: account.accountId,
          subscriptionId: subscription.id,
          monitoredSiteId: site.id,
          billingPeriodStart: subscription.currentPeriodStart,
          serviceMonth: 0,
          activatedAt: new Date(),
        },
      });

      // The previous release's order: purchases, profiles, sessions, the account.
      await db.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          'DELETE FROM "Purchase" WHERE "accountId" = $1',
          account.accountId,
        );
        await tx.$executeRawUnsafe(
          'DELETE FROM "SiteProfile" WHERE "accountId" = $1',
          account.accountId,
        );
        await tx.$executeRawUnsafe(
          'DELETE FROM "Session" WHERE "accountId" = $1',
          account.accountId,
        );
        await tx.$executeRawUnsafe('DELETE FROM "Account" WHERE "id" = $1', account.accountId);
      });

      expect(await db.prisma.account.count({ where: { id: account.accountId } })).toBe(0);
      expect(await db.prisma.subscription.count({ where: { accountId: account.accountId } })).toBe(
        0,
      );
      expect(await db.prisma.monitoredSite.count({ where: { accountId: account.accountId } })).toBe(
        0,
      );
      expect(
        await db.prisma.siteActivation.count({ where: { accountId: account.accountId } }),
      ).toBe(0);
      expect(
        await db.prisma.monitoringConsent.count({ where: { accountId: account.accountId } }),
      ).toBe(0);
    });

    it('leaves the schema additive: existing tables keep every column they had', async () => {
      const columns = await db.prisma.$queryRaw<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'Scan' AND table_schema = current_schema()`;
      const names = columns.map((column) => column.column_name);
      expect(names).toEqual(
        expect.arrayContaining(['id', 'purchaseId', 'accountId', 'plan', 'status']),
      );
    });
  });
});
