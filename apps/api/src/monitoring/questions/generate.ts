// Generating a site's questions with a cheap model.
//
// What leaves the product is the business description, not the business: the
// brief carries the industry, the city, the services, the audience and a short
// description, never the brand name or the domain, because the questions must
// be the ones a stranger would ask and the brand must not be in them. Every
// call is reserved against the generation budget before it goes out, so a
// deployment whose ledger is not wired cannot spend; it falls back to templates.

import {
  AiQuotaTracker,
  MONITORING_CONSENT_POLICY,
  monitoringAiConsent,
  monitoringConsentScanId,
  runAiRequest,
  withSpendGuard,
  type AiProvider,
  type AiRequest,
  type SpendEstimator,
  type SpendGuardEvent,
  type SpendLedger,
  type StoredMonitoringConsent,
} from '@fluxradar/ai';
import {
  QUESTION_TEXT_MAX_LENGTH,
  QUESTION_TEXT_MIN_LENGTH,
  type MonitoringMarketLanguage,
} from '@fluxradar/contracts';
import { z } from 'zod';

import type { MonitoringSpendScope } from '../costs/budget.ts';
import { matchesQuestionLanguage } from './language.ts';
import { cleanQuestionText, questionHash } from './normalize.ts';

export const GENERATION_PROMPT_VERSION = 'monitoring-questions-v1';
/** The most questions one generation asks for; 25 questions fit well inside the output cap. */
export const GENERATION_TARGET_MAX = 25;

/** Prompt and output caps the generation budget in COSTS.md is sized for. */
export const GENERATION_CAPS = {
  maxInputTokens: 3_000,
  maxOutputTokens: 2_000,
  maxReasoningUnits: 0,
  maxSearchUnits: 0,
  maxCitationUnits: 0,
  maxSearchContentTokens: 0,
} as const;

const MAX_FACT_LENGTH = 400;

const LANGUAGE_NAMES: Readonly<Record<MonitoringMarketLanguage, string>> = {
  uk: 'Ukrainian',
  en: 'English',
  ru: 'Russian',
  pl: 'Polish',
};

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: { questions: { type: 'array', items: { type: 'string' } } },
  required: ['questions'],
  additionalProperties: false,
} as const;

const SYSTEM_INSTRUCTIONS =
  'You write the questions a person would type into an AI assistant when looking for the kind of ' +
  'business described in the facts. Ask as a customer who has not heard of this business: never ' +
  'name a brand, a company or a website, and never ask about the business by name. Cover different ' +
  'needs: choosing, price, trust, a specific service, the city. One short question each, no ' +
  'numbering, no duplicates. Return one JSON object and nothing else.';

export interface GenerationSite {
  readonly industry: string | null;
  readonly region: string | null;
  readonly offerings: string | null;
  readonly targetAudience: string | null;
  readonly businessDescription: string | null;
  readonly language: MonitoringMarketLanguage;
}

function facts(site: GenerationSite): readonly string[] {
  const entries: ReadonlyArray<readonly [string, string | null]> = [
    ['industry', site.industry],
    ['city or region', site.region],
    ['services', site.offerings],
    ['audience', site.targetAudience],
    ['description', site.businessDescription],
  ];
  return entries.flatMap(([label, value]) => {
    const text = cleanQuestionText(value ?? '').slice(0, MAX_FACT_LENGTH);
    return text === '' ? [] : [`${label}: ${text}`];
  });
}

export function buildGenerationRequest(
  site: GenerationSite,
  count: number,
  requestId: string,
): AiRequest {
  return {
    scanId: monitoringConsentScanId(requestId),
    provider: 'openai',
    promptVersion: GENERATION_PROMPT_VERSION,
    sequence: 1,
    question:
      `Write ${count} different questions in ${LANGUAGE_NAMES[site.language]}. ` +
      'JSON shape: {"questions":["..."]}.',
    brandFacts: facts(site),
    pageTitles: [],
    systemInstructions: SYSTEM_INSTRUCTIONS,
    reasoningMode: 'disabled',
    responseSchema: RESPONSE_SCHEMA,
    caps: GENERATION_CAPS,
  };
}

const responseSchema = z.object({ questions: z.array(z.string()) });
const URL_LIKE = /https?:\/\/|www\./iu;
const INVISIBLE_FORMAT_CHARACTER = /\p{Cf}/u;
const LETTER = /\p{L}/u;

function jsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return JSON.parse(fenced?.[1] ?? trimmed) as unknown;
}

/**
 * The usable questions of a model answer, in order. Anything that is not a clean
 * question in the asked language is dropped rather than repaired: a missing
 * question costs nothing, a wrong one lands in the customer's weekly set.
 */
export function parseGeneratedQuestions(
  rawText: string,
  language: MonitoringMarketLanguage,
  limit: number,
): readonly string[] {
  let payload: unknown;
  try {
    payload = jsonPayload(rawText);
  } catch {
    return [];
  }
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) return [];
  const seen = new Set<string>();
  const accepted: string[] = [];
  for (const candidate of parsed.data.questions) {
    const text = cleanQuestionText(candidate);
    if (text.length < QUESTION_TEXT_MIN_LENGTH || text.length > QUESTION_TEXT_MAX_LENGTH) continue;
    if (URL_LIKE.test(text) || !matchesQuestionLanguage(text, language)) continue;
    // The same rules the customer's own questions meet: letters, nothing invisible.
    if (INVISIBLE_FORMAT_CHARACTER.test(text) || !LETTER.test(text)) continue;
    const hash = questionHash(text);
    if (seen.has(hash)) continue;
    seen.add(hash);
    accepted.push(text);
    if (accepted.length >= limit) break;
  }
  return accepted;
}

/** What a generation needs to spend money: a provider and the budget it draws on. */
export interface QuestionGenerationDeps {
  readonly provider: AiProvider;
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly onEvent?: (event: SpendGuardEvent) => void;
}

/**
 * Which budget a generation draws on. The period is deliberately absent: the ledger
 * reads it from the subscription row, so a stale or forged one cannot be asked for.
 */
export interface GenerationBudgetScope {
  readonly accountId: string;
  readonly subscriptionId: string;
  /** Lets a site above the month's frozen site limit draw its one-time allowance (D-C22). */
  readonly monitoredSiteId: string;
}

export type GenerationOutcome =
  | { readonly kind: 'generated'; readonly questions: readonly string[]; readonly modelId: string }
  | {
      readonly kind: 'unavailable';
      readonly reason: string;
      /**
       * True unless the spend guard proved nothing was billed: a call that
       * timed out, failed with a 5xx or was cut off may have been paid for.
       */
      readonly possiblyBilled: boolean;
    };

export interface GenerationInput {
  readonly site: GenerationSite;
  readonly count: number;
  /** A stable id for this attempt; it becomes the request's synthetic scan id. */
  readonly requestId: string;
  readonly consent: StoredMonitoringConsent | null;
  readonly budget: GenerationBudgetScope;
  readonly signal?: AbortSignal;
}

/**
 * One generation attempt. It never throws for a provider or budget problem: the
 * caller decides what to show, and "unavailable" always means "use templates".
 */
export async function runQuestionGeneration(
  input: GenerationInput,
  deps: QuestionGenerationDeps,
): Promise<GenerationOutcome> {
  const billing = new BillingWatch();
  const consent =
    input.consent === null ? null : monitoringAiConsent(input.requestId, input.consent);
  const scope: MonitoringSpendScope = {
    kind: 'generation',
    accountId: input.budget.accountId,
    subscriptionId: input.budget.subscriptionId,
    monitoredSiteId: input.budget.monitoredSiteId,
  };
  const guarded = withSpendGuard({
    inner: deps.provider,
    ledger: deps.ledger,
    estimator: deps.estimator,
    scope,
    onEvent: (event) => {
      billing.observe(event);
      deps.onEvent?.(event);
    },
  });
  try {
    const result = await runAiRequest(
      buildGenerationRequest(input.site, input.count, input.requestId),
      {
        provider: guarded,
        quota: AiQuotaTracker.withLimit(1),
        consent,
        consentPolicy: MONITORING_CONSENT_POLICY,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
    );
    if (result.outcome.kind === 'unavailable') {
      return {
        kind: 'unavailable',
        reason: result.outcome.reason,
        possiblyBilled: billing.possiblyBilled,
      };
    }
    const { response } = result.outcome;
    if (response.finishReason === 'safety') {
      return { kind: 'unavailable', reason: 'ProviderRefusal', possiblyBilled: true };
    }
    return {
      kind: 'generated',
      questions: parseGeneratedQuestions(response.rawText, input.site.language, input.count),
      modelId: response.modelId,
    };
  } catch (error) {
    if (input.signal?.aborted === true) throw error;
    // A refusal from the ledger or a broken adapter: nothing was produced, and
    // the customer still gets templates. The reason names the failure, not its text.
    return {
      kind: 'unavailable',
      reason: error instanceof Error ? error.name : 'unknown',
      possiblyBilled: billing.possiblyBilled,
    };
  }
}

/**
 * Reads the spend guard's events to tell a call that was proven not to be billed
 * from one that may have been. Nothing reserved (no consent, no ledger, no
 * budget, an unpriced request) or a reservation that was released: not billed.
 * A reservation that was settled, or whose release or settlement failed, stays
 * committed at its bound, so the call counts as possibly billed.
 */
class BillingWatch {
  private reserved = false;
  private released = false;

  observe(event: SpendGuardEvent): void {
    if (event.type === 'reserved') this.reserved = true;
    if (event.type === 'released') this.released = true;
  }

  get possiblyBilled(): boolean {
    return this.reserved && !this.released;
  }
}
