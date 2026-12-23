// What a paid scan records when two providers answer its visibility questions.
//
// The module used to ask one vendor, so "which assistant said this" was never a
// question the report had to answer. Now it is: every request, every stored
// answer and every unavailable row has to name the provider it belongs to, and
// a customer who only consented to one of them has to get exactly that one.

import { CURRENT_AI_PROCESSING_NOTICE_VERSION, GEO_EVALUATION_PROMPT_VERSION } from '@fluxradar/ai';
import { startFixtureSite, type FixtureSite } from '@fluxradar/crawler';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteAccountData } from '../data-retention.ts';
import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import { purchaseScan } from '../test-utils/purchase-scan.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { createDefaultAiProvider, GEO_VISIBILITY_PROVIDERS } from './geo.ts';
import { processScan } from './worker.ts';

type TestAgent = ReturnType<typeof request.agent>;

/** The notice the OpenAI questions were never disclosed under. */
const PREVIOUS_NOTICE_VERSION = 'core-ai-processing-notice-v3';

interface ScannedAccount {
  readonly accountId: string;
  readonly cookie: string;
  readonly scanId: string;
}

describe('a paid scan asked of two providers', () => {
  let fixture: FixtureSite;
  let db: TestDb;

  beforeAll(async () => {
    fixture = await startFixtureSite();
  });

  afterAll(async () => {
    await fixture.close();
  });

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.cleanup();
  });

  async function runPaidScan(
    email: string,
    consent: { providers: readonly string[]; noticeVersion: string },
  ): Promise<ScannedAccount> {
    const app = createApp({ prisma: db.prisma, autoProcess: false, logger: silentLogger });
    const agent: TestAgent = request.agent(app);
    const registration = await agent
      .post('/auth/register')
      .send({ email, password: 'correct-horse-1' });
    expect(registration.status).toBe(201);
    const cookie = registration.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
    // The profile carries context, so the discovery questions are generated and
    // each provider is asked more than the two fixed awareness questions.
    const profile = await agent.post('/profiles').set('Cookie', cookie).send({
      name: 'Fixture Site',
      domain: 'https://example.com',
      industry: 'Dental clinic',
      region: 'Kyiv',
      offerings: 'Implants and emergency appointments',
      targetAudience: 'Families looking for dental care',
      targetLanguages: 'Ukrainian, English',
    });
    expect(profile.status).toBe(201);
    const { scanId } = await purchaseScan(db.prisma, {
      siteProfileId: profile.body.data.id as string,
      plan: 'Basic',
      scope: { includeSubdomains: false, maxPages: 5 },
      aiConsent: {
        providers: consent.providers as ('anthropic' | 'openai')[],
        noticeVersion: consent.noticeVersion,
      },
    });
    await processScan(
      {
        prisma: db.prisma,
        logger: silentLogger,
        createAiProvider: (scan, siteProfile) =>
          createDefaultAiProvider(siteProfile.name, new URL(scan.domain).hostname),
        crawl: { originOverride: () => fixture.origin, dangerouslyAllowLoopback: true },
      },
      scanId,
    );
    return { accountId: registration.body.data.accountId as string, cookie, scanId };
  }

  async function geoModuleOf(scanId: string) {
    const module = await db.prisma.scanModule.findFirstOrThrow({
      where: { scanId, module: 'AI SEO / GEO' },
    });
    const metadata = JSON.parse(module.metadataJson ?? '{}') as {
      providerVisibility: {
        providers: readonly string[];
        webSearch: {
          discovery: boolean;
          closedBook: boolean;
          discoveryWithoutSearch: readonly string[];
        };
        requests: readonly {
          provider: string;
          status: string;
          reason?: string;
          aiRequestKey?: string;
          evaluation?: { status: string; aiRequestKey: string | null } | null;
        }[];
        visibilitySummary: {
          providers: readonly { provider: string; questionsAnswered: number }[];
        };
      };
    };
    return { module, visibility: metadata.providerVisibility };
  }

  it('asks every question of both providers and stores both answers', async () => {
    const { scanId } = await runPaidScan('two-providers@example.com', {
      providers: ['anthropic', 'openai'],
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
    });

    const { module, visibility } = await geoModuleOf(scanId);
    expect(module.runtimeStatus).toBe('Completed');
    expect(visibility.providers).toEqual([...GEO_VISIBILITY_PROVIDERS]);
    // A direct question is asked closed-book; only the discovery ones search.
    expect(visibility.webSearch).toEqual({
      discovery: true,
      closedBook: false,
      discoveryWithoutSearch: [],
    });

    const responses = await db.prisma.aiResponseRecord.findMany({ where: { scanId } });
    // The same questions twice over, once per vendor, and every one answered.
    expect(visibility.requests.every((entry) => entry.status === 'response')).toBe(true);
    const visibilityKeys = new Set(
      visibility.requests.map((entry) => entry.aiRequestKey).filter((key) => key !== undefined),
    );
    expect(visibilityKeys.size).toBe(visibility.requests.length);
    const shownRows = responses.filter((response) => visibilityKeys.has(response.aiRequestKey));
    expect(shownRows).toHaveLength(visibility.requests.length);
    const askedOf = (provider: string) =>
      shownRows.filter((response) => response.provider === provider).length;
    expect(askedOf('openai')).toBeGreaterThan(0);
    expect(askedOf('anthropic')).toBe(askedOf('openai'));
    // T6: both providers actually answered, so both get a visibility summary row.
    const summaryProviders = new Set(
      visibility.visibilitySummary.providers.map((entry) => entry.provider),
    );
    expect(summaryProviders).toEqual(new Set(['anthropic', 'openai']));
    for (const entry of visibility.visibilitySummary.providers) {
      expect(entry.questionsAnswered).toBe(askedOf(entry.provider));
    }
    // The generator's request and the evaluators' are billed and auditable, so
    // they are in the ledger — and deliberately not among the questions the
    // report shows.
    const ledgerOnly = responses.filter((response) => !visibilityKeys.has(response.aiRequestKey));
    expect(ledgerOnly.length).toBeGreaterThan(0);
    expect(ledgerOnly.every((response) => response.provider === 'anthropic')).toBe(true);
  });

  // Both vendors are asked the same questions, numbered from 1 again for each
  // of them, and a fixture answers both with the same words — which is exactly
  // what two real models do on a question with one obvious answer. The judge
  // runs on one provider under one rubric, so those two verdicts differed in
  // nothing the request key was derived from: one key, one reservation, and one
  // ai_response row upserted over itself for two paid exchanges.
  it('stores a separate evaluation for each of two identical answers', async () => {
    const { scanId } = await runPaidScan('identical-answers@example.com', {
      providers: ['anthropic', 'openai'],
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
    });

    const { visibility } = await geoModuleOf(scanId);
    const responses = await db.prisma.aiResponseRecord.findMany({ where: { scanId } });
    const answered = visibility.requests.filter((entry) => entry.status === 'response');

    // The premise: at least one question got the same answer from both vendors
    // under the same sequence number.
    const answerRows = responses.filter((response) =>
      response.promptVersion.startsWith('geo-questions-'),
    );
    const answeredWordForWordByBoth = answerRows.filter((row) =>
      answerRows.some((other) => other.rawText === row.rawText && other.provider !== row.provider),
    );
    expect(answeredWordForWordByBoth.length).toBeGreaterThan(1);

    // One verdict per answer, each with a key of its own.
    const judgeKeys = answered.map((entry) => entry.evaluation?.aiRequestKey ?? null);
    expect(judgeKeys.filter((key) => key === null)).toEqual([]);
    expect(new Set(judgeKeys).size).toBe(answered.length);

    // And one ledger row per verdict: a shared key would have left fewer rows
    // than exchanges, with no deletion reference for the ones it swallowed.
    const judgeRows = responses.filter(
      (response) => response.promptVersion === GEO_EVALUATION_PROMPT_VERSION,
    );
    expect(judgeRows).toHaveLength(answered.length);
    expect(new Set(judgeRows.map((row) => row.aiRequestKey))).toEqual(new Set(judgeKeys));
  });

  it('gives a scan bought under the previous notice only the provider it disclosed', async () => {
    const { cookie, scanId } = await runPaidScan('v3-consent@example.com', {
      providers: ['anthropic'],
      noticeVersion: PREVIOUS_NOTICE_VERSION,
    });

    const { module, visibility } = await geoModuleOf(scanId);
    // The entitlement still runs, and it still runs honestly: half the answers
    // are missing and the module says so instead of quietly asking anyway.
    expect(module.runtimeStatus).toBe('Partial');
    const openAiRequests = visibility.requests.filter((entry) => entry.provider === 'openai');
    expect(openAiRequests.length).toBeGreaterThan(0);
    expect(openAiRequests.every((entry) => entry.reason === 'ConsentMissing')).toBe(true);
    expect(
      visibility.requests
        .filter((entry) => entry.provider === 'anthropic')
        .every((entry) => entry.status === 'response'),
    ).toBe(true);

    const responses = await db.prisma.aiResponseRecord.findMany({ where: { scanId } });
    expect(responses.every((response) => response.provider === 'anthropic')).toBe(true);

    // The report has to say who did not answer, and an unavailable row has no
    // ai_response record to read the provider from.
    const app = createApp({ prisma: db.prisma, autoProcess: false, logger: silentLogger });
    const dashboard = await request(app).get(`/scans/${scanId}/dashboard`).set('Cookie', cookie);
    expect(dashboard.status).toBe(200);
    const observations = dashboard.body.data.geoObservations as readonly {
      status: string;
      provider: string | null;
    }[];
    const unavailable = observations.filter((observation) => observation.status === 'unavailable');
    expect(unavailable.length).toBeGreaterThan(0);
    expect(unavailable.every((observation) => observation.provider === 'openai')).toBe(true);

    // T6: a provider that never answered a question gets no visibility
    // summary row at all — not a green card, not an empty one.
    const geoVisibilitySummary = dashboard.body.data.geoVisibilitySummary as {
      providers: readonly { provider: string }[];
    } | null;
    expect(geoVisibilitySummary?.providers.map((entry) => entry.provider)).toEqual(['anthropic']);
  });

  it('deletes every stored answer of both providers with the account', async () => {
    const { accountId, scanId } = await runPaidScan('deleted@example.com', {
      providers: ['anthropic', 'openai'],
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
    });
    expect(await db.prisma.aiResponseRecord.count({ where: { scanId } })).toBeGreaterThan(1);

    await deleteAccountData(db.prisma, accountId);

    expect(await db.prisma.aiResponseRecord.count({ where: { scanId } })).toBe(0);
  });
});
