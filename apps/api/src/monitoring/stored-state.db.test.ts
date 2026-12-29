// Two things the database itself must keep true: a consent row nobody can read
// is no consent, and a spend counter can never go below zero.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../http/logger.ts';
import { seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../test-utils/test-db.ts';
import { latestMonitoringConsent } from './consent.ts';

describe('stored monitoring state', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  describe('consent rows', () => {
    async function storeConsent(accountId: string, providersJson: string) {
      await db.prisma.monitoringConsent.create({
        data: { accountId, providersJson, noticeVersion: 'notice-1', acceptedAt: new Date() },
      });
    }

    it('reads a well-formed row', async () => {
      const account = await seedAccountWithProfile(db.prisma);
      await storeConsent(account.accountId, '["openai","anthropic"]');
      expect(await latestMonitoringConsent(db.prisma, account.accountId, silentLogger)).toEqual({
        providers: ['openai', 'anthropic'],
        noticeVersion: 'notice-1',
      });
    });

    it.each(['{not json', '{"a":1}', '[1,2]', 'null', ''])(
      'counts %j as no consent, and says so in the log instead of throwing',
      async (providersJson) => {
        const account = await seedAccountWithProfile(db.prisma);
        await storeConsent(account.accountId, providersJson);
        const warn = vi.fn();

        const consent = await latestMonitoringConsent(db.prisma, account.accountId, {
          ...silentLogger,
          warn,
        });

        expect(consent).toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(warn.mock.calls)).not.toContain(providersJson || 'never-empty');
      },
    );
  });

  describe('spend counters', () => {
    async function subscriber() {
      const account = await seedAccountWithProfile(db.prisma);
      const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
      const site = await seedMonitoredSite(db.prisma, {
        accountId: account.accountId,
        siteProfileId: account.siteProfileId,
        subscriptionId: subscription.id,
      });
      return { account, subscription, site };
    }

    it('refuses a negative commitment or cap on a monitoring budget', async () => {
      const { account, subscription } = await subscriber();
      const base = {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: new Date('2027-01-10T12:00:00Z'),
        kind: 'weekly-runs',
      };
      await expect(
        db.prisma.monitoringBudget.create({
          data: { ...base, capMicroUsd: 1000n, committedMicroUsd: -1n },
        }),
      ).rejects.toThrow();
      await expect(
        db.prisma.monitoringBudget.create({ data: { ...base, capMicroUsd: -1n } }),
      ).rejects.toThrow();
      const ok = await db.prisma.monitoringBudget.create({
        data: { ...base, capMicroUsd: 1000n, committedMicroUsd: 0n },
      });
      await expect(
        db.prisma.monitoringBudget.update({
          where: { id: ok.id },
          data: { committedMicroUsd: { decrement: 1n } },
        }),
      ).rejects.toThrow();
    });

    it('refuses a negative commitment on a service budget day', async () => {
      await expect(
        db.prisma.serviceBudgetDay.create({
          data: { day: '2027-01-20', kind: 'all', capMicroUsd: 1000n, committedMicroUsd: -5n },
        }),
      ).rejects.toThrow();
      const ok = await db.prisma.serviceBudgetDay.create({
        data: { day: '2027-01-20', kind: 'all', capMicroUsd: 1000n },
      });
      await expect(
        db.prisma.serviceBudgetDay.update({
          where: { day_kind: { day: ok.day, kind: ok.kind } },
          data: { committedMicroUsd: -1n },
        }),
      ).rejects.toThrow();
    });

    it('refuses a negative commitment or budget on a monthly scan grant', async () => {
      const { account, subscription, site } = await subscriber();
      const base = {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        monitoredSiteId: site.id,
        periodKey: 'sm-2027-01-10',
        billingPeriodStart: new Date('2027-01-10T12:00:00Z'),
        plan: 'Complete',
        aiRequestLimit: 10,
      };
      await expect(
        db.prisma.monthlyScanGrant.create({
          data: { ...base, budgetMicroUsd: 1000n, committedMicroUsd: -1n },
        }),
      ).rejects.toThrow();
      await expect(
        db.prisma.monthlyScanGrant.create({ data: { ...base, budgetMicroUsd: -1n } }),
      ).rejects.toThrow();
    });
  });
});
