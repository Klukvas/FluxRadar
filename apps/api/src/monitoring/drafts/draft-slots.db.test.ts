// FAQ slots (D-C69 (a), M6): ten per site and service month, keyed by the account, the frozen
// domain and the month; claimed before the call, given back only when the guard released the
// reservation before billing; never freed by the retention sweep.

import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  UnavailableError,
  type AiProvider,
  type NormalizedAiResponse,
} from '@fluxradar/ai';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { ApiError } from '../../http/errors.ts';
import { silentLogger } from '../../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import {
  FIRST_NOW,
  readDeps,
  seedActionsWorld,
  type ActionsWorld,
} from '../actions/test-support.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { purgeMonitoringData } from '../retention.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import type { ActionReadDeps } from '../actions/top-actions.ts';
import { draftAvailability, draftAvailabilityFor } from './availability.ts';
import { createDraftDeps, resetFaqDraftChecks } from './draft-deps.ts';
import { claimDraftSlot, draftSlotKey, usedDraftSlots } from './draft-slots.ts';
import { createDraftService } from './generate.ts';

const MONTH = 'sm-2027-01-10';
const FAKE_PLAN = monitoringRuntimePlan({
  MONITORING_ENABLED: 'true',
  MONITORING_PROVIDERS: 'fake',
});

function failingProvider(reason: string): AiProvider {
  return {
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-6-luna',
      timeoutMs: 1_000,
      maxRetries: 1,
    },
    async send(): Promise<NormalizedAiResponse> {
      throw new UnavailableError(reason);
    },
  };
}

describeDb('FAQ draft slots', () => {
  let db: TestDb;
  const now = () => FIRST_NOW;

  beforeEach(async () => {
    resetFaqDraftChecks();
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function world(): Promise<ActionsWorld & { readonly actionId: string }> {
    const seeded = await seedActionsWorld(db.prisma);
    await db.prisma.monitoringConsent.create({
      data: {
        accountId: seeded.accountId,
        providersJson: JSON.stringify(['openai']),
        noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
        acceptedAt: new Date('2027-01-10T12:00:00Z'),
      },
    });
    const action = await db.prisma.actionItem.create({
      data: {
        monitoredSiteId: seeded.siteId,
        accountId: seeded.accountId,
        kind: 'page-for-question',
        sourceRef: 'q1',
        titleKey: 'page-for-question',
        paramsJson: JSON.stringify({
          questionId: 'q1',
          question: 'Who does implants nearby?',
          history: [],
        }),
      },
    });
    return { ...seeded, actionId: action.id };
  }

  function service(provider?: AiProvider) {
    return createDraftService({
      prisma: db.prisma,
      now,
      graceDays: 7,
      schedulerOn: true,
      logger: silentLogger,
      drafts: createDraftDeps({
        prisma: db.prisma,
        now,
        plan: FAKE_PLAN,
        logger: silentLogger,
        alerter: new RecordingOwnerAlerter(),
        ...(provider === undefined ? {} : { provider }),
      }),
    });
  }

  const scopeOf = (seeded: ActionsWorld) => ({
    accountId: seeded.accountId,
    domain: seeded.domain,
    serviceMonth: MONTH,
  });

  it('gives 12 concurrent claims exactly 10 slots', async () => {
    const seeded = await world();
    const claims = await Promise.all(
      Array.from({ length: 12 }, () =>
        claimDraftSlot(db.prisma, { ...scopeOf(seeded), siteId: seeded.siteId, now: FIRST_NOW }),
      ),
    );
    const keys = claims.filter((key): key is string => key !== null);
    expect(keys).toHaveLength(10);
    expect(new Set(keys).size).toBe(10);
    expect(claims.filter((key) => key === null)).toHaveLength(2);
  });

  it('gives 12 concurrent FAQ requests 10 drafts and 2 DRAFT_LIMIT refusals', async () => {
    const seeded = await world();
    // No warm-up: the first spend of a fresh period opens the generation money itself, and 12
    // concurrent first spends must all find the month's allowance (D-C79).
    const drafts = service();
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        drafts.create(seeded.accountId, seeded.siteId, seeded.actionId, 'faq'),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(10);
    const refusals = results.flatMap((result) =>
      result.status === 'rejected' && result.reason instanceof ApiError ? [result.reason.code] : [],
    );
    expect(refusals).toEqual(['DRAFT_LIMIT', 'DRAFT_LIMIT']);
    expect(await db.prisma.actionDraft.count({ where: { kind: 'faq' } })).toBe(10);
  });

  it('keys a slot by the account, the frozen domain and the service month', async () => {
    const seeded = await world();
    const key = await claimDraftSlot(db.prisma, {
      ...scopeOf(seeded),
      siteId: seeded.siteId,
      now: FIRST_NOW,
    });
    expect(key).toBe(`draft-slot:${seeded.accountId}:https://example.com:sm-2027-01-10:1`);
    expect(draftSlotKey(scopeOf(seeded), 1)).toBe(key);
    const marker = await db.prisma.monitoringJob.findUniqueOrThrow({
      where: { dedupKey: key ?? '' },
    });
    expect(marker).toMatchObject({
      kind: 'draft-slot',
      status: 'done',
      statusReason: 'marker',
      finishedAt: null,
      monitoredSiteId: null,
      accountId: seeded.accountId,
    });
    // Another month is another ten.
    expect(
      await usedDraftSlots(db.prisma, { ...scopeOf(seeded), serviceMonth: 'sm-2027-02-10' }),
    ).toBe(0);
  });

  it('keeps the slots of a domain when its site row is deleted and the site is added again', async () => {
    const seeded = await world();
    for (let n = 0; n < 10; n += 1) {
      await claimDraftSlot(db.prisma, {
        ...scopeOf(seeded),
        siteId: seeded.siteId,
        now: FIRST_NOW,
      });
    }
    await db.prisma.monitoredSite.delete({ where: { id: seeded.siteId } });
    const again = await db.prisma.monitoredSite.create({
      data: {
        accountId: seeded.accountId,
        siteProfileId: seeded.siteProfileId,
        subscriptionId: seeded.subscriptionId,
        domain: seeded.domain,
        status: 'active',
        marketLanguage: 'en',
        activatedAt: FIRST_NOW,
      },
    });
    expect(
      await draftAvailabilityFor(readDeps(db.prisma, now), again.id, { faqEnabled: true }),
    ).toEqual({
      available: true,
      leftThisMonth: 0,
      nextSlotDate: '2027-02-10T12:00:00.000Z',
    });
  });

  it('survives the retention sweep', async () => {
    const seeded = await world();
    await claimDraftSlot(db.prisma, { ...scopeOf(seeded), siteId: seeded.siteId, now: FIRST_NOW });
    await purgeMonitoringData(db.prisma, new Date('2028-06-01T00:00:00Z'));
    expect(await usedDraftSlots(db.prisma, scopeOf(seeded))).toBe(1);
  });

  it('gives a slot back when the guard released the reservation before billing (a 429)', async () => {
    const seeded = await world();
    const failed = service(failingProvider('openai HTTP 429'));
    await expect(
      failed.create(seeded.accountId, seeded.siteId, seeded.actionId, 'faq'),
    ).rejects.toMatchObject({
      status: 503,
      code: 'DRAFT_UNAVAILABLE',
    });
    expect(await usedDraftSlots(db.prisma, scopeOf(seeded))).toBe(0);
  });

  it('keeps the slot when the call may have been billed (a timeout)', async () => {
    const seeded = await world();
    const failed = service(failingProvider('openai request timed out'));
    await expect(
      failed.create(seeded.accountId, seeded.siteId, seeded.actionId, 'faq'),
    ).rejects.toMatchObject({
      status: 502,
      code: 'DRAFT_FAILED',
    });
    expect(await usedDraftSlots(db.prisma, scopeOf(seeded))).toBe(1);
    expect(await db.prisma.actionDraft.count()).toBe(0);
  });

  it('counts down in the availability and names the next month once all ten are used', async () => {
    const seeded = await world();
    const deps = readDeps(db.prisma, now);
    expect(await draftAvailabilityFor(deps, seeded.siteId, { faqEnabled: true })).toEqual({
      available: true,
      leftThisMonth: 10,
      nextSlotDate: null,
    });
    await service().create(seeded.accountId, seeded.siteId, seeded.actionId, 'faq');
    expect(
      (await draftAvailabilityFor(deps, seeded.siteId, { faqEnabled: true })).leftThisMonth,
    ).toBe(9);
    // With FAQ drafts off by the bound check, only the free drafts are offered.
    expect(await draftAvailabilityFor(deps, seeded.siteId, { faqEnabled: false })).toEqual({
      available: true,
      leftThisMonth: 0,
      nextSlotDate: null,
    });
  });

  it('takes the FAQ answer from the deps it is given, never from the process environment (D-C77)', async () => {
    const seeded = await world();
    const enabled = { ...readDeps(db.prisma, now), faqDraftsEnabled: true };
    const told = { ...readDeps(db.prisma, now), faqDraftsEnabled: false };
    const silent: ActionReadDeps = { prisma: db.prisma, now, graceDays: 7 };

    expect((await draftAvailability(enabled, seeded.siteId)).leftThisMonth).toBe(10);
    // The deps said FAQ drafts are off, or said nothing: only the free drafts are offered.
    for (const deps of [told, silent]) {
      expect(await draftAvailability(deps, seeded.siteId)).toEqual({
        available: true,
        leftThisMonth: 0,
        nextSlotDate: null,
      });
    }
  });
});
