// Bringing a whole account under smaller limits, as a downgrade does: what does
// not fit is paused and unmarked, never deleted.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { monitoringTiers } from '../config.ts';
import { fitAccountQuestionsToLimits } from './resume.ts';

describe('fitAccountQuestionsToLimits', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  /** A Pro-sized account: three active sites, each with priority and plain questions. */
  async function proAccount(perSite: { readonly priority: number; readonly plain: number }) {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      tier: 'Pro',
    });
    const sites: string[] = [];
    let created = 0;
    for (let siteIndex = 0; siteIndex < 3; siteIndex += 1) {
      const profile =
        siteIndex === 0
          ? { id: account.siteProfileId }
          : await db.prisma.siteProfile.create({
              data: {
                accountId: account.accountId,
                name: `Site ${siteIndex}`,
                domain: `https://site-${siteIndex}.example.com`,
              },
            });
      const site = await seedMonitoredSite(db.prisma, {
        accountId: account.accountId,
        siteProfileId: profile.id,
        subscriptionId: subscription.id,
        domain: `https://site-${siteIndex}.example.com`,
      });
      sites.push(site.id);
      for (let index = 0; index < perSite.priority + perSite.plain; index += 1) {
        created += 1;
        const isPriority = index < perSite.priority;
        await db.prisma.monitoredQuestion.create({
          data: {
            monitoredSiteId: site.id,
            accountId: account.accountId,
            text: `Which clinic number ${created} fits implants best?`,
            normalizedHash: `hash-${created}`,
            language: 'en',
            source: 'custom',
            isPriority,
            priorityRank: index + 1,
          },
        });
      }
    }
    return { accountId: account.accountId, sites };
  }

  const counted = (accountId: string) =>
    db.prisma.monitoredQuestion.count({
      where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
    });
  const countedPriority = (accountId: string) =>
    db.prisma.monitoredQuestion.count({
      where: {
        accountId,
        status: 'active',
        isPriority: true,
        monitoredSite: { status: 'active' },
      },
    });

  it('fits a Pro-sized account to the Monitor limits and deletes nothing', async () => {
    const { accountId } = await proAccount({ priority: 15, plain: 15 });
    const monitor = monitoringTiers().tiers.Monitor;
    const before = await db.prisma.monitoredQuestion.findMany({
      where: { accountId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    expect(before).toHaveLength(90);

    const result = await db.prisma.$transaction((tx) =>
      fitAccountQuestionsToLimits(tx, accountId, {
        questionLimit: monitor.questionLimit,
        priorityLimit: monitor.weeklyQuestions,
      }),
    );

    expect(await counted(accountId)).toBeLessThanOrEqual(monitor.questionLimit);
    expect(await countedPriority(accountId)).toBeLessThanOrEqual(monitor.weeklyQuestions);
    expect(result.paused).toBe(90 - (await counted(accountId)));
    const after = await db.prisma.monitoredQuestion.findMany({
      where: { accountId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    expect(after).toEqual(before);
    expect(
      await db.prisma.monitoredQuestion.count({ where: { accountId, status: 'paused' } }),
    ).toBe(result.paused);
  });

  it('pauses plain questions first, then the lowest ranks, across all sites', async () => {
    const { accountId, sites } = await proAccount({ priority: 4, plain: 4 });
    // 24 counted, 12 priority; keep 14 questions.
    const result = await db.prisma.$transaction((tx) =>
      fitAccountQuestionsToLimits(tx, accountId, { questionLimit: 14, priorityLimit: 14 }),
    );
    expect(result).toEqual({ paused: 10, unmarked: 0 });
    // All 12 plain go first, but only 10 had to: the 2 left plain are the oldest ones.
    expect(await countedPriority(accountId)).toBe(12);
    const plainLeft = await db.prisma.monitoredQuestion.findMany({
      where: { accountId, status: 'active', isPriority: false },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(plainLeft).toHaveLength(2);
    expect(sites).toHaveLength(3);

    // Narrower still: now priority questions go, the highest rank (lowest place) first.
    await db.prisma.$transaction((tx) =>
      fitAccountQuestionsToLimits(tx, accountId, { questionLimit: 9, priorityLimit: 9 }),
    );
    const left = await db.prisma.monitoredQuestion.findMany({
      where: { accountId, status: 'active' },
    });
    expect(left).toHaveLength(9);
    expect(Math.max(...left.map((question) => question.priorityRank))).toBe(3);
    expect(left.filter((question) => !question.isPriority)).toHaveLength(0);
  });

  it('takes the priority marks off, lowest place first, when only the weekly limit is exceeded', async () => {
    const { accountId } = await proAccount({ priority: 6, plain: 0 });
    const result = await db.prisma.$transaction((tx) =>
      fitAccountQuestionsToLimits(tx, accountId, { questionLimit: 100, priorityLimit: 9 }),
    );
    expect(result).toEqual({ paused: 0, unmarked: 9 });
    expect(await counted(accountId)).toBe(18);
    expect(await countedPriority(accountId)).toBe(9);
    const stillMarked = await db.prisma.monitoredQuestion.findMany({
      where: { accountId, isPriority: true },
    });
    // Three sites with ranks 1..6: the nine marks that stay are ranks 1 to 3 of each.
    expect(Math.max(...stillMarked.map((question) => question.priorityRank))).toBe(3);
  });

  it('leaves an account that already fits, and the questions of paused sites, alone', async () => {
    const { accountId, sites } = await proAccount({ priority: 2, plain: 2 });
    await db.prisma.monitoredSite.update({ where: { id: sites[0]! }, data: { status: 'paused' } });
    const pausedSiteBefore = await db.prisma.monitoredQuestion.findMany({
      where: { monitoredSiteId: sites[0]! },
      orderBy: { id: 'asc' },
    });
    const none = await db.prisma.$transaction((tx) =>
      fitAccountQuestionsToLimits(tx, accountId, { questionLimit: 8, priorityLimit: 4 }),
    );
    expect(none).toEqual({ paused: 0, unmarked: 0 });

    const some = await db.prisma.$transaction((tx) =>
      fitAccountQuestionsToLimits(tx, accountId, { questionLimit: 5, priorityLimit: 2 }),
    );
    expect(some).toEqual({ paused: 3, unmarked: 2 });
    expect(await counted(accountId)).toBe(5);
    expect(await countedPriority(accountId)).toBe(2);
    expect(
      await db.prisma.monitoredQuestion.findMany({
        where: { monitoredSiteId: sites[0]! },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(pausedSiteBefore);
  });
});
