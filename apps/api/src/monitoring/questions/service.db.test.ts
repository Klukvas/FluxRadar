import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FailClosedSpendLedger,
  UnavailableError,
  type AiProvider,
  type NormalizedAiResponse,
  type SpendLedger,
} from '@fluxradar/ai';
import type { MonitoringQuestionsResponse } from '@fluxradar/contracts';

import { silentLogger } from '../../http/logger.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { fixedClock } from '../clock.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import type { QuestionGenerationDeps } from './generate.ts';
import { createQuestionsService } from './service.ts';

const NOW = '2027-01-20T10:00:00Z';
const CONSENT_NOTICE = 'monitoring-processing-notice-v1';

function uniqueQuestions(count: number, from = 1): string[] {
  return Array.from(
    { length: count },
    (_, index) => `Which clinic number ${from + index} fits implants best?`,
  );
}

function answer(questions: readonly string[]): NormalizedAiResponse {
  return {
    provider: 'openai',
    apiVersion: 'v1',
    modelId: 'gpt-6-luna',
    requestId: 'resp',
    requestIdSource: 'provider',
    createdAt: NOW,
    rawText: JSON.stringify({ questions }),
    citations: [],
    usage: { inputTokens: 400, outputTokens: 300, totalTokens: 700 },
    usageSource: 'provider',
    finishReason: 'stop',
  };
}

interface ModelStubOptions {
  /** Runs inside the provider call, while the customer's request is still waiting. */
  readonly whileCalling?: () => Promise<void>;
  /** An error for a call number, instead of an answer. */
  readonly failWith?: (call: number) => Error | null;
}

function modelStub(
  questionsFor: (call: number) => readonly string[],
  options: ModelStubOptions = {},
) {
  const state = { calls: 0, released: 0, settled: 0 };
  const provider: AiProvider = {
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-6-luna',
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send() {
      state.calls += 1;
      await options.whileCalling?.();
      const failure = options.failWith?.(state.calls) ?? null;
      if (failure !== null) throw failure;
      return answer(questionsFor(state.calls));
    },
  };
  const ledger: SpendLedger = {
    async reserve(request) {
      return { id: 'r', amountMicroUsd: request.amountMicroUsd, scope: request.scope };
    },
    async settle() {
      state.settled += 1;
      return { boundViolation: false };
    },
    async release() {
      state.released += 1;
    },
  };
  const deps: QuestionGenerationDeps = { provider, ledger, estimator: createSpendEstimator() };
  return { state, deps };
}

describe('question set service', () => {
  let db: TestDb;
  const clock = fixedClock(NOW);

  beforeEach(async () => {
    db = await createTestDb();
    clock.set(NOW);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function setup(
    options: {
      tier?: 'Monitor' | 'Pro' | 'Agency';
      questionLimit?: number;
      billingPeriod?: 'month' | 'year';
      status?: string;
      pastDueSince?: Date;
      industry?: string | null;
      region?: string | null;
      consent?: boolean;
      generation?: QuestionGenerationDeps;
      language?: string;
    } = {},
  ) {
    const account = await seedAccountWithProfile(db.prisma);
    await db.prisma.siteProfile.update({
      where: { id: account.siteProfileId },
      data: { industry: options.industry ?? null, region: options.region ?? null },
    });
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      tier: options.tier ?? 'Monitor',
      billingPeriod: options.billingPeriod ?? 'month',
      status: options.status ?? 'active',
      ...(options.questionLimit === undefined ? {} : { questionLimit: options.questionLimit }),
      ...(options.pastDueSince === undefined ? {} : { pastDueSince: options.pastDueSince }),
    });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
      domain: 'https://example.com',
    });
    if (options.language !== undefined) {
      await db.prisma.monitoredSite.update({
        where: { id: site.id },
        data: { marketLanguage: options.language },
      });
    }
    if (options.consent !== false) {
      await db.prisma.monitoringConsent.create({
        data: {
          accountId: account.accountId,
          providersJson: JSON.stringify(['openai']),
          noticeVersion: CONSENT_NOTICE,
          acceptedAt: new Date('2027-01-10T12:00:00Z'),
        },
      });
    }
    const service = createQuestionsService({
      prisma: db.prisma,
      now: clock.now,
      graceDays: 7,
      schedulerOn: true,
      logger: silentLogger,
      ...(options.generation === undefined ? {} : { generation: options.generation }),
    });
    return { account, subscription, site, service };
  }

  const texts = (response: MonitoringQuestionsResponse, status = 'active') =>
    response.questions
      .filter((question) => question.status === status)
      .map((question) => question.text);

  describe('limits', () => {
    it('refuses a question past the account limit, and counts only active questions of active sites', async () => {
      const { account, site, service } = await setup({ questionLimit: 3 });
      const pausedProfile = await db.prisma.siteProfile.create({
        data: { accountId: account.accountId, name: 'Other', domain: 'https://other.example.com' },
      });
      const paused = await seedMonitoredSite(db.prisma, {
        accountId: account.accountId,
        siteProfileId: pausedProfile.id,
        status: 'paused',
      });
      await db.prisma.monitoredQuestion.createMany({
        data: uniqueQuestions(5, 100).map((text, index) => ({
          monitoredSiteId: paused.id,
          accountId: account.accountId,
          text,
          normalizedHash: `paused-${index}`,
          language: 'en',
          source: 'custom',
        })),
      });

      for (const text of uniqueQuestions(3)) await service.add(account.accountId, site.id, text);
      const full = await service.list(account.accountId, site.id);
      expect(full.limits).toMatchObject({ questionLimit: 3, countedQuestions: 3 });

      await expect(
        service.add(account.accountId, site.id, 'One question too many?'),
      ).rejects.toMatchObject({
        status: 409,
        code: 'QUESTION_LIMIT_REACHED',
      });
    });

    it('frees a place when a question is switched off, and refuses to switch one on past the limit', async () => {
      const { account, site, service } = await setup({ questionLimit: 2 });
      await service.add(account.accountId, site.id, 'First question here?');
      const two = await service.add(account.accountId, site.id, 'Second question here?');
      const first = two.questions.find((question) => question.text === 'First question here?')!;
      const off = await service.update(account.accountId, site.id, first.id, {
        status: 'disabled',
      });
      expect(off.limits?.countedQuestions).toBe(1);
      await service.add(account.accountId, site.id, 'Third question here?');
      await expect(
        service.update(account.accountId, site.id, first.id, { status: 'active' }),
      ).rejects.toMatchObject({ code: 'QUESTION_LIMIT_REACHED' });
    });

    it('caps priority questions at the weekly limit of the plan and frees the slot when one is switched off', async () => {
      const { account, site, service } = await setup({ tier: 'Pro' });
      await db.prisma.monitoredQuestion.createMany({
        data: uniqueQuestions(51).map((text, index) => ({
          monitoredSiteId: site.id,
          accountId: account.accountId,
          text,
          normalizedHash: `q-${index}`,
          language: 'en',
          source: 'custom',
          isPriority: index < 50,
          priorityRank: index + 1,
        })),
      });
      const before = await service.list(account.accountId, site.id);
      expect(before.limits).toMatchObject({
        priorityLimit: 50,
        countedPriority: 50,
        allAskedWeekly: false,
      });
      const extra = before.questions.find((question) => !question.isPriority)!;
      await expect(
        service.update(account.accountId, site.id, extra.id, { isPriority: true }),
      ).rejects.toMatchObject({ status: 409, code: 'PRIORITY_LIMIT_REACHED' });

      const someone = before.questions.find((question) => question.isPriority)!;
      const off = await service.update(account.accountId, site.id, someone.id, {
        status: 'disabled',
      });
      expect(off.questions.find((question) => question.id === someone.id)?.isPriority).toBe(false);
      const on = await service.update(account.accountId, site.id, extra.id, { isPriority: true });
      expect(on.limits?.countedPriority).toBe(50);
    });

    it('says every question is asked weekly on the plan where the weekly set is the whole set', async () => {
      const { account, site, service } = await setup({ tier: 'Monitor' });
      const response = await service.list(account.accountId, site.id);
      expect(response.limits).toMatchObject({
        questionLimit: 25,
        priorityLimit: 25,
        allAskedWeekly: true,
      });
    });
  });

  describe('editing and re-adding', () => {
    it('re-adding a disabled text re-enables the old row, so its history comes back', async () => {
      const { account, site, service } = await setup();
      const added = await service.add(account.accountId, site.id, 'Which dentist is best?');
      const original = added.questions[0]!;
      await service.update(account.accountId, site.id, original.id, { status: 'disabled' });
      const readded = await service.add(account.accountId, site.id, '  which DENTIST is best ');
      expect(readded.questions).toHaveLength(1);
      expect(readded.questions[0]).toMatchObject({
        id: original.id,
        status: 'active',
        disabledAt: null,
      });
      expect(await db.prisma.monitoredQuestion.count()).toBe(1);
    });

    it('keeps the history of the old question when it is edited: the old one is disabled, a new one takes its place', async () => {
      const { account, site, service } = await setup({ tier: 'Pro' });
      await service.add(account.accountId, site.id, 'Which dentist is best?');
      const listed = await service.list(account.accountId, site.id);
      const old = listed.questions[0]!;
      await service.update(account.accountId, site.id, old.id, { isPriority: true });

      const edited = await service.update(account.accountId, site.id, old.id, {
        text: 'Which dentist is the best for kids?',
      });
      const oldRow = edited.questions.find((question) => question.id === old.id)!;
      const replacement = edited.questions.find((question) => question.id !== old.id)!;
      expect(oldRow).toMatchObject({ status: 'disabled', isPriority: false });
      expect(oldRow.text).toBe('Which dentist is best?');
      expect(replacement).toMatchObject({
        text: 'Which dentist is the best for kids?',
        status: 'active',
        isPriority: true,
        source: 'custom',
      });
      expect(replacement.priorityRank).toBe(old.priorityRank);
      expect(edited.limits?.countedQuestions).toBe(1);
    });

    it('treats a change of case or punctuation as the same question', async () => {
      const { account, site, service } = await setup();
      const added = await service.add(account.accountId, site.id, 'Which dentist is best?');
      const same = await service.update(account.accountId, site.id, added.questions[0]!.id, {
        text: 'which dentist is best!',
      });
      expect(same.questions).toHaveLength(1);
      expect(same.questions[0]).toMatchObject({ status: 'active', text: 'Which dentist is best?' });
    });

    it('brings back a disabled question when an edit lands on its wording', async () => {
      const { account, site, service } = await setup();
      const first = (await service.add(account.accountId, site.id, 'Wording one here?'))
        .questions[0]!;
      await service.update(account.accountId, site.id, first.id, { status: 'disabled' });
      const second = (
        await service.add(account.accountId, site.id, 'Wording two here?')
      ).questions.find((question) => question.text === 'Wording two here?')!;
      const edited = await service.update(account.accountId, site.id, second.id, {
        text: 'wording one here',
      });
      expect(edited.questions).toHaveLength(2);
      expect(edited.questions.find((question) => question.id === first.id)).toMatchObject({
        status: 'active',
      });
      expect(edited.questions.find((question) => question.id === second.id)).toMatchObject({
        status: 'disabled',
      });
      expect(edited.limits?.countedQuestions).toBe(1);
    });

    it('refuses an edit onto another active question, an add of a duplicate, and an edit of a disabled one', async () => {
      const { account, site, service } = await setup();
      await service.add(account.accountId, site.id, 'Wording one here?');
      const two = await service.add(account.accountId, site.id, 'Wording two here?');
      const target = two.questions.find((question) => question.text === 'Wording two here?')!;
      await expect(
        service.update(account.accountId, site.id, target.id, { text: 'Wording one here?' }),
      ).rejects.toMatchObject({ code: 'QUESTION_DUPLICATE' });
      await expect(
        service.add(account.accountId, site.id, 'WORDING ONE HERE'),
      ).rejects.toMatchObject({
        code: 'QUESTION_DUPLICATE',
      });
      await service.update(account.accountId, site.id, target.id, { status: 'disabled' });
      await expect(
        service.update(account.accountId, site.id, target.id, { text: 'Something else entirely?' }),
      ).rejects.toMatchObject({ code: 'QUESTION_NOT_ACTIVE' });
    });

    it('keeps questions in the market language of the site', async () => {
      const { account, site, service } = await setup({ language: 'uk' });
      const response = await service.add(account.accountId, site.id, 'Яка клініка найкраща?');
      expect(response.questions[0]?.language).toBe('uk');
      expect(response.site.marketLanguage).toBe('uk');
    });
  });

  describe('writes are refused when they should be', () => {
    it('answers 409 for a paused site and 403 once the subscription has ended, but still reads', async () => {
      const { account, site, service } = await setup();
      await service.add(account.accountId, site.id, 'Which dentist is best?');
      await db.prisma.monitoredSite.update({ where: { id: site.id }, data: { status: 'paused' } });
      await expect(
        service.add(account.accountId, site.id, 'Another question here?'),
      ).rejects.toMatchObject({
        status: 409,
        code: 'SITE_NOT_ACTIVE',
      });
      const paused = await service.list(account.accountId, site.id);
      expect(paused.questions).toHaveLength(1);
      expect(paused.limits?.countedQuestions).toBe(0);

      await db.prisma.monitoredSite.update({ where: { id: site.id }, data: { status: 'active' } });
      await db.prisma.subscription.updateMany({
        where: { accountId: account.accountId },
        data: { status: 'canceled', accountActiveKey: null },
      });
      await expect(
        service.add(account.accountId, site.id, 'Another question here?'),
      ).rejects.toMatchObject({
        status: 403,
        code: 'MONITORING_NOT_AVAILABLE',
      });
      const ended = await service.list(account.accountId, site.id);
      expect(ended.limits).toBeNull();
      expect(ended.access.state).toBe('none');
      expect(ended.questions).toHaveLength(1);
    });

    it('lets a customer edit during the grace period but never generates', async () => {
      const { account, site, service } = await setup({
        status: 'past_due',
        pastDueSince: new Date('2027-01-18T00:00:00Z'),
      });
      const added = await service.add(account.accountId, site.id, 'Which dentist is best?');
      expect(added.access.state).toBe('grace');
      await expect(service.generate(account.accountId, site.id)).rejects.toMatchObject({
        status: 409,
        code: 'MONITORING_IN_GRACE',
      });
    });
  });

  describe('generation', () => {
    it('adds the generated questions with the first ones as priority, and records one of two generations', async () => {
      const model = modelStub(() => uniqueQuestions(6));
      const { account, site, service } = await setup({ tier: 'Pro', generation: model.deps });
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation).toEqual({ source: 'ai', added: 6, notice: null });
      expect(texts(response)).toHaveLength(6);
      expect(response.questions.every((question) => question.source === 'generated')).toBe(true);
      expect(response.questions.every((question) => question.isPriority)).toBe(true);
      expect(response.questions.map((question) => question.priorityRank)).toEqual([
        1, 2, 3, 4, 5, 6,
      ]);
      expect(response.limits).toMatchObject({ generationsAllowed: 2, generationsUsed: 1 });
      expect(model.state.calls).toBe(1);
    });

    it('stops the third generation of a service month and gives the slots back the next month', async () => {
      const model = modelStub((call) => uniqueQuestions(3, call * 10));
      const { account, site, service } = await setup({
        tier: 'Pro',
        billingPeriod: 'year',
        generation: model.deps,
      });
      await service.generate(account.accountId, site.id);
      const second = await service.generate(account.accountId, site.id);
      expect(second.limits?.generationsUsed).toBe(2);
      await expect(service.generate(account.accountId, site.id)).rejects.toMatchObject({
        status: 409,
        code: 'GENERATION_LIMIT_REACHED',
      });
      expect(model.state.calls).toBe(2);

      clock.set('2027-02-12T10:00:00Z');
      const next = await service.generate(account.accountId, site.id);
      expect(next.generation.source).toBe('ai');
      expect(next.limits?.generationsUsed).toBe(1);
    });

    it('keeps the slot rows until the service month is over, so a retention sweep cannot forget them', async () => {
      const model = modelStub(() => uniqueQuestions(2));
      const { account, site, service } = await setup({ generation: model.deps });
      await service.generate(account.accountId, site.id);
      const slot = await db.prisma.monitoringJob.findFirstOrThrow({
        where: { monitoredSiteId: site.id },
      });
      expect(slot).toMatchObject({ kind: 'question-generation', status: 'done' });
      expect(slot.finishedAt?.toISOString()).toBe('2027-02-10T12:00:00.000Z');
    });

    it('adds no more than the room that is left', async () => {
      const model = modelStub(() => uniqueQuestions(10));
      const { account, site, service } = await setup({ questionLimit: 4, generation: model.deps });
      await service.add(account.accountId, site.id, 'A question typed by hand?');
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation.added).toBe(3);
      expect(response.limits?.countedQuestions).toBe(4);
    });

    it('does not ask the model when the set is already full', async () => {
      const model = modelStub(() => uniqueQuestions(10));
      const { account, site, service } = await setup({ questionLimit: 1, generation: model.deps });
      await service.add(account.accountId, site.id, 'A question typed by hand?');
      await expect(service.generate(account.accountId, site.id)).rejects.toMatchObject({
        code: 'QUESTION_LIMIT_REACHED',
      });
      expect(model.state.calls).toBe(0);
    });

    it('falls back to templates with an honest notice while no ledger is wired, and keeps the generation', async () => {
      const failClosed: QuestionGenerationDeps = {
        ...modelStub(() => uniqueQuestions(3)).deps,
        ledger: new FailClosedSpendLedger(),
      };
      const { account, site, service } = await setup({
        industry: 'Dental clinic',
        region: 'Kyiv, Ukraine',
        generation: failClosed,
      });
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation).toMatchObject({ source: 'templates', notice: 'ai-unavailable' });
      expect(response.generation.added).toBe(10);
      expect(response.questions.every((question) => question.source === 'template')).toBe(true);
      expect(texts(response)).toContain('Which dental clinic in Kyiv would you recommend?');
      expect(response.limits?.generationsUsed).toBe(0);
    });

    it('uses templates when no generation is configured at all, or the customer has not accepted the notice', async () => {
      const unwired = await setup({ industry: 'Dental clinic' });
      const first = await unwired.service.generate(unwired.account.accountId, unwired.site.id);
      expect(first.generation).toMatchObject({ source: 'templates', notice: 'ai-unavailable' });

      const model = modelStub(() => uniqueQuestions(3));
      const noConsent = await setup({
        industry: 'Dental clinic',
        consent: false,
        generation: model.deps,
      });
      const second = await noConsent.service.generate(
        noConsent.account.accountId,
        noConsent.site.id,
      );
      expect(second.generation).toMatchObject({ source: 'templates', notice: 'ai-unavailable' });
      expect(model.state.calls).toBe(0);
    });

    it('says so when it can use neither the model nor a template', async () => {
      const { account, site, service } = await setup({ industry: 'Bakery' });
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation).toEqual({ source: 'none', added: 0, notice: 'no-niche' });
      expect(response.questions).toHaveLength(0);
    });

    it('does not repeat questions the set already has', async () => {
      const model = modelStub(() => ['Which dentist is best?', 'Which dentist is the cheapest?']);
      const { account, site, service } = await setup({ generation: model.deps });
      await service.add(account.accountId, site.id, 'which dentist is best');
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation.added).toBe(1);
      expect(texts(response)).toHaveLength(2);
    });
  });

  describe('generation slots and money', () => {
    const EMPTY_ANSWER = () => [] as readonly string[];

    it('keeps the slot of a paid answer with no usable question, so the cap of two holds', async () => {
      const model = modelStub(EMPTY_ANSWER);
      const { account, site, service } = await setup({
        tier: 'Pro',
        industry: 'Dental clinic',
        generation: model.deps,
      });
      const first = await service.generate(account.accountId, site.id);
      expect(first.generation.notice).toBe('ai-unusable');
      expect(first.limits?.generationsUsed).toBe(1);
      const second = await service.generate(account.accountId, site.id);
      expect(second.limits?.generationsUsed).toBe(2);
      await expect(service.generate(account.accountId, site.id)).rejects.toMatchObject({
        status: 409,
        code: 'GENERATION_LIMIT_REACHED',
      });
      expect(model.state.calls).toBe(2);
      expect(model.state.settled).toBe(2);
    });

    it('keeps the slot of a call that timed out or failed with a 5xx, which may have been billed', async () => {
      const model = modelStub(() => uniqueQuestions(3), {
        failWith: (call) =>
          call === 1
            ? new UnavailableError('OpenAI request timed out')
            : new UnavailableError('OpenAI HTTP 503'),
      });
      const { account, site, service } = await setup({
        tier: 'Pro',
        industry: 'Dental clinic',
        generation: model.deps,
      });
      expect((await service.generate(account.accountId, site.id)).limits?.generationsUsed).toBe(1);
      expect((await service.generate(account.accountId, site.id)).limits?.generationsUsed).toBe(2);
      await expect(service.generate(account.accountId, site.id)).rejects.toMatchObject({
        code: 'GENERATION_LIMIT_REACHED',
      });
      expect(model.state.calls).toBe(2);
      expect(model.state.released).toBe(0);
    });

    it('gives the slot back for a failure proven to be pre-billing, and says the generation was not used', async () => {
      const model = modelStub(() => uniqueQuestions(3), {
        failWith: (call) =>
          call <= 3 ? new UnavailableError('OpenAI rejected the request') : null,
      });
      const { account, site, service } = await setup({
        tier: 'Pro',
        industry: 'Dental clinic',
        generation: model.deps,
      });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await service.generate(account.accountId, site.id);
        expect(response.generation.notice).toBe('ai-unavailable');
        expect(response.limits?.generationsUsed).toBe(0);
      }
      expect(model.state.released).toBe(3);
      const real = await service.generate(account.accountId, site.id);
      expect(real.generation).toMatchObject({ source: 'ai', added: 3 });
      expect(real.limits?.generationsUsed).toBe(1);
    });

    it('does not turn a paid answer into an error when the site is paused during the call', async () => {
      let siteId = '';
      const model = modelStub(() => uniqueQuestions(4), {
        whileCalling: async () => {
          await db.prisma.monitoredSite.update({
            where: { id: siteId },
            data: { status: 'paused' },
          });
        },
      });
      const { account, site, service } = await setup({ generation: model.deps });
      siteId = site.id;
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation).toEqual({ source: 'ai', added: 0, notice: 'site-changed' });
      expect(response.questions).toHaveLength(0);
      expect(await db.prisma.monitoringJob.count({ where: { monitoredSiteId: site.id } })).toBe(1);
    });

    it('answers site-changed, not 404, when the site is removed during the call, and keeps the paid slot', async () => {
      let siteId = '';
      const model = modelStub(() => uniqueQuestions(4), {
        whileCalling: async () => {
          await db.prisma.monitoredSite.update({
            where: { id: siteId },
            data: { status: 'removed', removedAt: new Date('2027-01-20T10:00:00Z') },
          });
        },
      });
      const { account, site, service } = await setup({ generation: model.deps });
      siteId = site.id;
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation).toEqual({ source: 'ai', added: 0, notice: 'site-changed' });
      expect(response.site).toMatchObject({ id: site.id, status: 'removed' });
      expect(response.questions).toHaveLength(0);
      // The call was billed: the generation stays used and the reservation stays settled.
      expect(await db.prisma.monitoringJob.count({ where: { monitoredSiteId: site.id } })).toBe(1);
      expect(model.state.released).toBe(0);
      // A removed site is still not reachable by any other call.
      await expect(service.list(account.accountId, site.id)).rejects.toMatchObject({ status: 404 });
    });

    it('does not turn a paid answer into an error when the limit fills during the call', async () => {
      let accountId = '';
      let siteId = '';
      const model = modelStub(() => uniqueQuestions(4), {
        whileCalling: async () => {
          await db.prisma.monitoredQuestion.createMany({
            data: uniqueQuestions(3, 500).map((text, index) => ({
              monitoredSiteId: siteId,
              accountId,
              text,
              normalizedHash: `filled-${index}`,
              language: 'en',
              source: 'custom',
            })),
          });
        },
      });
      const { account, site, service } = await setup({ questionLimit: 3, generation: model.deps });
      accountId = account.accountId;
      siteId = site.id;
      const response = await service.generate(account.accountId, site.id);
      expect(response.generation).toEqual({ source: 'ai', added: 0, notice: 'limit-reached' });
      expect(response.limits).toMatchObject({ countedQuestions: 3, generationsUsed: 1 });
    });
  });

  describe('templates', () => {
    it('adds the niche templates in the site language, once, and fills the city', async () => {
      const { account, site, service } = await setup({
        industry: 'Стоматологія',
        region: 'Львів, Україна',
        language: 'uk',
      });
      const response = await service.addTemplates(account.accountId, site.id, {});
      expect(response.detectedNiche).toBe('dentistry');
      expect(response.generation).toMatchObject({ source: 'templates', added: 10, notice: null });
      expect(texts(response)).toContain('Яку стоматологічну клініку у місті Львів ви порадите?');
      const again = await service.addTemplates(account.accountId, site.id, {});
      expect(again.generation).toMatchObject({ added: 0, notice: 'nothing-new' });
      expect(again.questions).toHaveLength(10);
    });

    it('leaves out the city questions when the profile has no city, and lets the customer pick the niche', async () => {
      const { account, site, service } = await setup({});
      await expect(service.addTemplates(account.accountId, site.id, {})).rejects.toMatchObject({
        status: 409,
        code: 'NICHE_REQUIRED',
      });
      const response = await service.addTemplates(account.accountId, site.id, {
        nicheKey: 'car-service',
      });
      expect(response.generation.added).toBe(5);
      expect(texts(response).every((text) => !text.includes('{'))).toBe(true);
    });

    it('never offers Polish for a site that is not .pl', async () => {
      const { account, site, service } = await setup({ language: 'pl', industry: 'Dental clinic' });
      const response = await service.addTemplates(account.accountId, site.id, {});
      expect(response.site.marketLanguage).toBe('en');
      expect(response.questions.every((question) => question.language === 'en')).toBe(true);
    });
  });
});
