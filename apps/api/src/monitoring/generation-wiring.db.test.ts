// Question generation as the API serves it: the configured provider behind the rate
// limiter, the database ledger behind the provider, and templates when neither can
// be used. Nothing here reaches a real provider.

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addProfile, buildMonitoringApp, signInWithProfile } from '../test-utils/monitoring-app.ts';
import { seedSubscription } from '../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { createMonitoringProvider } from './ai-factory.ts';
import { DEFAULT_MONITORING_MODELS } from './config.ts';
import { RateLimitedProvider, type ProviderRateLimiter } from './queue/provider-limiter.ts';

const CONSENT_NOTICE = 'monitoring-processing-notice-v1';

describe('question generation through the API', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function activeSite(app: Express) {
    const user = await signInWithProfile(app, 'owner@example.com');
    const subscription = await seedSubscription(db.prisma, {
      accountId: user.accountId,
      tier: 'Pro',
    });
    await db.prisma.monitoringConsent.create({
      data: {
        accountId: user.accountId,
        providersJson: JSON.stringify(['openai']),
        noticeVersion: CONSENT_NOTICE,
        acceptedAt: new Date('2027-01-10T12:00:00Z'),
      },
    });
    await db.prisma.siteProfile.update({
      where: { id: user.profileId },
      data: { industry: 'Dental clinic' },
    });
    const activated = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', user.cookie)
      .send({ siteProfileId: user.profileId });
    expect(activated.status).toBe(201);
    return { user, subscription, siteId: activated.body.data.id as string };
  }

  const generate = (app: Express, cookie: string, siteId: string) =>
    request(app)
      .post(`/monitoring/sites/${siteId}/questions/generate`)
      .set('Cookie', cookie)
      .send({});

  async function generationCommitted(subscriptionId: string): Promise<number> {
    const row = await db.prisma.monitoringBudget.findFirst({
      where: { subscriptionId, kind: 'generation' },
    });
    return Number(row?.committedMicroUsd ?? 0n);
  }

  it('writes generated questions and books their cost, with MONITORING_PROVIDERS=fake and no keys', async () => {
    const app = buildMonitoringApp(db.prisma, { env: { MONITORING_PROVIDERS: 'fake' } });
    const { user, subscription, siteId } = await activeSite(app);

    const response = await generate(app, user.cookie, siteId);

    expect(response.status).toBe(200);
    expect(response.body.data.generation).toMatchObject({ source: 'ai', notice: null });
    expect(response.body.data.generation.added).toBeGreaterThan(0);
    // The ledger opened this period's generation money on demand and took the call's cost.
    expect(await generationCommitted(subscription.id)).toBeGreaterThan(0);
  });

  it('gives a site above the month’s frozen site limit its own allowance (D-C22)', async () => {
    const app = buildMonitoringApp(db.prisma, { env: { MONITORING_PROVIDERS: 'fake' } });
    const { user, subscription, siteId } = await activeSite(app);
    // The month opened with one site's allowance in the account's generation budget.
    await db.prisma.subscription.update({
      where: { id: subscription.id },
      data: { tier: 'Monitor', siteLimit: 1, questionLimit: 25 },
    });
    expect((await generate(app, user.cookie, siteId)).body.data.generation.source).toBe('ai');
    expect((await generate(app, user.cookie, siteId)).body.data.generation.source).toBe('ai');
    const spentOnFirstSite = await generationCommitted(subscription.id);
    // The first site used what its allowance gave; what is left cannot cover another call.
    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId: subscription.id, kind: 'generation' },
      data: { capMicroUsd: BigInt(spentOnFirstSite + 100) },
    });

    // An upgrade mid-month: the new site was not part of the month's frozen terms.
    await db.prisma.subscription.update({
      where: { id: subscription.id },
      data: { tier: 'Pro', siteLimit: 3, questionLimit: 100 },
    });
    const secondProfileId = await addProfile(app, user, 'https://second.example.com');
    const second = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', user.cookie)
      .send({ siteProfileId: secondProfileId });
    expect(second.status).toBe(201);

    const response = await generate(app, user.cookie, second.body.data.id as string);

    expect(response.body.data.generation.source).toBe('ai');
    expect(await generationCommitted(subscription.id)).toBeGreaterThan(spentOnFirstSite);
  });

  it('falls back to templates and spends nothing when the provider has no key', async () => {
    const app = buildMonitoringApp(db.prisma);
    const { user, subscription, siteId } = await activeSite(app);

    const response = await generate(app, user.cookie, siteId);

    expect(response.status).toBe(200);
    expect(response.body.data.generation.source).not.toBe('ai');
    expect(response.body.data.generation.notice).toBe('ai-unavailable');
    expect(await generationCommitted(subscription.id)).toBe(0);
  });
});

describe('the monitoring provider', () => {
  it('waits for the provider rate limit before every call', async () => {
    const calls: string[] = [];
    const limiter = {
      acquire: vi.fn(async (provider: string) => {
        calls.push(`acquire:${provider}`);
      }),
      penalize: vi.fn(),
      succeeded: vi.fn(() => {
        calls.push('succeeded');
      }),
    } as unknown as ProviderRateLimiter;
    const provider = createMonitoringProvider({
      mode: 'fake',
      models: DEFAULT_MONITORING_MODELS,
      limiter,
    });
    expect(provider).toBeInstanceOf(RateLimitedProvider);

    const { buildGenerationRequest } = await import('./questions/generate.ts');
    const generationRequest = buildGenerationRequest(
      {
        industry: 'dentistry',
        region: null,
        offerings: null,
        targetAudience: null,
        businessDescription: null,
        language: 'en',
      },
      5,
      'qgen-1',
    );
    const answer = await provider.send(generationRequest, generationRequest.question);

    expect(JSON.parse(answer.rawText).questions.length).toBeGreaterThan(0);
    expect(calls).toEqual(['acquire:openai', 'succeeded']);
  });

  it('refuses to answer without a key, and never builds a real transport in a test process', async () => {
    const limiter = {
      acquire: async () => undefined,
      penalize: () => undefined,
      succeeded: () => undefined,
    } as unknown as ProviderRateLimiter;
    const provider = createMonitoringProvider({
      mode: 'real',
      models: DEFAULT_MONITORING_MODELS,
      limiter,
      environment: { OPENAI_API_KEY: 'sk-test-not-used', NODE_ENV: 'test' },
    });
    const { buildGenerationRequest } = await import('./questions/generate.ts');
    const generationRequest = buildGenerationRequest(
      {
        industry: null,
        region: null,
        offerings: null,
        targetAudience: null,
        businessDescription: null,
        language: 'en',
      },
      5,
      'qgen-2',
    );
    await expect(provider.send(generationRequest, generationRequest.question)).rejects.toThrow(
      /API key is not configured/,
    );
  });
});
