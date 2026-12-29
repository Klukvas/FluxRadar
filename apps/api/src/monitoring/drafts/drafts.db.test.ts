// Drafts against the real ledger (M6): a FAQ draft's cost lands on the account's generation
// row; a refusal costs nothing and takes no slot; the free drafts never reach a provider.

import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  mockRoutingProvider,
  type AiProvider,
  type NormalizedAiResponse,
  type SpendLedger,
} from '@fluxradar/ai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiError } from '../../http/errors.ts';
import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { FIRST_NOW, seedActionsWorld, type ActionsWorld } from '../actions/test-support.ts';
import { LedgerBlockedError } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { createDraftDeps, resetFaqDraftChecks, type DraftDeps } from './draft-deps.ts';
import { usedDraftSlots } from './draft-slots.ts';
import { fakeDraftProvider } from './fake-drafts.ts';
import { createDraftService } from './generate.ts';

const MONTH = 'sm-2027-01-10';

type DraftsWorld = ActionsWorld & {
  readonly questionAction: string;
  readonly healthAction: string;
  readonly llmsAction: string;
};
const FAKE_PLAN = monitoringRuntimePlan({
  MONITORING_ENABLED: 'true',
  MONITORING_PROVIDERS: 'fake',
});

/** Counts the calls that reach the provider, answering from the fake fixtures. */
function counted(
  inner: AiProvider = fakeDraftProvider('gpt-6-luna'),
): AiProvider & { calls: number } {
  const provider = {
    calls: 0,
    config: inner.config,
    send(...args: Parameters<AiProvider['send']>): Promise<NormalizedAiResponse> {
      provider.calls += 1;
      return inner.send(...args);
    },
  };
  return provider;
}

function throwing(): AiProvider {
  return {
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-6-luna',
      timeoutMs: 1_000,
      maxRetries: 1,
    },
    send(): Promise<NormalizedAiResponse> {
      throw new Error('a free draft must not reach a provider');
    },
  };
}

describeDb('action drafts', () => {
  let db: TestDb;
  const now = () => FIRST_NOW;

  beforeEach(async () => {
    resetFaqDraftChecks();
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function world(
    options: { readonly consentProviders?: readonly string[] } = {},
  ): Promise<DraftsWorld> {
    const seeded = await seedActionsWorld(db.prisma);
    await db.prisma.monitoringConsent.create({
      data: {
        accountId: seeded.accountId,
        providersJson: JSON.stringify(options.consentProviders ?? ['openai', 'anthropic']),
        noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
        acceptedAt: new Date('2027-01-10T12:00:00Z'),
      },
    });
    const action = (kind: string, sourceRef: string, params: Record<string, string>) =>
      db.prisma.actionItem.create({
        data: {
          monitoredSiteId: seeded.siteId,
          accountId: seeded.accountId,
          kind,
          sourceRef,
          titleKey: kind,
          paramsJson: JSON.stringify({ ...params, history: [] }),
        },
      });
    const question = await action('page-for-question', 'q1', {
      questionId: 'q1',
      question: 'Who does implants nearby?',
    });
    const health = await action('fix-health', 'fp1', {
      findingKind: 'structured-data-missing',
      url: 'https://example.com/',
    });
    const llms = await action('add-llms-txt', 'llms-txt', { fingerprint: 'fp2' });
    return { ...seeded, questionAction: question.id, healthAction: health.id, llmsAction: llms.id };
  }

  function deps(provider?: AiProvider, alerter = new RecordingOwnerAlerter()): DraftDeps {
    return createDraftDeps({
      prisma: db.prisma,
      now,
      plan: FAKE_PLAN,
      logger: silentLogger,
      alerter,
      ...(provider === undefined ? {} : { provider }),
    });
  }

  function service(drafts: DraftDeps, schedulerOn = true) {
    return createDraftService({
      prisma: db.prisma,
      now,
      graceDays: 7,
      schedulerOn,
      logger: silentLogger,
      drafts,
    });
  }

  async function generationCommitted(subscriptionId: string): Promise<number> {
    const row = await db.prisma.monitoringBudget.findFirst({
      where: { subscriptionId, kind: 'generation' },
    });
    return Number(row?.committedMicroUsd ?? 0n);
  }

  const slotsOf = (seeded: ActionsWorld) =>
    usedDraftSlots(db.prisma, {
      accountId: seeded.accountId,
      domain: seeded.domain,
      serviceMonth: MONTH,
    });

  it.each([
    ['faq', 'questionAction'],
    ['schema', 'healthAction'],
    ['llms-txt', 'llmsAction'],
  ] as const)(
    'refuses a %s draft under the emergency stop: no slot, no reservation, no provider call',
    async (kind, actionKey) => {
      const seeded = await world();
      const provider = counted();
      const reserve = vi.fn<SpendLedger['reserve']>();
      const drafts = createDraftDeps({
        prisma: db.prisma,
        now,
        plan: FAKE_PLAN,
        logger: silentLogger,
        alerter: new RecordingOwnerAlerter(),
        provider,
        ledger: { reserve, settle: vi.fn(), release: vi.fn() },
      });

      await expect(
        service(drafts, false).create(seeded.accountId, seeded.siteId, seeded[actionKey], kind),
      ).rejects.toMatchObject({ status: 409, code: 'MONITORING_GENERATION_HELD' });

      expect(provider.calls).toBe(0);
      expect(reserve).not.toHaveBeenCalled();
      expect(await slotsOf(seeded)).toBe(0);
      expect(await db.prisma.actionDraft.count()).toBe(0);
    },
  );

  it('settles a FAQ draft on the generation row and stores what it cost', async () => {
    const seeded = await world();
    const draft = await service(deps()).create(
      seeded.accountId,
      seeded.siteId,
      seeded.questionAction,
      'faq',
    );

    expect(draft).toMatchObject({ kind: 'faq', modelId: 'gpt-6-luna' });
    expect(draft.contentText).toContain('<section class="faq">');
    expect(draft.contentText).toContain('"@type": "FAQPage"');
    const row = await db.prisma.actionDraft.findUniqueOrThrow({ where: { id: draft.id } });
    expect(row.costMicroUsd).toBeGreaterThan(0);
    expect(row.costMicroUsd).toBeLessThanOrEqual(1_400);
    expect(await generationCommitted(seeded.subscriptionId)).toBe(row.costMicroUsd);
    expect(await slotsOf(seeded)).toBe(1);
  });

  it('answers 409 BUDGET_STOPPED and gives the slot back when the generation row is spent', async () => {
    const seeded = await world();
    const drafts = service(deps());
    await drafts.create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq');
    const committed = await generationCommitted(seeded.subscriptionId);
    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId: seeded.subscriptionId, kind: 'generation' },
      data: { capMicroUsd: BigInt(committed + 100) },
    });

    await expect(
      drafts.create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({
      status: 409,
      code: 'BUDGET_STOPPED',
    });
    expect(await slotsOf(seeded)).toBe(1);
    expect(await generationCommitted(seeded.subscriptionId)).toBe(committed);
    expect(await db.prisma.actionDraft.count()).toBe(1);
  });

  it('answers 409 CONSENT_REQUIRED without OpenAI in the consent, before any slot or reservation', async () => {
    const seeded = await world({ consentProviders: ['anthropic', 'google'] });
    const provider = counted();
    await expect(
      service(deps(provider)).create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({ status: 409, code: 'CONSENT_REQUIRED' });
    expect(provider.calls).toBe(0);
    expect(await slotsOf(seeded)).toBe(0);
    expect(await generationCommitted(seeded.subscriptionId)).toBe(0);
  });

  it('answers 409 CONSENT_REQUIRED with no consent at all', async () => {
    const seeded = await world();
    await db.prisma.monitoringConsent.deleteMany({ where: { accountId: seeded.accountId } });
    await expect(
      service(deps()).create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({ status: 409, code: 'CONSENT_REQUIRED' });
  });

  it.each([
    ['llms-txt', 'questionAction'],
    ['faq', 'healthAction'],
    ['schema', 'llmsAction'],
  ] as const)('answers 409 DRAFT_KIND_NOT_APPLICABLE for %s on the %s', async (kind, actionKey) => {
    const seeded = await world();
    await expect(
      service(deps()).create(seeded.accountId, seeded.siteId, seeded[actionKey], kind),
    ).rejects.toMatchObject({
      status: 409,
      code: 'DRAFT_KIND_NOT_APPLICABLE',
    });
  });

  it('answers 409 DRAFT_KIND_NOT_APPLICABLE for an item that is dismissed', async () => {
    const seeded = await world();
    await db.prisma.actionItem.update({
      where: { id: seeded.llmsAction },
      data: { status: 'dismissed' },
    });
    await expect(
      service(deps()).create(seeded.accountId, seeded.siteId, seeded.llmsAction, 'llms-txt'),
    ).rejects.toMatchObject({
      code: 'DRAFT_KIND_NOT_APPLICABLE',
    });
  });

  it('makes schema and llms.txt drafts for free: no provider call, no slot, no money', async () => {
    const seeded = await world();
    const drafts = service(deps(throwing()));
    const schema = await drafts.create(
      seeded.accountId,
      seeded.siteId,
      seeded.healthAction,
      'schema',
    );
    const questionSchema = await drafts.create(
      seeded.accountId,
      seeded.siteId,
      seeded.questionAction,
      'schema',
    );
    const llms = await drafts.create(
      seeded.accountId,
      seeded.siteId,
      seeded.llmsAction,
      'llms-txt',
    );

    expect(schema.modelId).toBe('deterministic');
    expect(schema.contentText).toContain('"@type": "LocalBusiness"');
    expect(questionSchema.contentText).toContain('"name": "Who does implants nearby?"');
    expect(llms.contentText.startsWith('# Test Site\n')).toBe(true);
    const rows = await db.prisma.actionDraft.findMany();
    expect(rows.map((row) => row.costMicroUsd)).toEqual([0, 0, 0]);
    expect(await slotsOf(seeded)).toBe(0);
    expect(await generationCommitted(seeded.subscriptionId)).toBe(0);
  });

  it('refuses the 11th FAQ draft of the month with no reservation', async () => {
    const seeded = await world();
    const provider = counted();
    const drafts = service(deps(provider));
    for (let n = 0; n < 10; n += 1) {
      await drafts.create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq');
    }
    const committed = await generationCommitted(seeded.subscriptionId);

    await expect(
      drafts.create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({
      status: 409,
      code: 'DRAFT_LIMIT',
      message:
        'all 10 FAQ drafts of this month are used; the next one is available on 2027-02-10T12:00:00.000Z',
    });
    expect(provider.calls).toBe(10);
    expect(await generationCommitted(seeded.subscriptionId)).toBe(committed);
  });

  it('stores nothing and keeps the slot when a paid answer fails validation', async () => {
    const seeded = await world();
    const invalid = mockRoutingProvider(
      [
        {
          questionIncludes: 'FAQ items in English for',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              items: [
                { q: 'Price?', a: 'A visit is 40 dollars.' },
                { q: 'Phone?', a: 'Call +1 555 010 9999.' },
                { q: 'Where?', a: 'See rival-clinic.com.' },
              ],
            }),
          },
        },
      ],
      ['openai'],
      { modelIds: { openai: 'gpt-6-luna' } },
    );
    await expect(
      service(deps(invalid)).create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({ status: 502, code: 'DRAFT_FAILED' });
    expect(await db.prisma.actionDraft.count()).toBe(0);
    expect(await slotsOf(seeded)).toBe(1);
    expect(await generationCommitted(seeded.subscriptionId)).toBeGreaterThan(0);
  });

  it('refuses FAQ drafts in grace, where unpaid time never creates spend, but still makes free ones', async () => {
    const seeded = await world();
    await db.prisma.subscription.update({
      where: { id: seeded.subscriptionId },
      data: { status: 'past_due', pastDueSince: new Date('2027-01-18T00:00:00Z') },
    });
    const drafts = service(deps());
    await expect(
      drafts.create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({
      code: 'MONITORING_IN_GRACE',
    });
    await expect(
      drafts.create(seeded.accountId, seeded.siteId, seeded.llmsAction, 'llms-txt'),
    ).resolves.toMatchObject({
      kind: 'llms-txt',
    });
  });

  it('refuses FAQ drafts while the draft model fails the bound check, and tells the owner', async () => {
    const seeded = await world();
    const alerter = new RecordingOwnerAlerter();
    const offDeps = createDraftDeps({
      prisma: db.prisma,
      now,
      plan: monitoringRuntimePlan({
        MONITORING_ENABLED: 'true',
        MONITORING_PROVIDERS: 'fake',
        MONITORING_DRAFT_MODEL: 'claude-sonnet-5',
      }),
      logger: silentLogger,
      alerter,
    });
    await expect(
      service(offDeps).create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq'),
    ).rejects.toMatchObject({
      code: 'DRAFT_KIND_NOT_APPLICABLE',
    });
    await expect(
      service(offDeps).create(seeded.accountId, seeded.siteId, seeded.llmsAction, 'llms-txt'),
    ).resolves.toMatchObject({
      kind: 'llms-txt',
    });
    expect(alerter.alerts.map((alert) => alert.key)).toEqual(['faq-drafts-off-alert']);
  });

  it('answers 409 BUDGET_BLOCKED, not the monthly limit, when spending was stopped, and gives the slot back', async () => {
    const seeded = await world();
    const stopped = createDraftDeps({
      prisma: db.prisma,
      now,
      plan: FAKE_PLAN,
      logger: silentLogger,
      alerter: new RecordingOwnerAlerter(),
      provider: counted(),
      ledger: {
        reserve: () => Promise.reject(new LedgerBlockedError('bound-violation', 'stopped')),
        settle: () => Promise.resolve({ boundViolation: false }),
        release: () => Promise.resolve(),
      },
    });
    const refusal = await service(stopped)
      .create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq')
      .catch((error: unknown) => error);

    expect(refusal).toMatchObject({ status: 409, code: 'BUDGET_BLOCKED' });
    expect((refusal as Error).message).not.toMatch(/monthly cost limit/u);
    expect((refusal as Error).message).toMatch(/spending on it was stopped/u);
    // Waiting will not clear it: the customer is sent to support.
    expect((refusal as Error).message).toMatch(/contact support/u);
    expect(await slotsOf(seeded)).toBe(0);
  });

  it('logs the slot key and the cost, and no draft text, when a paid answer cannot be stored', async () => {
    const seeded = await world();
    const error = vi.fn();
    const logger: ApiLogger = { info: vi.fn(), warn: vi.fn(), error };
    const failingPrisma = new Proxy(db.prisma, {
      get(target, property) {
        if (property === 'actionDraft') {
          return { create: () => Promise.reject(new Error('disk full: <section class="faq">')) };
        }
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const failing = createDraftService({
      prisma: failingPrisma,
      now,
      graceDays: 7,
      schedulerOn: true,
      logger,
      drafts: deps(),
    });

    const refusal = await failing
      .create(seeded.accountId, seeded.siteId, seeded.questionAction, 'faq')
      .catch((thrown: unknown) => thrown);

    // Not the raw database error: the general handler would log its text, which can quote the
    // draft, and the customer would get a bare 500 for a slot that was used.
    expect(refusal).toBeInstanceOf(ApiError);
    expect(refusal).toMatchObject({ status: 500, code: 'DRAFT_STORE_FAILED' });
    expect((refusal as ApiError).message).toMatch(/could not be saved.*one of this month/u);
    expect((refusal as ApiError).message).not.toMatch(/disk full|section/u);
    expect((refusal as ApiError).cause).toBeUndefined();

    expect(error).toHaveBeenCalledTimes(1);
    const [message, context] = error.mock.calls[0] as [string, Record<string, unknown>];
    expect(message).toBe('monitoring.faq-draft.store-failed');
    expect(context).toMatchObject({
      siteId: seeded.siteId,
      actionId: seeded.questionAction,
      slotKey: `draft-slot:${seeded.accountId}:${seeded.domain}:${MONTH}:1`,
      errorName: 'Error',
    });
    expect(context.costMicroUsd).toBe(await generationCommitted(seeded.subscriptionId));
    expect(Number(context.costMicroUsd)).toBeGreaterThan(0);
    expect(JSON.stringify(context)).not.toMatch(/section|disk full|faq"/u);
    expect(await slotsOf(seeded)).toBe(1);
  });

  it('answers a failed store of a free draft with an ApiError and a log of names only, as the FAQ path does', async () => {
    const seeded = await world();
    const error = vi.fn();
    const logger: ApiLogger = { info: vi.fn(), warn: vi.fn(), error };
    const failingPrisma = new Proxy(db.prisma, {
      get(target, property) {
        if (property === 'actionDraft') {
          return { create: () => Promise.reject(new Error('disk full: # Smile Clinic llms')) };
        }
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const failing = createDraftService({
      prisma: failingPrisma,
      now,
      graceDays: 7,
      schedulerOn: true,
      logger,
      drafts: deps(),
    });

    const refusal = await failing
      .create(seeded.accountId, seeded.siteId, seeded.llmsAction, 'llms-txt')
      .catch((thrown: unknown) => thrown);

    expect(refusal).toBeInstanceOf(ApiError);
    expect(refusal).toMatchObject({ status: 500, code: 'DRAFT_STORE_FAILED' });
    expect((refusal as ApiError).message).not.toMatch(/disk full|Smile/u);
    expect((refusal as ApiError).message).toMatch(/nothing was counted/u);
    expect((refusal as ApiError).cause).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    const [message, context] = error.mock.calls[0] as [string, Record<string, unknown>];
    expect(message).toBe('monitoring.draft.store-failed');
    expect(context).toMatchObject({
      siteId: seeded.siteId,
      actionId: seeded.llmsAction,
      kind: 'llms-txt',
      errorName: 'Error',
    });
    expect(JSON.stringify(context)).not.toMatch(/disk full|Smile/u);
  });

  it('stores a Cyrillic FAQ answer the output cap allows whose JSON-LD is over 8 KiB: the FAQ page has its own limit', async () => {
    const seeded = await world();
    await db.prisma.monitoredSite.update({
      where: { id: seeded.siteId },
      data: { marketLanguage: 'uk' },
    });
    // The mock cuts an answer at the 2,000-token cap (2 characters a token), as a real model is.
    const largest = mockRoutingProvider(
      [
        {
          questionIncludes: 'FAQ items in Ukrainian for',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              items: Array.from({ length: 8 }, () => ({ q: 'я'.repeat(60), a: 'я'.repeat(415) })),
            }),
          },
        },
      ],
      ['openai'],
      { modelIds: { openai: 'gpt-6-luna' } },
    );
    const draft = await service(deps(largest)).create(
      seeded.accountId,
      seeded.siteId,
      seeded.questionAction,
      'faq',
    );
    expect(draft.kind).toBe('faq');
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/u.exec(
      draft.contentText,
    )?.[1];
    expect(Buffer.byteLength(JSON.stringify(JSON.parse(json ?? 'null')), 'utf8')).toBeGreaterThan(
      8 * 1024,
    );
    expect(await db.prisma.actionDraft.count()).toBe(1);
  });

  it('lists the latest five drafts of an action, newest first', async () => {
    const seeded = await world();
    const drafts = service(deps(throwing()));
    const made: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      made.push(
        (await drafts.create(seeded.accountId, seeded.siteId, seeded.llmsAction, 'llms-txt')).id,
      );
    }
    const listed = await drafts.list(seeded.accountId, seeded.siteId, seeded.llmsAction);
    expect(listed).toHaveLength(5);
    expect(new Set(listed.map((draft) => draft.id))).toEqual(new Set(made.slice(1)));
  });
});
