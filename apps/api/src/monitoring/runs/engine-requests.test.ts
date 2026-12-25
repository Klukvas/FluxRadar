import {
  AnthropicProvider,
  GeminiProvider,
  OpenAiProvider,
  PerplexityAgentProvider,
  buildPrompt,
  estimateTokens,
  type AiRequest,
} from '@fluxradar/ai';
import { MONITORING_ENGINES, type MonitoringEngine } from '@fluxradar/contracts';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_MONITORING_MODELS, monitoringPrices, monitoringTiers } from '../config.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { boundInputTokens, requestBoundMicroUsd } from '../costs/request-bound.ts';
import {
  ENGINE_MODEL_KEY,
  INSTRUCTION_TOKEN_LIMIT,
  MonitoringBoundsError,
  allInstructionTexts,
  buildEngineRequest,
  buildExtractionRequest,
  checkEngineBounds,
  computeEngineBounds,
  instructionTokens,
} from './engine-requests.ts';

const prices = createPriceTable(monitoringPrices().models);
const models = { ...DEFAULT_MONITORING_MODELS };
const INPUT = {
  runId: 'run1',
  questionId: 'q1',
  text: 'Which dentist in Lviv is best for braces?',
  language: 'en',
  attempt: 1,
  sequence: 3,
};

function boundOf(request: AiRequest, modelId: string): number {
  const price = prices.priceFor(modelId);
  if (price === null) throw new Error(`no price for ${modelId}`);
  return requestBoundMicroUsd(request, price);
}

describe('answer requests', () => {
  it('carry the question and fixed instructions, and nothing about the brand or the site', () => {
    for (const engine of MONITORING_ENGINES) {
      const request = buildEngineRequest(engine, INPUT);
      expect(request).toMatchObject({
        scanId: 'mon:run1',
        question: INPUT.text,
        brandFacts: [],
        pageTitles: [],
        sequence: 3,
        keyIdentity: `q1:${engine}:1`,
      });
      expect(request.responseSchema).toBeUndefined();
    }
  });

  it('never ask Gemini to search, and ask every other engine to', () => {
    for (const engine of MONITORING_ENGINES) {
      const request = buildEngineRequest(engine, INPUT);
      if (engine === 'gemini') {
        expect(request.webSearch).toBeUndefined();
        expect(request.reasoningMode).toBe('disabled');
        expect(request.caps?.maxSearchUnits).toBe(0);
      } else {
        expect(request.webSearch).toBe(true);
      }
    }
  });

  it('use the per-engine caps of PLAN-5', () => {
    expect(buildEngineRequest('chatgpt', INPUT).caps).toMatchObject({
      maxSearchUnits: 1,
      maxOutputTokens: 2000,
      maxReasoningUnits: 0,
      maxInputTokens: 1500,
    });
    expect(buildEngineRequest('perplexity', INPUT).caps).toMatchObject({
      maxSearchUnits: 2,
      maxSearchContentTokens: 4000,
      maxOutputTokens: 1000,
    });
    expect(buildEngineRequest('gemini', INPUT).caps).toMatchObject({
      maxOutputTokens: 1000,
      maxReasoningUnits: 0,
    });
    expect(buildEngineRequest('claude', INPUT)).toMatchObject({
      reasoningMode: 'disabled',
      caps: { maxSearchUnits: 1, maxOutputTokens: 1000 },
    });
  });

  it('fit the 1,500-token prompt cap with the longest question, in every language', () => {
    const longQuestion = 'Яка стоматологія у Львові найкраща для лікування дітей? '
      .repeat(6)
      .slice(0, 300);
    for (const language of ['uk', 'en', 'ru', 'pl']) {
      for (const engine of MONITORING_ENGINES) {
        const prompt = buildPrompt(
          buildEngineRequest(engine, { ...INPUT, text: longQuestion, language }),
        );
        expect(prompt.truncated).toBe(false);
        expect(estimateTokens(prompt.promptText)).toBeLessThanOrEqual(1500);
      }
    }
  });

  it('answer an unknown language with the English instructions', () => {
    expect(buildEngineRequest('chatgpt', { ...INPUT, language: 'de' }).systemInstructions).toBe(
      buildEngineRequest('chatgpt', INPUT).systemInstructions,
    );
  });
});

// L7: the OpenAI adapter sends the instructions twice, and both copies must fit
// the per-step overhead the bounds reserve.
describe('instructions', () => {
  it.each(allInstructionTexts())(
    '$name is at most 300 tokens at one per three characters',
    ({ text }) => {
      expect(instructionTokens(text)).toBeLessThanOrEqual(INSTRUCTION_TOKEN_LIMIT);
      expect(text.length).toBeGreaterThan(100);
    },
  );

  it('cover every question language with a searching and a recall text', () => {
    const names = allInstructionTexts().map((entry) => entry.name);
    for (const language of ['uk', 'en', 'ru', 'pl']) {
      expect(names).toContain(`search:${language}`);
      expect(names).toContain(`recall:${language}`);
    }
  });

  it('tell the searching engines to search and cite, and Gemini not to invent sources', () => {
    expect(buildEngineRequest('chatgpt', INPUT).systemInstructions).toMatch(/Search the web/);
    expect(buildEngineRequest('chatgpt', INPUT).systemInstructions).toMatch(/200 words/);
    expect(buildEngineRequest('gemini', INPUT).systemInstructions).not.toMatch(/Search the web/);
    expect(buildEngineRequest('gemini', INPUT).systemInstructions).toMatch(/no web access/);
  });
});

// COSTS.md section 3. Perplexity ($0.0094) and Gemini ($0.0113) are printed
// rounded to a tenth of a cent there; the exact figures are 9,375 and 11,250.
describe('per-answer bounds (COSTS.md section 3)', () => {
  const request = (engine: MonitoringEngine) => buildEngineRequest(engine, INPUT);
  const model = (engine: MonitoringEngine) => models[ENGINE_MODEL_KEY[engine]];

  it('ChatGPT 13,100 over 21,000 billed input tokens', () => {
    expect(boundInputTokens(request('chatgpt'))).toBe(21_000);
    expect(boundOf(request('chatgpt'), model('chatgpt'))).toBe(13_100);
  });

  it('Perplexity 9,375 (9,400) over 19,500 billed input tokens', () => {
    expect(boundInputTokens(request('perplexity'))).toBe(19_500);
    const bound = boundOf(request('perplexity'), model('perplexity'));
    expect(bound).toBe(9_375);
    expect(Math.round(bound / 100) * 100).toBe(9_400);
  });

  it('Gemini 11,250 (11,300) over 2,500 billed input tokens', () => {
    expect(boundInputTokens(request('gemini'))).toBe(2_500);
    const bound = boundOf(request('gemini'), model('gemini'));
    expect(bound).toBe(11_250);
    expect(Math.round(bound / 100) * 100).toBe(11_300);
  });

  it('Claude 62,000 over 21,000 billed input tokens', () => {
    expect(boundInputTokens(request('claude'))).toBe(21_000);
    expect(boundOf(request('claude'), model('claude'))).toBe(62_000);
  });

  it('extraction 650', () => {
    const extraction = buildExtractionRequest({ runId: 'run1', answerHash: 'h', text: 'a' });
    expect(boundInputTokens(extraction)).toBe(4_000);
    expect(boundOf(extraction, models.extraction)).toBe(650);
  });

  it('computeEngineBounds reports the same figures and the cadence tolerances', () => {
    expect(computeEngineBounds(models, prices)).toEqual({
      answer: { chatgpt: 13_100, perplexity: 9_375, gemini: 11_250, claude: 62_000 },
      extraction: 650,
      costliestWeekly: 13_750,
      costliestMonthly: 62_650,
    });
  });
});

describe('extraction requests', () => {
  it('carry the answer text only: no brand, no competitor, no site', () => {
    const request = buildExtractionRequest({
      runId: 'run1',
      answerHash: 'abc',
      text: 'Smile Studio and DentCare are good.',
    });
    expect(request).toMatchObject({
      provider: 'openai',
      question: 'Smile Studio and DentCare are good.',
      brandFacts: [],
      pageTitles: [],
      keyIdentity: 'extract:abc',
      reasoningMode: 'disabled',
    });
    expect(request.webSearch).toBeUndefined();
    expect(buildPrompt(request).promptText).not.toMatch(/brand|competitor|tracked/i);
  });
});

// What each adapter really puts on the wire for these requests.
describe('what the adapters send', () => {
  function stubFetch(body: unknown): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }
  const sent = (fetcher: ReturnType<typeof stubFetch>): Record<string, unknown> =>
    JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;

  it('ChatGPT: one search, low effort, and no search_context_size (D-C44)', async () => {
    const fetcher = stubFetch({
      id: 'r1',
      model: 'gpt-6-luna',
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'A.' }] }],
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    const provider = new OpenAiProvider({ apiKey: 'k', modelId: models.openai, fetcher });
    await provider.send(buildEngineRequest('chatgpt', INPUT), 'prompt');

    const body = sent(fetcher);
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      max_output_tokens: 2000,
      max_tool_calls: 1,
      reasoning: { effort: 'low' },
      tools: [{ type: 'web_search' }],
    });
    expect(JSON.stringify(body)).not.toContain('search_context_size');
  });

  it('Gemini: no tool of any kind, thinking budget 0, 1,000 output tokens', async () => {
    const fetcher = stubFetch({
      candidates: [{ content: { parts: [{ text: 'A.' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    });
    const provider = new GeminiProvider({ apiKey: 'k', modelId: models.google, fetcher });
    await provider.send(buildEngineRequest('gemini', INPUT), 'prompt');

    const body = sent(fetcher);
    expect(body).not.toHaveProperty('tools');
    expect(JSON.stringify(body)).not.toMatch(/googleSearch|grounding/i);
    expect(body).toMatchObject({
      generationConfig: { maxOutputTokens: 1000, thinkingConfig: { thinkingBudget: 0 } },
    });
  });

  it('Claude: one search use, thinking off, 1,000 output tokens', async () => {
    const fetcher = stubFetch({
      id: 'm1',
      model: 'claude-sonnet-5',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'A.' }],
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    const provider = new AnthropicProvider({ apiKey: 'k', modelId: models.anthropic, fetcher });
    await provider.send(buildEngineRequest('claude', INPUT), 'prompt');

    expect(sent(fetcher)).toMatchObject({
      max_tokens: 1000,
      thinking: { type: 'disabled' },
      tools: [expect.objectContaining({ max_uses: 1 })],
    });
  });

  it('Perplexity: fast search with a 4,000-token context, two steps, 1,000 output tokens', async () => {
    const fetcher = stubFetch({
      id: 'p1',
      model: 'perplexity/sonar',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'A.' }] }],
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    const provider = new PerplexityAgentProvider({
      apiKey: 'k',
      modelId: models.perplexity,
      fetcher,
    });
    await provider.send(buildEngineRequest('perplexity', INPUT), 'prompt');

    expect(sent(fetcher)).toMatchObject({
      model: 'perplexity/sonar',
      max_output_tokens: 1000,
      max_steps: 2,
      tools: [{ type: 'web_search', search_type: 'fast', max_tokens: 4000 }],
    });
  });
});

// L6 / D-C55
describe('checkEngineBounds', () => {
  const tiers = monitoringTiers();

  it('passes with the shipped defaults', () => {
    expect(() => checkEngineBounds({ models, tiers, prices })).not.toThrow();
  });

  it('refuses a pricier model override, naming the engine', () => {
    const pricier = { ...models, openai: 'gpt-5.6-luna' };
    try {
      checkEngineBounds({ models: pricier, tiers, prices });
      expect.unreachable('the override should be refused');
    } catch (error) {
      expect(error).toBeInstanceOf(MonitoringBoundsError);
      const { problems } = error as MonitoringBoundsError;
      expect(problems.join('\n')).toMatch(/Pro weekly worst case/);
      expect(problems.join('\n')).toContain('chatgpt gpt-5.6-luna');
    }
  });

  it('refuses a model without a price, naming the engine', () => {
    expect(() =>
      checkEngineBounds({ models: { ...models, google: 'gemini-unknown' }, tiers, prices }),
    ).toThrow(/gemini: model "gemini-unknown" has no price/);
    expect(() =>
      checkEngineBounds({ models: { ...models, extraction: 'nope' }, tiers, prices }),
    ).toThrow(/extraction: model "nope" has no price/);
  });

  it('allows an excess below one answer and refuses one of a whole answer', () => {
    const base = tiers.tiers.Pro;
    const worstWeekly = 2_140_500;
    const withBudget = (weeklyRunBoundMicroUsd: number) => ({
      ...tiers,
      tiers: { ...tiers.tiers, Pro: { ...base, weeklyRunBoundMicroUsd } },
    });
    expect(() =>
      checkEngineBounds({ models, tiers: withBudget(worstWeekly - 13_749), prices }),
    ).not.toThrow();
    expect(() =>
      checkEngineBounds({ models, tiers: withBudget(worstWeekly - 13_750), prices }),
    ).toThrow(MonitoringBoundsError);
  });
});
