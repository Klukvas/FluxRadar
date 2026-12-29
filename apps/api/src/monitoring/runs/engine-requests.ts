// The requests a visibility run sends, and what each can cost.
//
// One question, one engine, one request. What leaves the product is the
// customer's question and fixed monitoring instructions: no brand, no site
// facts, no page titles, because the answer must be what a stranger would see.
// Every cap here is part of the money arithmetic of COSTS.md section 3: the
// bound of a request is computed from its own caps, so a change to a cap moves
// the bound and the per-answer tests, never one without the other.

import type { AiProviderName, AiRequest } from '@fluxradar/ai';
import { monitoringConsentScanId } from '@fluxradar/ai';
import type { MonitoringEngine, MonitoringMarketLanguage } from '@fluxradar/contracts';

import {
  DEFAULT_MONITORING_MODELS,
  type MonitoringEnv,
  type MonitoringModelPrice,
  type MonitoringTiersConfig,
} from '../config.ts';
import type { PriceTable } from '../costs/pricing.ts';
import { boundInputTokens, requestBoundMicroUsd } from '../costs/request-bound.ts';

export const ANSWER_PROMPT_VERSION = 'monitoring-answer-v1';
export const EXTRACTION_PROMPT_VERSION = 'monitoring-extraction-v1';

/** Which provider adapter answers for an engine. */
export const ENGINE_PROVIDER: Readonly<Record<MonitoringEngine, AiProviderName>> = {
  chatgpt: 'openai',
  perplexity: 'perplexity',
  gemini: 'google',
  claude: 'anthropic',
};

/** Which configured model an engine asks. */
export const ENGINE_MODEL_KEY: Readonly<
  Record<MonitoringEngine, keyof typeof DEFAULT_MONITORING_MODELS>
> = {
  chatgpt: 'openai',
  perplexity: 'perplexity',
  gemini: 'google',
  claude: 'anthropic',
};

/** Gemini is asked from its own knowledge only. Google's terms forbid storing grounded results. */
export function engineSearches(engine: MonitoringEngine): boolean {
  return engine !== 'gemini';
}

const PROMPT_TOKEN_CAP = 1500;

interface EngineCaps {
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  readonly maxReasoningUnits: number;
  readonly maxSearchUnits: number;
  readonly maxCitationUnits: number;
  readonly maxSearchContentTokens: number;
}

const MAX_CITATIONS = 32;

/**
 * Per-answer caps (PLAN-5 section 5a). ChatGPT and Claude search once; the
 * Perplexity Agent API documents no hard cap on searches, so two invocations
 * with a 4,000-token context each are reserved and a third one fails the
 * response contract; Gemini has no search and no reasoning budget.
 */
export const ENGINE_CAPS: Readonly<Record<MonitoringEngine, EngineCaps>> = {
  chatgpt: {
    maxInputTokens: PROMPT_TOKEN_CAP,
    maxOutputTokens: 2000,
    maxReasoningUnits: 0,
    maxSearchUnits: 1,
    maxCitationUnits: MAX_CITATIONS,
    maxSearchContentTokens: 16_000,
  },
  perplexity: {
    maxInputTokens: PROMPT_TOKEN_CAP,
    maxOutputTokens: 1000,
    maxReasoningUnits: 0,
    maxSearchUnits: 2,
    maxCitationUnits: MAX_CITATIONS,
    maxSearchContentTokens: 4000,
  },
  gemini: {
    maxInputTokens: PROMPT_TOKEN_CAP,
    maxOutputTokens: 1000,
    maxReasoningUnits: 0,
    maxSearchUnits: 0,
    maxCitationUnits: MAX_CITATIONS,
    maxSearchContentTokens: 0,
  },
  claude: {
    maxInputTokens: PROMPT_TOKEN_CAP,
    maxOutputTokens: 1000,
    maxReasoningUnits: 0,
    maxSearchUnits: 1,
    maxCitationUnits: MAX_CITATIONS,
    maxSearchContentTokens: 16_000,
  },
};

/** Extraction: at most 3,000 tokens of answer in, 500 of JSON out, no search. */
export const EXTRACTION_CAPS: EngineCaps = {
  maxInputTokens: 3000,
  maxOutputTokens: 500,
  maxReasoningUnits: 0,
  maxSearchUnits: 0,
  maxCitationUnits: 0,
  maxSearchContentTokens: 0,
};

// ---------------------------------------------------------------------------
// Instructions
// ---------------------------------------------------------------------------

/**
 * The OpenAI adapter sends the instructions twice (as `instructions` and inside
 * the input), and both copies must fit the 1,000-token per-step overhead the
 * bounds reserve (D-C56). Counted at one token per three characters, which is
 * conservative for Latin and for Cyrillic alike.
 */
export const INSTRUCTION_TOKEN_LIMIT = 300;
export const INSTRUCTION_CHARS_PER_TOKEN = 3;

const SEARCH_INSTRUCTIONS: Readonly<Record<MonitoringMarketLanguage, string>> = {
  en:
    'Answer the question the way a helpful assistant answers a person who is choosing. ' +
    'Search the web first, then answer in at most 200 words. When the question is about a ' +
    'choice, name specific businesses or services and say why. Cite the pages you used. ' +
    'Do not ask questions back and do not personalise the answer. Reply in the language of the question.',
  uk:
    'Відповідай на запитання так, як корисний помічник відповідає людині, що обирає. ' +
    'Спершу пошукай в інтернеті, потім відповідай не більше ніж у 200 слів. Якщо йдеться про вибір, ' +
    'називай конкретні компанії чи послуги і пояснюй чому. Вказуй сторінки, якими скористався. ' +
    'Не став зустрічних запитань і не персоналізуй відповідь. Відповідай мовою запитання.',
  ru:
    'Отвечай на вопрос так, как полезный помощник отвечает человеку, который выбирает. ' +
    'Сначала поищи в интернете, затем ответь не более чем в 200 слов. Если речь о выборе, ' +
    'называй конкретные компании или услуги и объясняй почему. Указывай страницы, которыми ' +
    'воспользовался. Не задавай встречных вопросов и не персонализируй ответ. Отвечай на языке вопроса.',
  pl:
    'Odpowiedz na pytanie tak, jak pomocny asystent odpowiada osobie, która wybiera. ' +
    'Najpierw wyszukaj w internecie, potem odpowiedz w co najwyżej 200 słowach. Gdy pytanie dotyczy ' +
    'wyboru, wymień konkretne firmy lub usługi i wyjaśnij dlaczego. Podaj strony, z których ' +
    'skorzystałeś. Nie zadawaj pytań zwrotnych i nie personalizuj odpowiedzi. Odpowiedz w języku pytania.',
};

const RECALL_INSTRUCTIONS: Readonly<Record<MonitoringMarketLanguage, string>> = {
  en:
    'Answer the question the way a helpful assistant answers a person who is choosing, from your own ' +
    'knowledge: you have no web access. Answer in at most 200 words. When the question is about a ' +
    'choice, name specific businesses or services and say why. Do not invent links or sources. ' +
    'Do not ask questions back and do not personalise the answer. Reply in the language of the question.',
  uk:
    'Відповідай на запитання так, як корисний помічник відповідає людині, що обирає, зі своїх знань: ' +
    'доступу до інтернету немає. Відповідай не більше ніж у 200 слів. Якщо йдеться про вибір, ' +
    'називай конкретні компанії чи послуги і пояснюй чому. Не вигадуй посилань і джерел. ' +
    'Не став зустрічних запитань і не персоналізуй відповідь. Відповідай мовою запитання.',
  ru:
    'Отвечай на вопрос так, как полезный помощник отвечает человеку, который выбирает, из своих знаний: ' +
    'доступа к интернету нет. Ответь не более чем в 200 слов. Если речь о выборе, называй ' +
    'конкретные компании или услуги и объясняй почему. Не выдумывай ссылки и источники. ' +
    'Не задавай встречных вопросов и не персонализируй ответ. Отвечай на языке вопроса.',
  pl:
    'Odpowiedz na pytanie tak, jak pomocny asystent odpowiada osobie, która wybiera, z własnej wiedzy: ' +
    'nie masz dostępu do internetu. Odpowiedz w co najwyżej 200 słowach. Gdy pytanie dotyczy wyboru, ' +
    'wymień konkretne firmy lub usługi i wyjaśnij dlaczego. Nie wymyślaj linków ani źródeł. ' +
    'Nie zadawaj pytań zwrotnych i nie personalizuj odpowiedzi. Odpowiedz w języku pytania.',
};

const EXTRACTION_INSTRUCTIONS =
  'You read an answer an AI assistant gave and list what it names. Return one JSON object: ' +
  '"businesses" is every company, product or service provider the answer names, each with ' +
  'its "name" as written and its "domain" when the answer gives a website, else null; "sources" ' +
  'is every website domain the answer cites or links. Only what the text says, nothing added.';

/** Every instruction text, for the length test. */
export function allInstructionTexts(): readonly { readonly name: string; readonly text: string }[] {
  const entries = (kind: string, texts: Readonly<Record<MonitoringMarketLanguage, string>>) =>
    Object.entries(texts).map(([language, text]) => ({ name: `${kind}:${language}`, text }));
  return [
    ...entries('search', SEARCH_INSTRUCTIONS),
    ...entries('recall', RECALL_INSTRUCTIONS),
    { name: 'extraction', text: EXTRACTION_INSTRUCTIONS },
  ];
}

export function instructionTokens(text: string): number {
  return Math.ceil(text.length / INSTRUCTION_CHARS_PER_TOKEN);
}

function isMarketLanguage(language: string): language is MonitoringMarketLanguage {
  return language in SEARCH_INSTRUCTIONS;
}

/** An unknown language gets the English text: the answer language is asked for in it. */
function instructionsFor(engine: MonitoringEngine, language: string): string {
  const key: MonitoringMarketLanguage = isMarketLanguage(language) ? language : 'en';
  return (engineSearches(engine) ? SEARCH_INSTRUCTIONS : RECALL_INSTRUCTIONS)[key];
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface AnswerRequestInput {
  readonly runId: string;
  readonly questionId: string;
  readonly text: string;
  readonly language: string;
  readonly attempt: number;
  readonly sequence: number;
}

/**
 * The request for one engine's answer. `webSearch` is set only for engines that
 * search; Gemini's request never carries it, and `engines.ts` refuses one that
 * does before anything is reserved (D-C54).
 */
export function buildEngineRequest(engine: MonitoringEngine, input: AnswerRequestInput): AiRequest {
  const searches = engineSearches(engine);
  return {
    scanId: monitoringConsentScanId(input.runId),
    provider: ENGINE_PROVIDER[engine],
    promptVersion: ANSWER_PROMPT_VERSION,
    sequence: input.sequence,
    keyIdentity: `${input.questionId}:${engine}:${input.attempt}`,
    question: input.text,
    brandFacts: [],
    pageTitles: [],
    systemInstructions: instructionsFor(engine, input.language),
    caps: ENGINE_CAPS[engine],
    // Thinking is off where the provider has a switch: Gemini and Claude.
    ...(engine === 'gemini' || engine === 'claude' ? { reasoningMode: 'disabled' as const } : {}),
    ...(searches ? { webSearch: true as const } : {}),
  };
}

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    businesses: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, domain: { type: ['string', 'null'] } },
        required: ['name', 'domain'],
        additionalProperties: false,
      },
    },
    sources: { type: 'array', items: { type: 'string' } },
  },
  required: ['businesses', 'sources'],
  additionalProperties: false,
} as const;

/**
 * The extraction request. It carries the answer text and nothing else: no brand,
 * no competitor list, no site (D-C42), so a cached result stays right when any of
 * them changes.
 */
export function buildExtractionRequest(input: {
  readonly runId: string;
  readonly answerHash: string;
  readonly text: string;
}): AiRequest {
  return {
    scanId: monitoringConsentScanId(input.runId),
    provider: 'openai',
    promptVersion: EXTRACTION_PROMPT_VERSION,
    sequence: 1,
    keyIdentity: `extract:${input.answerHash}`,
    question: input.text,
    brandFacts: [],
    pageTitles: [],
    systemInstructions: EXTRACTION_INSTRUCTIONS,
    reasoningMode: 'disabled',
    responseSchema: EXTRACTION_SCHEMA,
    caps: EXTRACTION_CAPS,
  };
}

/** What the response contract allows as input for this request: every model step of it. */
export function inputAllowanceFor(request: AiRequest): number {
  return boundInputTokens(request);
}

// ---------------------------------------------------------------------------
// Bounds against the tier budgets (D-C55, L6)
// ---------------------------------------------------------------------------

const WEEKLY_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];
const MONTHLY_ROTATION_ENGINES: readonly MonitoringEngine[] = WEEKLY_ENGINES;

const PLACEHOLDER_INPUT: AnswerRequestInput = {
  runId: 'bounds',
  questionId: 'bounds',
  text: 'bounds',
  language: 'en',
  attempt: 1,
  sequence: 1,
};

export interface EngineBounds {
  /** Worst cost of one answer per engine, micro-USD. */
  readonly answer: Readonly<Record<MonitoringEngine, number>>;
  /** Worst cost of one extraction, micro-USD. */
  readonly extraction: number;
  /** The costliest answer plus its extraction per cadence: the tolerance of the tier check. */
  readonly costliestWeekly: number;
  readonly costliestMonthly: number;
}

export class MonitoringBoundsError extends Error {
  readonly problems: readonly string[];
  readonly figures: EngineBounds | null;

  constructor(problems: readonly string[], figures: EngineBounds | null) {
    super(`monitoring cost bounds do not fit the tier budgets: ${problems.join('; ')}`);
    this.name = 'MonitoringBoundsError';
    this.problems = problems;
    this.figures = figures;
  }
}

function priceOf(prices: PriceTable, engineName: string, modelId: string): MonitoringModelPrice {
  const price = prices.priceFor(modelId);
  if (price === null) {
    throw new MonitoringBoundsError([`${engineName}: model "${modelId}" has no price`], null);
  }
  return price;
}

/** The worst cost of one answer per engine and of one extraction, for the configured models. */
export function computeEngineBounds(
  models: MonitoringEnv['models'],
  prices: PriceTable,
): EngineBounds {
  const answer = {} as Record<MonitoringEngine, number>;
  for (const engine of Object.keys(ENGINE_PROVIDER) as MonitoringEngine[]) {
    const modelId = models[ENGINE_MODEL_KEY[engine]];
    answer[engine] = requestBoundMicroUsd(
      buildEngineRequest(engine, PLACEHOLDER_INPUT),
      priceOf(prices, engine, modelId),
    );
  }
  const extraction = requestBoundMicroUsd(
    buildExtractionRequest({ runId: 'bounds', answerHash: 'bounds', text: 'bounds' }),
    priceOf(prices, 'extraction', models.extraction),
  );
  const withExtraction = (engines: readonly MonitoringEngine[]): number =>
    Math.max(...engines.map((engine) => answer[engine] + extraction));
  return {
    answer,
    extraction,
    costliestWeekly: withExtraction(WEEKLY_ENGINES),
    costliestMonthly: withExtraction(['chatgpt', 'perplexity', 'gemini', 'claude']),
  };
}

function answersWithPool(questions: number, fraction: number): number {
  return questions + Math.ceil(fraction * questions);
}

/**
 * Checks, for every tier, that the count caps cannot outgrow the USD run budgets.
 * The sum over engines of (planned + pool answers) times (answer + extraction
 * bound) may exceed a budget by less than one answer of the cadence's costliest
 * bound: COSTS section 6 rounded the per-question cost before multiplying, so a
 * strict check would refuse today's shipped defaults over cents. Inside the
 * tolerance the USD budget ends a pool one answer early, which shows as
 * "unconfirmed" and never as spend above a cap.
 *
 * Throws {@link MonitoringBoundsError} for a breach or an unpriced model.
 */
export function checkEngineBounds(options: {
  readonly models: MonitoringEnv['models'];
  readonly tiers: MonitoringTiersConfig;
  readonly prices: PriceTable;
}): EngineBounds {
  const { models, tiers, prices } = options;
  const bounds = computeEngineBounds(models, prices);
  const perAnswer = (engine: MonitoringEngine): number => bounds.answer[engine] + bounds.extraction;
  const problems: string[] = [];
  // Names every engine with its model and bound, so the log says which one moved.
  const figures = (Object.keys(bounds.answer) as MonitoringEngine[])
    .map((engine) => `${engine} ${models[ENGINE_MODEL_KEY[engine]]} ${bounds.answer[engine]}`)
    .join(', ');
  for (const [name, tier] of Object.entries(tiers.tiers)) {
    const weekly = WEEKLY_ENGINES.reduce(
      (sum, engine) =>
        sum +
        answersWithPool(tier.weeklyQuestions, tiers.pools.weeklyRetryFraction) * perAnswer(engine),
      0,
    );
    const monthly =
      MONTHLY_ROTATION_ENGINES.reduce(
        (sum, engine) =>
          sum +
          answersWithPool(tier.monthlyRotationQuestions, tiers.pools.monthlyRetryFraction) *
            perAnswer(engine),
        0,
      ) +
      answersWithPool(tier.claudeQuestions, tiers.pools.monthlyRetryFraction) * perAnswer('claude');
    if (weekly - tier.weeklyRunBoundMicroUsd >= bounds.costliestWeekly) {
      problems.push(
        `${name} weekly worst case ${weekly} exceeds the run budget ${tier.weeklyRunBoundMicroUsd} (answer bounds: ${figures})`,
      );
    }
    if (monthly - tier.monthlyRunBoundMicroUsd >= bounds.costliestMonthly) {
      problems.push(
        `${name} monthly worst case ${monthly} exceeds the run budget ${tier.monthlyRunBoundMicroUsd} (answer bounds: ${figures})`,
      );
    }
  }
  if (problems.length > 0) throw new MonitoringBoundsError(problems, bounds);
  return bounds;
}
