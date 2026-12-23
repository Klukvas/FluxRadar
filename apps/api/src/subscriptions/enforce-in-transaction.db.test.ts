// A state change that shrinks the limits pauses what the new limits no longer cover in
// the SAME transaction that writes them, under the account lock: sites first, then the
// questions (D-C28). These tests stop the transaction before it commits (or run the
// sync without its post-commit effects) so a later repair pass cannot be what they see.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CREEM_EVENT_TYPES } from '../billing/creem/events.ts';
import { seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { applySnapshot } from './apply-snapshot.ts';
import { changePlan } from './plan-change.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { handleSubscriptionDispute } from './refunds.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_pro';
const DAY = 86_400_000;
const GRACE_DAYS = 7;

class RolledBack extends Error {}

describe('limits are enforced in the transaction that writes them', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: SUB,
      transactionId: 'txn_pro',
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_pro',
    });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function seedSitesWithQuestions(questionsPerSite: readonly number[]) {
    const row = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    const siteIds: string[] = [];
    let counter = 0;
    for (const [index, count] of questionsPerSite.entries()) {
      const profile = await db.prisma.siteProfile.create({
        data: { accountId, name: `Site ${index}`, domain: `https://site${index}.example.com` },
      });
      const site = await seedMonitoredSite(db.prisma, {
        accountId,
        siteProfileId: profile.id,
        subscriptionId: row.id,
        domain: `https://site${index}.example.com`,
      });
      siteIds.push(site.id);
      for (let question = 0; question < count; question += 1) {
        counter += 1;
        const isPriority = question < 5;
        await db.prisma.monitoredQuestion.create({
          data: {
            monitoredSiteId: site.id,
            accountId,
            text: `Which provider number ${counter} is best?`,
            normalizedHash: `hash-${counter}`,
            language: 'en',
            source: 'custom',
            isPriority,
            priorityRank: isPriority ? question + 1 : 0,
          },
        });
      }
    }
    return siteIds;
  }

  const countedQuestions = () =>
    db.prisma.monitoredQuestion.count({
      where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
    });

  it('a downgrade landing by snapshot leaves new limits, paused sites and fitted questions in one commit, with no enforce left for later', async () => {
    const [first, kept, third] = await seedSitesWithQuestions([10, 30, 10]);
    await changePlan(kit.runtime, accountId, {
      tier: 'Monitor',
      keep: { siteIds: [kept!], questionIds: [] },
    });
    kit.clock.advanceDays(29.5);
    await runDowngradeSweep(kit.runtime);
    kit.clock.advanceDays(1);
    const start = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * DAY));

    // Only the snapshot transaction runs; its effects are not worked off.
    const outcome = await applySnapshot(
      kit.runtime,
      (await kit.runtime.client.getSubscription(SUB))!,
      'test',
    );

    expect(outcome.effects.filter((effect) => effect.kind === 'enforce')).toEqual([]);
    expect(
      await db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } }),
    ).toMatchObject({ tier: 'Monitor', siteLimit: 1, questionLimit: 25 });
    const sites = await db.prisma.monitoredSite.findMany({ where: { accountId } });
    const byId = Object.fromEntries(sites.map((site) => [site.id, site]));
    expect(byId[kept!]?.status).toBe('active');
    expect(byId[first!]).toMatchObject({ status: 'paused', pausedReason: 'downgrade' });
    expect(byId[third!]).toMatchObject({ status: 'paused', pausedReason: 'downgrade' });
    // 30 questions on the kept site do not fit 25: five are paused, plain ones first.
    expect(await countedQuestions()).toBe(25);
    const priorityKept = await db.prisma.monitoredQuestion.count({
      where: { monitoredSiteId: kept!, status: 'active', isPriority: true },
    });
    expect(priorityKept).toBe(5);
  });

  it('a dispute pauses every site and question inside the transaction, before it commits', async () => {
    await seedSitesWithQuestions([10, 10]);

    const seen = await db.prisma
      .$transaction(async (tx) => {
        await handleSubscriptionDispute(
          tx,
          {
            kind: CREEM_EVENT_TYPES.disputeCreated,
            disputeId: 'disp_1',
            orderId: 'ord_txn_pro',
            amount: 7900,
            currency: 'USD',
          },
          kit.clock.now(),
          GRACE_DAYS,
        );
        const sites = await tx.monitoredSite.findMany({ where: { accountId } });
        const activeQuestions = await tx.monitoredQuestion.count({
          where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
        });
        throw Object.assign(new RolledBack(), { sites, activeQuestions });
      })
      .catch((error: unknown) => {
        if (!(error instanceof RolledBack)) throw error;
        return error as RolledBack & {
          sites: { status: string; pausedReason: string | null }[];
          activeQuestions: number;
        };
      });

    expect(seen.sites).toHaveLength(2);
    for (const site of seen.sites) {
      expect(site).toMatchObject({ status: 'paused', pausedReason: 'refunded' });
    }
    expect(seen.activeQuestions).toBe(0);
    // The rollback leaves nothing behind: the pause was part of that one transaction.
    expect(await db.prisma.monitoredSite.count({ where: { accountId, status: 'active' } })).toBe(2);
  });
});
