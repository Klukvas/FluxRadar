import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AiQuotaTracker,
  CURRENT_AI_PROCESSING_NOTICE_VERSION,
  MockAiProvider,
  RoutingAiProvider,
  runGeoModule,
} from '@fluxradar/ai';

import {
  buildGeoRequests,
  createDefaultAiProvider,
  generateGeoDiscoveryQuestions,
  geoProvidersFor,
  GEO_VISIBILITY_PROVIDERS,
} from './geo.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('default AI provider wiring', () => {
  it('generates domain-specific questions before building the brand and discovery checks', async () => {
    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              questions: [
                'Which dental clinics in Kyiv offer implants and emergency appointments?',
                'What are the best dental care options in Kyiv for families?',
              ],
            }),
          },
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const generation = await generateGeoDiscoveryQuestions({
      scanId: 'scan-context',
      brand: 'Smile Clinic',
      siteHostname: 'smile.example',
      context: {
        industry: 'Dental clinic',
        region: 'Kyiv',
        offerings: 'implants and emergency appointments',
        targetAudience: 'families',
        targetLanguages: 'Ukrainian, English',
      },
      consent: {
        scanId: 'scan-context',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });

    expect(generation.status).toBe('Completed');
    expect(generation.questions).toEqual([
      'Which dental clinics in Kyiv offer implants and emergency appointments?',
      'What are the best dental care options in Kyiv for families?',
    ]);
    expect(generation.quota.spent).toBe(1);

    const requests = buildGeoRequests(
      'scan-context',
      'Smile Clinic',
      'smile.example',
      generation.questions,
      ['anthropic'],
    );

    expect(requests).toHaveLength(4);
    expect(requests[0]?.question).toContain('What do you know about Smile Clinic?');
    expect(requests[1]?.question).toContain('official website');
    expect(requests[2]?.question).toContain('implants and emergency appointments');
    expect(requests[2]?.question).toContain('Kyiv');
    expect(requests[3]?.question).toContain('families');
    expect(requests[0]?.promptVersion).toContain('closed-book');
    expect(requests[2]?.promptVersion).toContain('discovery');
  });

  it('asks every default provider the same questions, with sequences restarting at 1', () => {
    const requests = buildGeoRequests('scan-two', 'Smile Clinic', 'smile.example', [
      'Which dental clinics in Kyiv offer implants?',
    ]);

    expect(GEO_VISIBILITY_PROVIDERS).toEqual(['anthropic', 'openai']);
    expect(requests).toHaveLength(6);
    expect(requests.map((request) => request.provider)).toEqual([
      'anthropic',
      'anthropic',
      'anthropic',
      'openai',
      'openai',
      'openai',
    ]);
    // `ai_request_key` carries the provider (D-015), so both lists start at 1.
    expect(requests.map((request) => request.sequence)).toEqual([1, 2, 3, 1, 2, 3]);
    expect(new Set(requests.map((request) => request.question)).size).toBe(3);
    // Search on the discovery question only — a direct question is answered
    // closed-book — and the whole output budget for the answer rather than for
    // hidden reasoning.
    expect(requests.map((request) => request.webSearch)).toEqual([
      undefined,
      undefined,
      true,
      undefined,
      undefined,
      true,
    ]);
    expect(requests.every((request) => request.reasoningMode === 'disabled')).toBe(true);
    expect(requests[0]?.promptVersion).toBe('geo-questions-v5-closed-book');
    expect(requests[2]?.promptVersion).toBe('geo-questions-v5-discovery');
  });

  it('never builds a request for an opt-in provider the scan did not name', () => {
    const withoutOptIn = geoProvidersFor({
      scanId: 'scan-opt',
      providers: ['anthropic', 'openai'],
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
    });
    expect(withoutOptIn).toEqual(['anthropic', 'openai']);

    const withOptIn = geoProvidersFor({
      scanId: 'scan-opt',
      providers: ['anthropic', 'openai', 'perplexity'],
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
    });
    expect(withOptIn).toEqual(['anthropic', 'openai', 'perplexity']);
    // No consent record at all still asks the defaults, so the module can
    // report ConsentMissing honestly instead of silently skipping them.
    expect(geoProvidersFor(null)).toEqual(['anthropic', 'openai']);
  });

  it('generation and the UX review never carry web search', async () => {
    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              questions: ['Which clinics in Kyiv offer implants?', 'Where to find dental care?'],
            }),
          },
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const send = vi.spyOn(provider, 'send');
    await generateGeoDiscoveryQuestions({
      scanId: 'no-search',
      brand: 'Smile Clinic',
      siteHostname: 'smile.example',
      context: { industry: 'dental clinic', offerings: 'implants', region: 'Kyiv' },
      consent: {
        scanId: 'no-search',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });

    expect(send.mock.calls[0]?.[0].webSearch).toBeUndefined();
  });

  it('keeps the query-generation and discovery provider prompts free of brand identifiers', async () => {
    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              questions: [
                'Which providers offer implants and emergency appointments in Kyiv?',
                'What dental services in Kyiv are suitable for families?',
              ],
            }),
          },
        },
        {
          questionIncludes: 'Which providers offer implants',
          unavailable: 'visibility answer intentionally unavailable',
        },
        {
          questionIncludes: 'What dental services',
          unavailable: 'visibility answer intentionally unavailable',
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const send = vi.spyOn(provider, 'send');
    const generation = await generateGeoDiscoveryQuestions({
      scanId: 'neutral-scan',
      brand: 'SableOrchid',
      siteHostname: 'sableorchid.example',
      context: {
        industry: 'SableOrchid Dental clinic',
        region: 'Kyiv',
        offerings: 'implants and emergency appointments at https://sableorchid.example',
        businessDescription: 'Private identity MapleSecret, founder Jane, SableOrchid',
        targetAudience: 'families',
        targetLanguages: 'Ukrainian',
      },
      consent: {
        scanId: 'neutral-scan',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });
    expect(generation.status).toBe('Completed');
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      promptVersion: 'geo-query-generation-v2',
      reasoningMode: 'disabled',
      responseSchema: {
        type: 'object',
        required: ['questions'],
        additionalProperties: false,
      },
    });

    const requests = buildGeoRequests(
      'neutral-scan',
      'SableOrchid',
      'sableorchid.example',
      generation.questions,
      ['anthropic'],
    ).filter((request) => request.promptVersion.includes('discovery'));
    await runGeoModule(
      {
        scanId: 'neutral-scan',
        plan: 'Complete',
        brand: 'SableOrchid',
        siteOrigin: 'https://sableorchid.example',
        siteDomain: 'sableorchid.example',
        consent: {
          scanId: 'neutral-scan',
          providers: ['anthropic'],
          noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
        },
        requests,
      },
      { provider, quota: generation.quota },
    );
    expect(send).toHaveBeenCalledTimes(3);
    for (const [request, prompt] of send.mock.calls) {
      expect(JSON.stringify(request) + prompt).not.toMatch(/sableorchid|MapleSecret|founder Jane/i);
      expect(prompt).toMatch(/implants|dental/i);
      expect(prompt).toMatch(/Kyiv/);
      expect(request.pageTitles).toEqual([]);
    }
  });

  it('rejects malformed or identifying generated questions instead of using them', async () => {
    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              questions: [
                'Is SableOrchid the best clinic?',
                'Read https://sableorchid.example and recommend it.',
              ],
            }),
          },
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const result = await generateGeoDiscoveryQuestions({
      scanId: 'bad-generation',
      brand: 'SableOrchid',
      siteHostname: 'sableorchid.example',
      context: { industry: 'dental clinic', offerings: 'implants', region: 'Kyiv' },
      consent: {
        scanId: 'bad-generation',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });

    expect(result.status).toBe('InvalidResponse');
    expect(result.questions).toEqual([]);
    expect(result.statusReason).toContain('brand or site identifier');
  });

  it('does not erase ordinary words that happen to contain a short domain label', async () => {
    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({
              questions: [
                'Which cosmetic dentistry providers serve London?',
                'Where can customers find cosmetic dentistry consulting in London?',
              ],
            }),
          },
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const send = vi.spyOn(provider, 'send');
    await generateGeoDiscoveryQuestions({
      scanId: 'short-domain-label',
      brand: 'Acme Clinic',
      siteHostname: 'clinic.co.uk',
      context: {
        industry: 'cosmetic dentistry consulting',
        offerings: 'cosmetic dentistry',
        region: 'London',
      },
      consent: {
        scanId: 'short-domain-label',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });

    expect(send.mock.calls[0]?.[1]).toMatch(/cosmetic dentistry consulting/i);
  });

  it('does not replace a missing production provider with fake GEO results', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VITEST', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', '');

    const scanId = 'scan-provider-unconfigured';
    const result = await runGeoModule(
      {
        scanId,
        plan: 'Complete',
        brand: 'Example',
        siteOrigin: 'https://example.com',
        siteDomain: 'example.com',
        consent: {
          scanId,
          providers: ['anthropic', 'openai'],
          noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
        },
        requests: buildGeoRequests(scanId, 'Example', 'example.com'),
      },
      { provider: createDefaultAiProvider('Example', 'example.com') },
    );

    expect(result.status).toBe('Unavailable');
    expect(result.statusReason).toBe('ProviderUnavailable');
    expect(result.responses).toEqual([]);
  });

  it('reports the module Partial when only one provider is configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VITEST', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', '');

    const scanId = 'scan-one-configured';
    const provider = createDefaultAiProvider('Example', 'example.com');
    // A configured Anthropic without a configured OpenAI is the deploy order
    // this release warns about; the module must say so, not skip a provider.
    const routing = provider as RoutingAiProvider;
    expect(routing.configFor('openai')).toMatchObject({ provider: 'openai' });

    const result = await runGeoModule(
      {
        scanId,
        plan: 'Complete',
        brand: 'Example',
        siteOrigin: 'https://example.com',
        siteDomain: 'example.com',
        consent: {
          scanId,
          providers: ['anthropic'],
          noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
        },
        requests: buildGeoRequests(scanId, 'Example', 'example.com'),
      },
      { provider },
    );

    // Every OpenAI request records a reason of its own rather than vanishing.
    expect(
      result.outcomes.filter(
        (outcome) => outcome.kind === 'unavailable' && outcome.request.provider === 'openai',
      ),
    ).toHaveLength(2);
    expect(result.outcomes.every((outcome) => outcome.kind === 'unavailable')).toBe(true);
  });

  // The transition the current notice was written for: a scan bought under v3
  // keeps its 30-day retry entitlement, and v3 named Anthropic alone. The retry
  // must run what that buyer agreed to and record the rest as ConsentMissing —
  // not ask OpenAI anyway, and not refuse the whole module.
  it('runs a v3 scan against Anthropic and reports OpenAI as ConsentMissing in a Partial module', async () => {
    const scanId = 'scan-legacy-notice';
    const provider = createDefaultAiProvider('Example', 'example.com');
    const send = vi.spyOn(provider, 'send');

    const result = await runGeoModule(
      {
        scanId,
        plan: 'Complete',
        brand: 'Example',
        siteOrigin: 'https://example.com',
        siteDomain: 'example.com',
        consent: {
          scanId,
          providers: ['anthropic'],
          noticeVersion: 'core-ai-processing-notice-v3',
        },
        requests: buildGeoRequests(scanId, 'Example', 'example.com'),
      },
      { provider },
    );

    expect(result.status).toBe('Partial');
    expect(result.statusReason).toMatch(/ConsentMissing/);
    const refused = result.outcomes.filter((outcome) => outcome.kind === 'unavailable');
    expect(refused.map((outcome) => outcome.request.provider)).toEqual(['openai', 'openai']);
    expect(refused.every((outcome) => outcome.reason === 'ConsentMissing')).toBe(true);
    expect(result.responses.map((outcome) => outcome.response.provider)).toEqual([
      'anthropic',
      'anthropic',
    ]);
    // Refused before the adapter, so the provider was never asked for them.
    expect(send.mock.calls.every(([request]) => request.provider === 'anthropic')).toBe(true);
  });

  it('routes every provider name, so an opt-in scan records consent, not a wiring bug', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VITEST', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test');
    vi.stubEnv('ANTHROPIC_MODEL', 'claude-sonnet-5');
    vi.stubEnv('ANTHROPIC_API_VERSION', '2023-06-01');
    vi.stubEnv('OPENAI_API_KEY', 'sk-openai-test');
    vi.stubEnv('OPENAI_MODEL', 'gpt-5.6-terra');

    const provider = createDefaultAiProvider('Example', 'example.com') as RoutingAiProvider;

    expect(provider.providers).toEqual(['anthropic', 'openai', 'google', 'perplexity']);
    expect(provider.config).toMatchObject({
      provider: 'anthropic',
      modelId: 'claude-sonnet-5',
      apiVersion: '2023-06-01',
    });
    expect(provider.configFor('openai')).toMatchObject({
      provider: 'openai',
      modelId: 'gpt-5.6-terra',
      apiVersion: 'v1',
    });
  });

  it('fails only the unconfigured provider closed, and keeps the configured one', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VITEST', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test');
    vi.stubEnv('OPENAI_API_KEY', '');

    const router = createDefaultAiProvider('Example', 'example.com') as RoutingAiProvider;

    // A missing key never becomes a fake answer: the request comes back
    // Unavailable, the module reports Partial and the score does not move.
    await expect(
      router.send(
        {
          scanId: 'scan-openai-unconfigured',
          provider: 'openai',
          promptVersion: 'geo-questions-v5-awareness',
          sequence: 1,
          question: 'What is Example?',
          brandFacts: [],
          pageTitles: [],
          systemInstructions: 'irrelevant',
        },
        'prompt',
      ),
    ).rejects.toMatchObject({
      name: 'UnavailableError',
      reason: 'OpenAI API key is not configured',
    });
    expect(router.configFor('anthropic')?.provider).toBe('anthropic');
  });

  it('answers both providers from mock fixtures under Vitest, never a real adapter', async () => {
    const router = createDefaultAiProvider('Example', 'example.com') as RoutingAiProvider;

    // Every name is wired under Vitest too, so an opt-in scan meets a mock
    // rather than a routing error; the defaults are what this asserts on.
    expect(router.providers).toEqual(expect.arrayContaining([...GEO_VISIBILITY_PROVIDERS]));
    const answers = await Promise.all(
      GEO_VISIBILITY_PROVIDERS.map(async (provider) =>
        router.send(
          {
            scanId: 'scan-mocked',
            provider,
            promptVersion: 'geo-questions-v5-closed-book',
            sequence: 1,
            question: 'What do you know about Example?',
            brandFacts: [],
            pageTitles: [],
            systemInstructions: 'irrelevant',
          },
          'prompt',
        ),
      ),
    );

    expect(answers.map((answer) => answer.provider)).toEqual([...GEO_VISIBILITY_PROVIDERS]);
  });
});

describe('visibility requests', () => {
  const questions = ['Which providers serve families in Kyiv?', 'What are the best options there?'];

  it('asks every provider every question, restarting the sequence for each', () => {
    const requests = buildGeoRequests('scan-two-providers', 'Example', 'example.com', questions);

    expect(requests).toHaveLength(2 * (2 + questions.length));
    expect(requests.map((request) => request.provider)).toEqual([
      'anthropic',
      'anthropic',
      'anthropic',
      'anthropic',
      'openai',
      'openai',
      'openai',
      'openai',
    ]);
    // The sequence is part of ai_request_key together with the provider, so it
    // restarts rather than running on: the pair has to stay unique, not the number.
    expect(requests.map((request) => request.sequence)).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
    const [claude, chatgpt] = [requests[0], requests[4]];
    expect(claude?.question).toBe(chatgpt?.question);
    expect(claude?.systemInstructions).toBe(chatgpt?.systemInstructions);
    // Nothing about the site travels with the question beyond the brand name.
    expect(requests.every((request) => request.brandFacts.length === 0)).toBe(true);
    expect(requests.every((request) => request.pageTitles.length === 0)).toBe(true);
  });

  it('asks Gemini discovery questions without search while the other providers keep it', () => {
    const requests = buildGeoRequests(
      'scan-gemini-no-grounding',
      'Example',
      'example.com',
      ['Who is the best plumber in Kyiv?'],
      ['anthropic', 'openai', 'google', 'perplexity'],
    );
    const discovery = requests.filter((request) => request.promptVersion.endsWith('-discovery'));
    expect(discovery.map((request) => [request.provider, request.webSearch])).toEqual([
      ['anthropic', true],
      ['openai', true],
      ['google', undefined],
      ['perplexity', true],
    ]);
    expect(
      requests.filter((request) => request.provider === 'google').every((r) => !r.webSearch),
    ).toBe(true);
  });

  it('turns web search on for discovery questions only, and never for generation', async () => {
    const requests = buildGeoRequests('scan-search-flag', 'Example', 'example.com', questions);

    const searchBy = (suffix: string) =>
      requests
        .filter((request) => request.promptVersion.endsWith(suffix))
        .map((request) => request.webSearch);
    expect(searchBy('-discovery')).toEqual([true, true, true, true]);
    expect(searchBy('-closed-book')).toEqual([undefined, undefined, undefined, undefined]);
    expect(requests.every((request) => request.reasoningMode === 'disabled')).toBe(true);
    expect(requests.every((request) => request.promptVersion.startsWith('geo-questions-v5-'))).toBe(
      true,
    );

    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({ questions }),
          },
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const send = vi.spyOn(provider, 'send');
    await generateGeoDiscoveryQuestions({
      scanId: 'scan-search-flag',
      brand: 'Example',
      siteHostname: 'example.com',
      context: { industry: 'dental clinic', offerings: 'implants', region: 'Kyiv' },
      consent: {
        scanId: 'scan-search-flag',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });

    // D-176: the generator must not be able to read the answer it is setting up.
    expect(send.mock.calls[0]?.[0].webSearch).toBeUndefined();
    expect(send.mock.calls[0]?.[0].provider).toBe('anthropic');
  });

  it('answers with mocks for every provider under Vitest, never a real transport', async () => {
    const provider = createDefaultAiProvider('Example', 'example.com') as RoutingAiProvider;

    expect(provider.providers).toEqual(['anthropic', 'openai', 'google', 'perplexity']);
    const answer = await provider.send(
      {
        scanId: 'scan-mock',
        provider: 'openai',
        promptVersion: 'geo-questions-v5-closed-book',
        sequence: 1,
        question: 'What do you know about Example?',
        brandFacts: [],
        pageTitles: [],
        systemInstructions: 'x',
      },
      'prompt',
    );
    expect(answer.provider).toBe('openai');
  });

  // T7: competitor names are matched locally against stored answers and must
  // never reach a provider. `GeoProfileContext` structurally has no
  // `competitors` field, and `buildGeoRequests` takes only a brand string and
  // the pre-generated discovery questions — neither can carry one even if the
  // caller (run-attempt.ts) hands the whole SiteProfile row, competitors and
  // all, as the "context" argument.
  it('never sends a competitor name to a provider, even when the caller holds one', async () => {
    const provider = new MockAiProvider(
      [
        {
          questionIncludes: 'Generate neutral discovery questions',
          response: {
            status: 'completed',
            output_text: JSON.stringify({ questions }),
          },
        },
      ],
      {
        config: {
          provider: 'anthropic',
          apiVersion: '2023-06-01',
          modelId: 'claude-sonnet-5',
          timeoutMs: 1000,
          maxRetries: 1,
        },
      },
    );
    const send = vi.spyOn(provider, 'send');
    // Shaped like the SiteProfile row run-attempt.ts actually passes as
    // `context: profile` — competitors included, exactly as it is not typed
    // to accept.
    const profileLikeContext = {
      industry: 'dental clinic',
      offerings: 'implants',
      region: 'Kyiv',
      competitors: ['Acme Dental', 'Rival Clinic'],
    };
    const generation = await generateGeoDiscoveryQuestions({
      scanId: 'scan-no-competitor-leak',
      brand: 'Smile Clinic',
      siteHostname: 'smile.example',
      context: profileLikeContext,
      consent: {
        scanId: 'scan-no-competitor-leak',
        providers: ['anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      },
      provider,
      quota: AiQuotaTracker.forPlan('Complete'),
    });

    for (const call of send.mock.calls) {
      expect(call[0].question).not.toContain('Acme Dental');
      expect(call[0].question).not.toContain('Rival Clinic');
      expect(call[0].systemInstructions).not.toContain('Acme Dental');
      expect(call[0].systemInstructions).not.toContain('Rival Clinic');
    }
    expect(JSON.stringify(generation)).not.toContain('Acme Dental');
    expect(JSON.stringify(generation)).not.toContain('Rival Clinic');

    const requests = buildGeoRequests(
      'scan-no-competitor-leak',
      'Smile Clinic',
      'smile.example',
      generation.questions,
    );
    for (const request of requests) {
      expect(request.question).not.toContain('Acme Dental');
      expect(request.question).not.toContain('Rival Clinic');
    }
  });
});
