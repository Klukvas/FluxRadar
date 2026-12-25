// Fake engines for QA and tests: answers that are scripted, seeded and offline.
//
// A fake engine is a provider that sits where the real adapter sits, behind the
// same no-search check, limiter, guard and ledger. Every outcome (mention,
// failure, model name, usage) is a pure function of the script and of
// (seed, questionId, engine, periodKey, attempt), so a QA run or a test can be
// repeated exactly. Answers are rendered from synthetic fixtures; the fixture
// file is read the first time a fake answer is needed and never in real mode.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  MOCK_FIXED_TIME_ISO,
  UnavailableError,
  boundedCitations,
  capsFor,
  throwIfCancelled,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type NormalizedAiResponse,
} from '@fluxradar/ai';
import {
  MONITORING_ENGINES,
  type MonitoringEngine,
  type VisibilityRunCadence,
} from '@fluxradar/contracts';
import { z } from 'zod';

import { DEFAULT_MONITORING_MODELS } from '../config.ts';
import { inputAllowanceFor } from './engine-requests.ts';
import { registrableDomain } from './answer-parse.ts';

// ---------------------------------------------------------------------------
// Scripts (Interface D)
// ---------------------------------------------------------------------------

export const FAKE_SCRIPT_NAMES = [
  'steady',
  'flip',
  'model-switch',
  'failures',
  'over-bound',
] as const;
export type FakeScriptName = (typeof FAKE_SCRIPT_NAMES)[number];

export interface FakeEngineScript {
  readonly seed: string;
  /** Share of answers that mention the brand, per engine; default 0.4. */
  readonly mentionRate: Partial<Record<MonitoringEngine, number>>;
  /** From this ISO week, a seeded third of questions invert their mention. */
  readonly flipWeek: string | null;
  /** From this period key, the engine reports a different modelId. */
  readonly modelSwitch: {
    readonly engine: MonitoringEngine;
    readonly fromPeriod: string;
    readonly modelId: string;
  } | null;
  /** Per engine, the share of calls that fail each way. */
  readonly failures: Partial<
    Record<
      MonitoringEngine,
      {
        readonly preBilling: number;
        readonly maybeBilled: number;
        readonly refused: number;
        /** Share of calls the provider rejects as invalid (a 4xx other than 429); none when absent. */
        readonly rejected?: number;
      }
    >
  >;
  /** Reported usage as a fraction of the request bound; default 0.6; above 1 = above the bound. */
  readonly usageFactor: number;
}

const DEFAULT_SEED = 'fluxradar-fake-engines';
const DEFAULT_MENTION_RATE = 0.4;
const DEFAULT_USAGE_FACTOR = 0.6;
/** Where the `flip` and `model-switch` scripts start by default; a caller spreads its own over it. */
const DEFAULT_CHANGE_WEEK = '2026-W50';
const MODEL_SWITCH_REPORTED_ID = `${DEFAULT_MONITORING_MODELS.openai}-2027-01-04`;

const STEADY: Omit<FakeEngineScript, 'seed'> = {
  mentionRate: {},
  flipWeek: null,
  modelSwitch: null,
  failures: {},
  usageFactor: DEFAULT_USAGE_FACTOR,
};

/**
 * Pure: no env, no DB, no file read. `changeWeek` (an ISO week key) moves the week the
 * `flip` and `model-switch` scripts take effect from, so a backfill that starts after the
 * default week can still see the change.
 */
export function fakeScript(
  name: FakeScriptName,
  seed: string = DEFAULT_SEED,
  changeWeek: string = DEFAULT_CHANGE_WEEK,
): FakeEngineScript {
  const base: FakeEngineScript = { ...STEADY, seed };
  switch (name) {
    case 'steady':
      return base;
    case 'flip':
      return { ...base, flipWeek: changeWeek };
    case 'model-switch':
      return {
        ...base,
        modelSwitch: {
          engine: 'chatgpt',
          fromPeriod: changeWeek,
          // A dated id of the configured model, the way a provider reports a
          // silent update: it prices like the configured row, so the switch
          // week stays inside its reservations.
          modelId: MODEL_SWITCH_REPORTED_ID,
        },
      };
    case 'failures':
      return {
        ...base,
        failures: {
          chatgpt: { preBilling: 0.1, maybeBilled: 0.1, refused: 0.05 },
          perplexity: { preBilling: 0.15, maybeBilled: 0.1, refused: 0.05 },
          gemini: { preBilling: 0.05, maybeBilled: 0.05, refused: 0.05 },
          claude: { preBilling: 0.1, maybeBilled: 0.1, refused: 0.05 },
        },
      };
    case 'over-bound':
      return { ...base, usageFactor: 1.5 };
  }
}

export function isFakeScriptName(value: string): value is FakeScriptName {
  return (FAKE_SCRIPT_NAMES as readonly string[]).includes(value);
}

/** A uniform number in [0, 1) that depends only on its parts. */
function unit(seed: string, ...parts: readonly string[]): number {
  const digest = createHash('sha256')
    .update([seed, ...parts].join('\u0000'))
    .digest();
  return digest.readUInt32BE(0) / 2 ** 32;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const fixtureSchema = z.strictObject({
  id: z.string().min(1),
  language: z.enum(['uk', 'en', 'ru', 'pl']),
  kind: z.string().min(1),
  mentionsBrand: z.boolean(),
  refusal: z.boolean().optional(),
  /** Parse-only fixtures carry their own brand, or are about one the fake never draws. */
  fakeEligible: z.boolean().optional(),
  engines: z.array(z.enum(MONITORING_ENGINES)).optional(),
  brand: z
    .strictObject({
      name: z.string().min(1),
      aliases: z.array(z.string()),
      domain: z.string().min(1),
    })
    .optional(),
  text: z.string().min(1),
  citations: z.array(z.strictObject({ url: z.string().min(1), title: z.string().nullable() })),
  competitors: z.array(z.strictObject({ name: z.string().min(1), domain: z.string().nullable() })),
  tracked: z.array(z.string()),
  extraction: z
    .strictObject({
      businesses: z.array(z.strictObject({ name: z.string(), domain: z.string().nullable() })),
      sourceDomains: z.array(z.string()),
    })
    .optional(),
  expect: z.strictObject({
    brandMentioned: z.boolean(),
    position: z.number().int().positive().nullable().optional(),
    positionKind: z.enum(['list', 'prose']).nullable().optional(),
    competitorNames: z.array(z.string()),
    citationCount: z.number().int().nonnegative(),
    sourceDomains: z.array(z.string()),
  }),
});

const bankSchema = z.strictObject({
  version: z.literal(1),
  origin: z.string(),
  defaultBrand: z.strictObject({
    name: z.string().min(1),
    aliases: z.array(z.string()),
    domain: z.string().min(1),
  }),
  answers: z.array(fixtureSchema).min(1),
});

export type FakeFixture = z.infer<typeof fixtureSchema>;
export type FakeFixtureBank = z.infer<typeof bankSchema>;

const FIXTURE_FILE = new URL('./fixtures/answers.synthetic.json', import.meta.url);

/** Reads and validates the fixture file. A bad file fails loudly. */
export function loadFakeFixtures(
  read: (path: URL) => string = (path) => readFileSync(path, 'utf8'),
): FakeFixtureBank {
  return bankSchema.parse(JSON.parse(read(FIXTURE_FILE)));
}

/** Nothing is read until the first answer asks for it, and then once. */
export function lazyFakeFixtures(
  load: () => FakeFixtureBank = loadFakeFixtures,
): () => FakeFixtureBank {
  let bank: FakeFixtureBank | null = null;
  return () => {
    bank ??= load();
    return bank;
  };
}

export interface FakeBrand {
  readonly name: string;
  readonly domain: string;
}

function hostOnly(domain: string): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(domain) ? domain : `https://${domain}`;
  try {
    return new URL(withScheme).hostname.replace(/^www\./u, '');
  } catch {
    return domain;
  }
}

/** A fixture's text and citations with the brand put in. */
export function renderFixture(
  fixture: FakeFixture,
  brand: FakeBrand,
): { readonly text: string; readonly citations: readonly { url: string; title: string | null }[] } {
  const fill = (value: string): string =>
    value.replaceAll('{{brand}}', brand.name).replaceAll('{{domain}}', hostOnly(brand.domain));
  return {
    text: fill(fixture.text),
    citations: fixture.citations.map((citation) => ({
      url: fill(citation.url),
      title: citation.title === null ? null : fill(citation.title),
    })),
  };
}

function eligible(fixture: FakeFixture, engine: MonitoringEngine): boolean {
  if (fixture.fakeEligible === false) return false;
  // Fixtures without an engine list are answers with sources; Gemini has its own.
  return fixture.engines === undefined ? engine !== 'gemini' : fixture.engines.includes(engine);
}

function weekly(periodKey: string): boolean {
  return /^\d{4}-W\d{2}$/u.test(periodKey);
}

/** Period keys of one kind compare as text; a weekly key is never "after" a monthly one. */
function atOrAfter(periodKey: string, from: string): boolean {
  return weekly(periodKey) === weekly(from) && periodKey >= from;
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

export interface FakeAnswerContext {
  readonly engine: MonitoringEngine;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly questionId: string;
  readonly attempt: number;
  readonly language: string;
  readonly brand: FakeBrand;
}

function fakeConfig(provider: AiProviderName, modelId: string): AiProviderConfig {
  return { provider, apiVersion: 'fake-v1', modelId, timeoutMs: 1000, maxRetries: 1 };
}

function mentionFor(script: FakeEngineScript, context: FakeAnswerContext): boolean {
  const rate = script.mentionRate[context.engine] ?? DEFAULT_MENTION_RATE;
  // Stable per question and engine: a brand is named or not, week after week,
  // until the script says something changed.
  const base = unit(script.seed, 'mention', context.questionId, context.engine) < rate;
  const flips =
    script.flipWeek !== null &&
    context.cadence === 'weekly' &&
    atOrAfter(context.periodKey, script.flipWeek) &&
    unit(script.seed, 'flip', context.questionId) < 1 / 3;
  return flips ? !base : base;
}

function reportedModel(
  script: FakeEngineScript,
  context: FakeAnswerContext,
  configured: string,
): string {
  const change = script.modelSwitch;
  if (change === null || change.engine !== context.engine) return configured;
  return atOrAfter(context.periodKey, change.fromPeriod) ? change.modelId : configured;
}

interface FakeUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly searchUnits: number | undefined;
}

/** Usage as a share of what the request is bounded to; above 1 it is above the bound. */
function usageFor(request: AiRequest, factor: number): FakeUsage {
  const caps = capsFor(request);
  const searches =
    request.webSearch === true
      ? factor > 1
        ? Math.ceil(caps.maxSearchUnits * factor)
        : Math.max(1, Math.round(caps.maxSearchUnits * factor))
      : undefined;
  return {
    inputTokens: Math.ceil(inputAllowanceFor(request) * factor),
    outputTokens: Math.ceil(caps.maxOutputTokens * factor),
    searchUnits: searches,
  };
}

function response(
  request: AiRequest,
  fields: {
    readonly modelId: string;
    readonly requestKey: string;
    readonly rawText: string;
    readonly citations: readonly string[];
    readonly finishReason: NormalizedAiResponse['finishReason'];
    readonly usage: FakeUsage;
  },
): NormalizedAiResponse {
  const { usage } = fields;
  return {
    provider: request.provider,
    apiVersion: 'fake-v1',
    modelId: fields.modelId,
    requestId: `fake-${fields.requestKey}`,
    requestIdSource: 'provider',
    createdAt: MOCK_FIXED_TIME_ISO,
    rawText: fields.rawText,
    citations: fields.citations,
    usage: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.inputTokens + usage.outputTokens,
      ...(usage.searchUnits === undefined ? {} : { searchUnits: usage.searchUnits }),
      ...(fields.citations.length === 0 ? {} : { citationUnits: fields.citations.length }),
    },
    usageSource: 'provider',
    finishReason: fields.finishReason,
  };
}

export interface FakeAnswerProviderOptions {
  readonly script: FakeEngineScript;
  readonly context: FakeAnswerContext;
  readonly provider: AiProviderName;
  /** The model the engine is configured with; the one the guard prices the bound for. */
  readonly modelId: string;
  readonly fixtures: () => FakeFixtureBank;
}

/** One fake answer. The provider is built per ask, because the outcome depends on the ask. */
export class FakeAnswerProvider implements AiProvider {
  readonly config: AiProviderConfig;

  private readonly options: FakeAnswerProviderOptions;

  constructor(options: FakeAnswerProviderOptions) {
    this.options = options;
    this.config = fakeConfig(options.provider, options.modelId);
  }

  async send(
    request: AiRequest,
    _promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    throwIfCancelled(signal);
    const { script, context } = this.options;
    const failure = script.failures[context.engine];
    const luck = unit(
      script.seed,
      'outcome',
      context.questionId,
      context.engine,
      context.periodKey,
      String(context.attempt),
    );
    if (
      failure?.rejected !== undefined &&
      unit(
        script.seed,
        'rejected',
        context.questionId,
        context.engine,
        context.periodKey,
        String(context.attempt),
      ) < failure.rejected
    ) {
      throw new UnavailableError(`Fake ${context.engine} rejected the request`);
    }
    if (failure !== undefined) {
      if (luck < failure.preBilling) {
        throw new UnavailableError(`Fake ${context.engine} HTTP 429`);
      }
      if (luck < failure.preBilling + failure.maybeBilled) {
        throw new UnavailableError(`Fake ${context.engine} HTTP 503`);
      }
    }
    const refused =
      failure !== undefined &&
      luck >= failure.preBilling + failure.maybeBilled &&
      luck < failure.preBilling + failure.maybeBilled + failure.refused;
    const fixture = this.pickFixture(refused);
    const rendered = renderFixture(fixture, context.brand);
    const citations =
      request.webSearch === true
        ? boundedCitations(
            rendered.citations.map((citation) => citation.url),
            capsFor(request),
          )
        : [];
    return response(request, {
      modelId: reportedModel(script, context, this.options.modelId),
      requestKey: unit(
        script.seed,
        'request',
        context.questionId,
        context.periodKey,
        String(context.attempt),
      )
        .toString(36)
        .slice(2, 10),
      rawText: rendered.text,
      citations,
      finishReason: refused ? 'safety' : 'stop',
      usage: usageFor(request, script.usageFactor),
    });
  }

  private pickFixture(refused: boolean): FakeFixture {
    const { script, context } = this.options;
    const bank = this.options.fixtures();
    const mentions = mentionFor(script, context);
    const language = context.language;
    const pool = (wanted: string): readonly FakeFixture[] =>
      bank.answers.filter(
        (fixture) =>
          eligible(fixture, context.engine) &&
          fixture.language === wanted &&
          (refused
            ? fixture.refusal === true
            : fixture.refusal !== true && fixture.mentionsBrand === mentions),
      );
    // A language without fixtures of its own is answered from the English ones.
    const candidates = pool(language).length > 0 ? pool(language) : pool('en');
    const chosen =
      candidates[
        Math.floor(
          unit(script.seed, 'pick', context.questionId, context.engine, context.periodKey) *
            candidates.length,
        )
      ];
    if (chosen === undefined) {
      throw new Error(`fake engines: no fixture for ${context.engine} (${language})`);
    }
    return chosen;
  }
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

export interface FakeExtractionProviderOptions {
  readonly script: FakeEngineScript;
  readonly modelId: string;
  readonly fixtures: () => FakeFixtureBank;
}

function namedIn(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** Reads the businesses a fixture bank knows and the domains the text links, from the text alone. */
export class FakeExtractionProvider implements AiProvider {
  readonly config: AiProviderConfig;

  private readonly options: FakeExtractionProviderOptions;

  constructor(options: FakeExtractionProviderOptions) {
    this.options = options;
    this.config = fakeConfig('openai', options.modelId);
  }

  async send(
    request: AiRequest,
    _promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    throwIfCancelled(signal);
    const { script } = this.options;
    const text = request.question;
    const identity = request.keyIdentity ?? '';
    // The refused share of any engine is how often a fake extraction comes back unreadable.
    const unreadable = Math.max(0, ...Object.values(script.failures).map((entry) => entry.refused));
    const rawText =
      unit(script.seed, 'extract-invalid', identity) < unreadable
        ? 'not json'
        : JSON.stringify(this.extraction(text));
    return response(request, {
      modelId: this.options.modelId,
      requestKey: unit(script.seed, 'extract', identity).toString(36).slice(2, 10),
      rawText,
      citations: [],
      finishReason: 'stop',
      usage: usageFor(request, script.usageFactor),
    });
  }

  private extraction(text: string): {
    businesses: { name: string; domain: string | null }[];
    sources: string[];
  } {
    const known = new Map<string, { name: string; domain: string | null }>();
    for (const fixture of this.options.fixtures().answers) {
      for (const business of fixture.competitors) known.set(business.name.toLowerCase(), business);
    }
    const businesses = [...known.values()].filter((business) => namedIn(text, business.name));
    const sources = [...text.matchAll(/https?:\/\/[^\s)\]]+/gu)]
      .map((match) => registrableDomain(match[0]))
      .filter((domain): domain is string => domain !== null);
    return { businesses, sources: [...new Set(sources)] };
  }
}
