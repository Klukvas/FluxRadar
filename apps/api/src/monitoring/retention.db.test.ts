import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deleteAccountData, purgeExpiredScans } from '../data-retention.ts';
import { seedGrant, seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../test-utils/test-db.ts';
import { MONITORING_RETENTION_DAYS, purgeMonitoringData } from './retention.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-06-01T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

describe('monitoring retention', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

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

  async function seedAnswer(
    ids: { accountId: string; siteId: string },
    createdAt: Date,
  ): Promise<string> {
    const question = await db.prisma.monitoredQuestion.create({
      data: {
        monitoredSiteId: ids.siteId,
        accountId: ids.accountId,
        text: `q ${randomUUID()}`,
        normalizedHash: randomUUID(),
        language: 'en',
        source: 'manual',
      },
    });
    const run = await db.prisma.visibilityRun.create({
      data: {
        monitoredSiteId: ids.siteId,
        accountId: ids.accountId,
        cadence: 'weekly',
        periodKey: randomUUID(),
        billingPeriodStart: createdAt,
        scheduledFor: createdAt,
      },
    });
    const answer = await db.prisma.visibilityAnswer.create({
      data: {
        runId: run.id,
        questionId: question.id,
        accountId: ids.accountId,
        engine: 'chatgpt',
        provider: 'openai',
        modelId: 'gpt-6-luna',
        status: 'answered',
        rawText: 'the full answer text',
        answerHash: 'hash',
        citationsJson: '[{"url":"https://a.example"}]',
        competitorsJson: '["x"]',
        sourceDomainsJson: '["a.example"]',
        brandMentioned: true,
        position: 2,
        costMicroUsd: 1234,
        askedAt: createdAt,
        createdAt,
      },
    });
    return answer.id;
  }

  describe('grant scans', () => {
    it('keeps a monthly grant scan well past the 30 days a Basic scan lives, and not forever', async () => {
      const { account, subscription, site } = await subscriber();
      const plain = await seedScan(db.prisma, {
        account,
        status: 'Completed',
        plan: 'Basic',
        withPurchase: false,
      });
      const granted = await seedScan(db.prisma, {
        account,
        status: 'Completed',
        plan: 'Basic',
        withPurchase: false,
      });
      await seedGrant(db.prisma, {
        accountId: account.accountId,
        monitoredSiteId: site.id,
        subscriptionId: subscription.id,
        scanId: granted.scan.id,
      });
      const aged = (days: number) =>
        db.prisma.scan.updateMany({
          where: { id: { in: [plain.scan.id, granted.scan.id] } },
          data: { createdAt: daysAgo(days) },
        });

      await aged(100);
      await purgeExpiredScans(db.prisma, NOW, null);
      expect(await db.prisma.scan.count({ where: { id: plain.scan.id } })).toBe(0);
      expect(await db.prisma.scan.count({ where: { id: granted.scan.id } })).toBe(1);

      await aged(MONITORING_RETENTION_DAYS.grantScan + 1);
      await purgeExpiredScans(db.prisma, NOW, null);
      expect(await db.prisma.scan.count({ where: { id: granted.scan.id } })).toBe(0);
    });
  });

  describe('purgeMonitoringData', () => {
    it('empties old answer text and derived JSON but keeps the numbers', async () => {
      const { account, site } = await subscriber();
      const ids = { accountId: account.accountId, siteId: site.id };
      const old = await seedAnswer(ids, daysAgo(MONITORING_RETENTION_DAYS.answerText + 1));
      const recent = await seedAnswer(ids, daysAgo(10));

      const result = await purgeMonitoringData(db.prisma, NOW);

      expect(result.clearedAnswerCount).toBe(1);
      expect(
        await db.prisma.visibilityAnswer.findUniqueOrThrow({ where: { id: old } }),
      ).toMatchObject({
        rawText: null,
        citationsJson: null,
        competitorsJson: null,
        sourceDomainsJson: null,
        brandMentioned: true,
        position: 2,
        costMicroUsd: 1234,
      });
      expect(
        await db.prisma.visibilityAnswer.findUniqueOrThrow({ where: { id: recent } }),
      ).toMatchObject({ rawText: 'the full answer text' });
    });

    it('deletes finished queue rows after 30 days and never a pending or running one', async () => {
      const make = (status: string, finishedAt: Date | null) =>
        db.prisma.monitoringJob.create({
          data: { kind: 'visibility', dedupKey: randomUUID(), status, finishedAt },
        });
      await make('done', daysAgo(31));
      await make('failed', daysAgo(31));
      await make('done', daysAgo(5));
      const pending = await make('pending', null);
      const running = await make('running', null);

      const result = await purgeMonitoringData(db.prisma, NOW);

      expect(result.deletedJobCount).toBe(2);
      const remaining = await db.prisma.monitoringJob.findMany({ select: { id: true } });
      expect(remaining.map((job) => job.id)).toEqual(
        expect.arrayContaining([pending.id, running.id]),
      );
      expect(remaining).toHaveLength(3);
    });

    it('deletes delivered notifications after 90 days, monitoring e-mail only', async () => {
      const { account } = await subscriber();
      const link = await db.prisma.telegramLink.create({ data: { accountId: account.accountId } });
      await db.prisma.telegramNotification.createMany({
        data: [
          {
            accountId: account.accountId,
            telegramLinkId: link.id,
            eventKey: 'old',
            kind: 'alert',
            status: 'sent',
            sentAt: daysAgo(91),
          },
          {
            accountId: account.accountId,
            telegramLinkId: link.id,
            eventKey: 'new',
            kind: 'alert',
            status: 'sent',
            sentAt: daysAgo(5),
          },
          {
            accountId: account.accountId,
            telegramLinkId: link.id,
            eventKey: 'queued',
            kind: 'alert',
            status: 'pending',
          },
        ],
      });
      await db.prisma.emailNotification.createMany({
        data: [
          {
            accountId: account.accountId,
            eventKey: 'm-old',
            kind: 'monitoring-alert',
            status: 'sent',
            sentAt: daysAgo(91),
          },
          {
            accountId: account.accountId,
            eventKey: 'o-old',
            kind: 'purchase-access',
            status: 'sent',
            sentAt: daysAgo(91),
          },
          {
            accountId: account.accountId,
            eventKey: 'm-failed-old',
            kind: 'monitoring-digest',
            status: 'failed',
            lastError: 'attempts-exhausted',
            createdAt: daysAgo(91),
          },
          {
            accountId: account.accountId,
            eventKey: 'm-skipped-old',
            kind: 'monitoring-alert',
            status: 'skipped',
            lastError: 'unsubscribed',
            createdAt: daysAgo(91),
          },
          {
            accountId: account.accountId,
            eventKey: 'm-failed-recent',
            kind: 'monitoring-alert',
            status: 'failed',
            createdAt: daysAgo(89),
          },
          {
            accountId: account.accountId,
            eventKey: 'm-pending-old',
            kind: 'monitoring-alert',
            status: 'pending',
            createdAt: daysAgo(91),
          },
          {
            accountId: account.accountId,
            eventKey: 'o-failed-old',
            kind: 'purchase-access',
            status: 'failed',
            createdAt: daysAgo(91),
          },
        ],
      });

      const result = await purgeMonitoringData(db.prisma, NOW);

      // Telegram: 1; e-mail: the sent, the failed and the skipped monitoring rows past 90 days.
      expect(result.deletedNotificationCount).toBe(4);
      expect(
        (await db.prisma.telegramNotification.findMany()).map((row) => row.eventKey).sort(),
      ).toEqual(['new', 'queued']);
      expect(
        (await db.prisma.emailNotification.findMany()).map((row) => row.eventKey).sort(),
      ).toEqual(['m-failed-recent', 'm-pending-old', 'o-failed-old', 'o-old']);
    });

    it('deletes failed and skipped Telegram rows 90 days after they were written', async () => {
      const { account } = await subscriber();
      const link = await db.prisma.telegramLink.create({ data: { accountId: account.accountId } });
      const row = (eventKey: string, status: string, ageDays: number) => ({
        accountId: account.accountId,
        telegramLinkId: link.id,
        eventKey,
        kind: 'telegram-digest',
        status,
        createdAt: daysAgo(ageDays),
      });
      await db.prisma.telegramNotification.createMany({
        data: [
          { ...row('skipped-old', 'skipped', 91), lastError: 'disabled' },
          { ...row('failed-old', 'failed', 91), lastError: 'attempts-exhausted' },
          row('skipped-recent', 'skipped', 89),
          row('failed-recent', 'failed', 89),
          row('pending-old', 'pending', 91),
        ],
      });

      const result = await purgeMonitoringData(db.prisma, NOW);

      expect(result.deletedNotificationCount).toBe(2);
      expect(
        (await db.prisma.telegramNotification.findMany()).map((left) => left.eventKey).sort(),
      ).toEqual(['failed-recent', 'pending-old', 'skipped-recent']);
    });

    it('never deletes the site of an active subscriber, however old', async () => {
      const { account, site } = await subscriber();
      await db.prisma.monitoredSite.update({
        where: { id: site.id },
        data: { activatedAt: daysAgo(900), createdAt: daysAgo(900) },
      });
      const result = await purgeMonitoringData(db.prisma, NOW);
      expect(result.deletedSiteCount).toBe(0);
      expect(await db.prisma.monitoredSite.count({ where: { accountId: account.accountId } })).toBe(
        1,
      );
    });

    it('deletes a removed site after a year and keeps a recently removed one', async () => {
      const { account, subscription } = await subscriber();
      const second = await db.prisma.siteProfile.create({
        data: {
          accountId: account.accountId,
          name: 'Second',
          domain: 'https://second.example.com',
        },
      });
      const third = await db.prisma.siteProfile.create({
        data: { accountId: account.accountId, name: 'Third', domain: 'https://third.example.com' },
      });
      await db.prisma.monitoredSite.create({
        data: {
          accountId: account.accountId,
          subscriptionId: subscription.id,
          siteProfileId: second.id,
          domain: 'https://second.example.com',
          status: 'removed',
          removedAt: daysAgo(400),
          marketLanguage: 'en',
          activatedAt: daysAgo(500),
        },
      });
      await db.prisma.monitoredSite.create({
        data: {
          accountId: account.accountId,
          subscriptionId: subscription.id,
          siteProfileId: third.id,
          domain: 'https://third.example.com',
          status: 'removed',
          removedAt: daysAgo(20),
          marketLanguage: 'en',
          activatedAt: daysAgo(500),
        },
      });

      const result = await purgeMonitoringData(db.prisma, NOW);

      expect(result.deletedSiteCount).toBe(1);
      expect(await db.prisma.monitoredSite.count({ where: { status: 'removed' } })).toBe(1);
    });

    it('deletes an expired snapshot and keeps a live one', async () => {
      const { account } = await subscriber();
      await db.prisma.visibilitySnapshot.createMany({
        data: [
          {
            accountId: account.accountId,
            domain: 'a.example',
            status: 'done',
            ipHash: 'x',
            expiresAt: daysAgo(1),
          },
          {
            accountId: account.accountId,
            domain: 'b.example',
            status: 'done',
            ipHash: 'x',
            expiresAt: new Date(NOW.getTime() + DAY_MS),
          },
        ],
      });
      const result = await purgeMonitoringData(db.prisma, NOW);
      expect(result.deletedSnapshotCount).toBe(1);
      expect(await db.prisma.visibilitySnapshot.count()).toBe(1);
    });
  });

  describe('account deletion', () => {
    it.each(['active', 'scheduled_cancel', 'past_due', 'paused', 'incomplete'])(
      'is refused while the subscription is %s, and nothing is erased',
      async (status) => {
        const { account, subscription } = await subscriber();
        await db.prisma.subscription.update({ where: { id: subscription.id }, data: { status } });

        await expect(deleteAccountData(db.prisma, account.accountId, null)).rejects.toMatchObject({
          status: 409,
          code: 'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION',
        });

        expect(await db.prisma.account.count({ where: { id: account.accountId } })).toBe(1);
        expect(await db.prisma.subscription.count({ where: { id: subscription.id } })).toBe(1);
      },
    );

    it('is not blocked by an account that never subscribed', async () => {
      const account = await seedAccountWithProfile(db.prisma);
      expect((await deleteAccountData(db.prisma, account.accountId, null)).deleted).toBe(true);
    });

    it('removes every monitoring row of the account and nothing of another account', async () => {
      const mine = await subscriber();
      const other = await subscriber();
      for (const owner of [mine, other]) {
        await seedAnswer({ accountId: owner.account.accountId, siteId: owner.site.id }, daysAgo(5));
        await db.prisma.monitoringConsent.create({
          data: {
            accountId: owner.account.accountId,
            providersJson: '[]',
            noticeVersion: 'v',
            acceptedAt: NOW,
          },
        });
      }

      // A cancelled subscription no longer bills anyone: deleting may erase it.
      await db.prisma.subscription.update({
        where: { id: mine.subscription.id },
        data: { status: 'canceled' },
      });
      const result = await deleteAccountData(db.prisma, mine.account.accountId, null);

      expect(result.deleted).toBe(true);
      for (const model of [
        db.prisma.subscription,
        db.prisma.monitoredSite,
        db.prisma.visibilityAnswer,
        db.prisma.visibilityRun,
        db.prisma.monitoredQuestion,
        db.prisma.monitoringConsent,
      ] as const) {
        expect(
          await (model as unknown as { count: (args: unknown) => Promise<number> }).count({
            where: { accountId: mine.account.accountId },
          }),
        ).toBe(0);
        expect(
          await (model as unknown as { count: (args: unknown) => Promise<number> }).count({
            where: { accountId: other.account.accountId },
          }),
        ).toBe(1);
      }
    });
  });
});
