import {
  UnavailableError,
  capsFor,
  classifyProviderFailure,
  validateNormalizedResponse,
  type AiProvider,
  type AiRequest,
} from '@fluxradar/ai';
import { MONITORING_ENGINES, type MonitoringEngine } from '@fluxradar/contracts';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_MONITORING_MODELS } from '../config.ts';
import { ENGINE_MODEL_KEY, buildEngineRequest, inputAllowanceFor } from './engine-requests.ts';
import { GeminiNoSearchProvider, GeminiSearchRefusedError } from './engines.ts';
import {
  FAKE_SCRIPT_NAMES,
  FakeAnswerProvider,
  FakeExtractionProvider,
  fakeScript,
  isFakeScriptName,
  lazyFakeFixtures,
  loadFakeFixtures,
  renderFixture,
  type FakeAnswerContext,
  type FakeEngineScript,
} from './fake-engines.ts';
import { parseExtractionText } from './extraction.ts';

const BRAND = { name: 'Smile Studio', domain: 'smile-studio.test' };
const fixtures = lazyFakeFixtures();

function contextOf(
  engine: MonitoringEngine,
  overrides: Partial<FakeAnswerContext> = {},
): FakeAnswerContext {
  return {
    engine,
    cadence: 'weekly',
    periodKey: '2026-W40',
    questionId: 'q1',
    attempt: 1,
    language: 'en',
    brand: BRAND,
    ...overrides,
  };
}

function requestOf(engine: MonitoringEngine, context: FakeAnswerContext): AiRequest {
  return buildEngineRequest(engine, {
    runId: 'run1',
    questionId: context.questionId,
    text: 'Which dentist in Lviv is best for braces?',
    language: context.language,
    attempt: context.attempt,
    sequence: 1,
  });
}

function providerOf(script: FakeEngineScript, context: FakeAnswerContext) {
  const engine = context.engine;
  const request = requestOf(engine, context);
  const provider = new FakeAnswerProvider({
    script,
    context,
    provider: request.provider,
    modelId: DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY[engine]],
    fixtures,
  });
  return { provider, request };
}

async function answer(
  script: FakeEngineScript,
  engine: MonitoringEngine,
  overrides: Partial<FakeAnswerContext> = {},
) {
  const context = contextOf(engine, overrides);
  const { provider, request } = providerOf(script, context);
  const response = await provider.send(request, 'prompt');
  return { response, request };
}

describe('fake scripts', () => {
  it('are pure: the same name and seed give the same script, and none reads a file', () => {
    for (const name of FAKE_SCRIPT_NAMES) {
      expect(fakeScript(name, 'seed')).toEqual(fakeScript(name, 'seed'));
      expect(isFakeScriptName(name)).toBe(true);
    }
    expect(isFakeScriptName('nope')).toBe(false);
    expect(fakeScript('steady', 'a').seed).not.toBe(fakeScript('steady', 'b').seed);
  });

  it('describe what their names promise', () => {
    expect(fakeScript('steady').failures).toEqual({});
    expect(fakeScript('flip').flipWeek).not.toBeNull();
    expect(fakeScript('model-switch').modelSwitch).toMatchObject({ engine: 'chatgpt' });
    expect(Object.keys(fakeScript('failures').failures).sort()).toEqual(
      [...MONITORING_ENGINES].sort(),
    );
    expect(fakeScript('over-bound').usageFactor).toBeGreaterThan(1);
    // The week a change starts from can be moved, and is still pure.
    expect(fakeScript('flip', 'seed', '2027-W03').flipWeek).toBe('2027-W03');
    expect(fakeScript('model-switch', 'seed', '2027-W03').modelSwitch?.fromPeriod).toBe('2027-W03');
    expect(fakeScript('flip', 'seed', '2027-W03')).toEqual(fakeScript('flip', 'seed', '2027-W03'));
    expect(fakeScript('steady').usageFactor).toBeLessThan(1);
  });
});

describe('fixtures', () => {
  it('are read on the first answer and not before, and once', async () => {
    const load = vi.fn(loadFakeFixtures);
    const lazy = lazyFakeFixtures(load);
    expect(load).not.toHaveBeenCalled();
    const context = contextOf('chatgpt');
    const request = requestOf('chatgpt', context);
    const provider = new FakeAnswerProvider({
      script: fakeScript('steady'),
      context,
      provider: 'openai',
      modelId: DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY.chatgpt],
      fixtures: lazy,
    });
    expect(load).not.toHaveBeenCalled();
    await provider.send(request, 'prompt');
    await provider.send(request, 'prompt');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('render the real brand and domain into text and citations', () => {
    const bank = loadFakeFixtures();
    const fixture = bank.answers.find((entry) => entry.id === 'en-list-brand-2');
    if (fixture === undefined) throw new Error('fixture missing');
    const rendered = renderFixture(fixture, {
      name: 'Acme Dental',
      domain: 'https://www.acme.test/',
    });
    expect(rendered.text).toContain('Acme Dental');
    expect(rendered.text).toContain('acme.test');
    expect(rendered.text).not.toContain('{{');
    expect(rendered.citations[0]?.url).toBe('https://acme.test/braces');
  });

  it('cover both languages and every kind the plan names', () => {
    const bank = loadFakeFixtures();
    const kinds = new Set(bank.answers.map((entry) => entry.kind));
    for (const kind of ['list', 'bullets', 'table', 'prose', 'dont-know', 'refusal']) {
      expect(kinds.has(kind), kind).toBe(true);
    }
    for (const engine of MONITORING_ENGINES) {
      for (const mentions of [true, false]) {
        const usable = bank.answers.filter(
          (entry) =>
            entry.fakeEligible !== false &&
            entry.refusal !== true &&
            entry.mentionsBrand === mentions &&
            (entry.engines === undefined ? engine !== 'gemini' : entry.engines.includes(engine)),
        );
        expect(usable.length, `${engine} ${mentions}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('answers', () => {
  it('are the same for the same inputs and differ across questions', async () => {
    const script = fakeScript('steady', 'seed');
    const first = await answer(script, 'chatgpt');
    const again = await answer(script, 'chatgpt');
    expect(again.response).toEqual(first.response);
    const texts = new Set<string>();
    for (let index = 0; index < 20; index += 1) {
      const other = await answer(script, 'chatgpt', { questionId: `q${index}` });
      texts.add(other.response.rawText);
    }
    expect(texts.size).toBeGreaterThan(1);
  });

  it('stay within the contract at the default usage, for every engine, with the engine allowance', async () => {
    const script = fakeScript('steady');
    for (const engine of MONITORING_ENGINES) {
      const { response, request } = await answer(script, engine);
      expect(
        validateNormalizedResponse(response, capsFor(request), {
          inputAllowanceTokens: inputAllowanceFor(request),
        }),
      ).toEqual([]);
      expect(response.createdAt).toBe('2026-01-01T00:00:00.000Z');
    }
  });

  it('break the contract under the over-bound script', async () => {
    for (const engine of MONITORING_ENGINES) {
      const { response, request } = await answer(fakeScript('over-bound'), engine);
      expect(
        validateNormalizedResponse(response, capsFor(request), {
          inputAllowanceTokens: inputAllowanceFor(request),
        }),
      ).not.toEqual([]);
    }
  });

  it('give Gemini no citations and no search, and the others their sources', async () => {
    const gemini = await answer(fakeScript('steady'), 'gemini');
    expect(gemini.response.citations).toEqual([]);
    expect(gemini.response.usage.searchUnits).toBeUndefined();
    expect(gemini.request.webSearch).toBeUndefined();
    let cited = 0;
    for (let index = 0; index < 10; index += 1) {
      const chat = await answer(fakeScript('steady'), 'chatgpt', { questionId: `s${index}` });
      cited += chat.response.citations.length;
      expect(chat.response.usage.searchUnits).toBeGreaterThanOrEqual(1);
    }
    expect(cited).toBeGreaterThan(0);
  });

  it('mention the brand about as often as the script says, and keep a question stable', async () => {
    const script: FakeEngineScript = {
      ...fakeScript('steady', 'rate'),
      mentionRate: { chatgpt: 0.5 },
    };
    let mentioned = 0;
    const total = 200;
    for (let index = 0; index < total; index += 1) {
      const { response } = await answer(script, 'chatgpt', { questionId: `q${index}` });
      if (response.rawText.includes(BRAND.name)) mentioned += 1;
    }
    expect(mentioned / total).toBeGreaterThan(0.35);
    expect(mentioned / total).toBeLessThan(0.65);
    const week1 = await answer(script, 'chatgpt', { periodKey: '2026-W40' });
    const week2 = await answer(script, 'chatgpt', { periodKey: '2026-W41' });
    expect(week2.response.rawText.includes(BRAND.name)).toBe(
      week1.response.rawText.includes(BRAND.name),
    );
  });

  it('flip: from the flip week some questions invert, and before it none does', async () => {
    const script = fakeScript('flip', 'flip');
    let changed = 0;
    for (let index = 0; index < 60; index += 1) {
      const questionId = `q${index}`;
      const before = await answer(script, 'chatgpt', { questionId, periodKey: '2026-W49' });
      const steady = await answer(fakeScript('steady', 'flip'), 'chatgpt', {
        questionId,
        periodKey: '2026-W49',
      });
      expect(before.response.rawText.includes(BRAND.name)).toBe(
        steady.response.rawText.includes(BRAND.name),
      );
      const after = await answer(script, 'chatgpt', { questionId, periodKey: '2026-W51' });
      if (
        after.response.rawText.includes(BRAND.name) !== before.response.rawText.includes(BRAND.name)
      ) {
        changed += 1;
      }
    }
    expect(changed).toBeGreaterThan(5);
    expect(changed).toBeLessThan(40);
  });

  it('model-switch: reports another model from its period, only for its engine', async () => {
    const script = fakeScript('model-switch');
    const before = await answer(script, 'chatgpt', { periodKey: '2026-W49' });
    const after = await answer(script, 'chatgpt', { periodKey: '2026-W50' });
    const other = await answer(script, 'gemini', { periodKey: '2026-W50' });
    expect(before.response.modelId).toBe(DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY.chatgpt]);
    expect(after.response.modelId).toBe(`${DEFAULT_MONITORING_MODELS.openai}-2027-01-04`);
    expect(other.response.modelId).toBe(DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY.gemini]);
  });

  it('failures: fail in the three ways, repeatably, and differently on a re-ask', async () => {
    const script = fakeScript('failures', 'fail');
    const outcomes = { pre: 0, maybe: 0, refused: 0, ok: 0 };
    for (let index = 0; index < 300; index += 1) {
      const context = contextOf('chatgpt', { questionId: `q${index}` });
      const { provider, request } = providerOf(script, context);
      try {
        const response = await provider.send(request, 'prompt');
        outcomes[response.finishReason === 'safety' ? 'refused' : 'ok'] += 1;
        const { provider: again } = providerOf(script, context);
        expect((await again.send(request, 'prompt')).finishReason).toBe(response.finishReason);
      } catch (error) {
        expect(error).toBeInstanceOf(UnavailableError);
        outcomes[classifyProviderFailure(error) === 'pre-billing' ? 'pre' : 'maybe'] += 1;
      }
    }
    expect(outcomes.pre).toBeGreaterThan(5);
    expect(outcomes.maybe).toBeGreaterThan(5);
    expect(outcomes.refused).toBeGreaterThan(0);
    expect(outcomes.ok).toBeGreaterThan(150);
  });

  it('refusals carry a refusal fixture', async () => {
    const script: FakeEngineScript = {
      ...fakeScript('steady'),
      failures: { chatgpt: { preBilling: 0, maybeBilled: 0, refused: 1 } },
    };
    const { response } = await answer(script, 'chatgpt');
    expect(response.finishReason).toBe('safety');
  });

  it('answer in the question language and fall back to English for the rest', async () => {
    const uk = await answer(fakeScript('steady'), 'chatgpt', { language: 'uk' });
    expect(uk.response.rawText).toMatch(/[іїєа-я]/u);
    const pl = await answer(fakeScript('steady'), 'chatgpt', { language: 'pl' });
    expect(pl.response.rawText).toMatch(/[a-z]/u);
  });
});

describe('the no-search wrapper in front of a fake engine', () => {
  it('refuses a google request that carries web search before the fake is reached', async () => {
    const send = vi.fn();
    const inner = { config: { provider: 'google' }, send } as unknown as AiProvider;
    const wrapped = new GeminiNoSearchProvider(inner);
    const request = { ...requestOf('gemini', contextOf('gemini')), webSearch: true } as AiRequest;
    await expect(wrapped.send(request, 'prompt')).rejects.toBeInstanceOf(GeminiSearchRefusedError);
    expect(send).not.toHaveBeenCalled();
  });

  it('lets the other engines search and Gemini ask without search', async () => {
    const send = vi.fn(async () => {
      throw new UnavailableError('stop here');
    });
    const wrapped = new GeminiNoSearchProvider({ config: {}, send } as unknown as AiProvider);
    for (const engine of MONITORING_ENGINES) {
      await expect(wrapped.send(requestOf(engine, contextOf(engine)), 'p')).rejects.toBeInstanceOf(
        UnavailableError,
      );
    }
    expect(send).toHaveBeenCalledTimes(MONITORING_ENGINES.length);
  });
});

describe('fake extraction', () => {
  async function extract(text: string, script = fakeScript('steady')) {
    const provider = new FakeExtractionProvider({
      script,
      modelId: DEFAULT_MONITORING_MODELS.extraction,
      fixtures,
    });
    const request = {
      scanId: 'mon:run1',
      provider: 'openai',
      question: text,
      keyIdentity: 'extract:h',
      sequence: 0,
      brandFacts: [],
      pageTitles: [],
      reasoningMode: 'disabled',
    } as unknown as AiRequest;
    return provider.send(request, 'prompt');
  }

  it('lists the businesses and the linked domains of an answer text', async () => {
    const response = await extract(
      'Try DentCare or Bright Teeth Clinic. See https://www.dentalux.test/prices and https://dentcare.test/x.',
    );
    const lists = parseExtractionText(response.rawText);
    expect(lists?.businesses.map((entry) => entry.name).sort()).toEqual([
      'Bright Teeth Clinic',
      'DentCare',
      'Dentalux',
    ]);
    expect([...(lists?.sourceDomains ?? [])].sort()).toEqual(['dentalux.test', 'dentcare.test']);
  });

  it('comes back unreadable now and then under the failures script, and never under steady', async () => {
    let unreadable = 0;
    for (let index = 0; index < 100; index += 1) {
      const request = await extract(`DentCare ${index}`, fakeScript('failures', `x${index}`));
      if (parseExtractionText(request.rawText) === null) unreadable += 1;
    }
    expect(unreadable).toBeGreaterThan(0);
    expect(parseExtractionText((await extract('DentCare')).rawText)).not.toBeNull();
  });
});
