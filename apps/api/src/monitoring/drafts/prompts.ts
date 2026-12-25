// The FAQ draft request: what the cheap model is asked, with what, and under which caps.
//
// The input is the customer's own data and nothing else: the brand, the niche, the city and
// the services from the site profile, the question texts of the action, the home page's URL
// and title, and the site's own domain. No assistant answer, no competitor, no description
// text goes out. Anything the model would need beyond that is written as a `[placeholder]`
// for the customer to fill in, and the validator holds the answer to it (validate.ts).

import { monitoringConsentScanId, type AiRequest } from '@fluxradar/ai';
import type { MonitoringMarketLanguage } from '@fluxradar/contracts';

import { cleanQuestionText } from '../questions/normalize.ts';

export const FAQ_PROMPT_VERSION = 'monitoring-faq-draft-v1';

/**
 * The caps a FAQ draft is bounded by (COSTS: 3,000 in, 2,000 out, no reasoning, no search).
 * With the 1,000-token step overhead that is (3,000 + 1,000) x $0.10/M + 2,000 x $0.50/M =
 * 1,400 micro-USD on the default draft model.
 */
export const FAQ_DRAFT_CAPS = {
  maxInputTokens: 3_000,
  maxOutputTokens: 2_000,
  maxReasoningUnits: 0,
  maxSearchUnits: 0,
  maxCitationUnits: 0,
  maxSearchContentTokens: 0,
} as const;

export const FAQ_MIN_ITEMS = 3;
export const FAQ_MAX_ITEMS = 8;
export const FAQ_QUESTION_MAX_LENGTH = 200;
export const FAQ_ANSWER_MAX_LENGTH = 700;

/** Per-fact lengths: together with the instructions they stay far inside 3,000 tokens. */
export const FAQ_FACT_LIMITS = {
  brand: 120,
  niche: 120,
  city: 80,
  services: 600,
  question: 300,
  questions: 3,
  pageTitle: 200,
  pageUrl: 300,
  domain: 253,
} as const;

/** What a FAQ draft may be written from. Every field is the customer's own data. */
export interface FaqDraftInput {
  readonly language: MonitoringMarketLanguage;
  readonly brand: string;
  readonly domain: string;
  readonly niche: string | null;
  readonly city: string | null;
  readonly services: string | null;
  readonly questions: readonly string[];
  readonly page: { readonly url: string; readonly title: string | null } | null;
}

const LANGUAGE_NAMES: Readonly<Record<MonitoringMarketLanguage, string>> = {
  uk: 'Ukrainian',
  en: 'English',
  ru: 'Russian',
  pl: 'Polish',
};

/** Per language: how a missing fact is written, so the placeholders read naturally to the customer. */
const PLACEHOLDER_EXAMPLES: Readonly<Record<MonitoringMarketLanguage, string>> = {
  uk: '[ціна], [телефон], [години роботи], [адреса]',
  en: '[price], [phone], [opening hours], [address]',
  ru: '[цена], [телефон], [часы работы], [адрес]',
  pl: '[cena], [telefon], [godziny otwarcia], [adres]',
};

const SYSTEM_INSTRUCTIONS =
  'You write a short FAQ block for the website of the business described in the facts. ' +
  'Write only from the facts. Never invent a number, a price, a currency amount, a phone ' +
  'number, an email address, a website address, a date, a rating, an award or a review. When ' +
  'an answer needs a fact that is not in the facts, write a short placeholder in square ' +
  'brackets instead, for example {placeholders}. Every question is one a customer would ask; ' +
  'every answer is plain text, two or three sentences, with no HTML and no markdown. Write ' +
  'everything in {language}. Return one JSON object and nothing else.';

export const FAQ_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { q: { type: 'string' }, a: { type: 'string' } },
        required: ['q', 'a'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
} as const;

function clipped(value: string | null, limit: number): string | null {
  if (value === null) return null;
  const text = cleanQuestionText(value).slice(0, limit);
  return text === '' ? null : text;
}

/** The input with every fact cleaned and cut to its limit: the exact facts the model sees. */
export function boundedFaqInput(input: FaqDraftInput): FaqDraftInput {
  const pageUrl = clipped(input.page?.url ?? null, FAQ_FACT_LIMITS.pageUrl);
  return {
    language: input.language,
    brand: clipped(input.brand, FAQ_FACT_LIMITS.brand) ?? '',
    domain: clipped(input.domain, FAQ_FACT_LIMITS.domain) ?? '',
    niche: clipped(input.niche, FAQ_FACT_LIMITS.niche),
    city: clipped(input.city, FAQ_FACT_LIMITS.city),
    services: clipped(input.services, FAQ_FACT_LIMITS.services),
    questions: input.questions
      .flatMap((question) => clipped(question, FAQ_FACT_LIMITS.question) ?? [])
      .slice(0, FAQ_FACT_LIMITS.questions),
    page:
      pageUrl === null
        ? null
        : { url: pageUrl, title: clipped(input.page?.title ?? null, FAQ_FACT_LIMITS.pageTitle) },
  };
}

function brandFacts(input: FaqDraftInput): readonly string[] {
  const entries: ReadonlyArray<readonly [string, string | null]> = [
    ['brand', input.brand === '' ? null : input.brand],
    ['website', input.domain === '' ? null : input.domain],
    ['niche', input.niche],
    ['city', input.city],
    ['services', input.services],
    ...input.questions.map((question) => ['customer question', question] as const),
  ];
  return entries.flatMap(([label, value]) => (value === null ? [] : [`${label}: ${value}`]));
}

function pageTitles(input: FaqDraftInput): readonly string[] {
  if (input.page === null) return [];
  return [input.page.title === null ? input.page.url : `${input.page.title} (${input.page.url})`];
}

/**
 * Every fact text the model was given, in one string. The validator accepts a number, a
 * contact or an address in the answer only when it appears here.
 */
export function faqInputText(input: FaqDraftInput): string {
  const bounded = boundedFaqInput(input);
  return [...brandFacts(bounded), ...pageTitles(bounded)].join('\n');
}

export function buildFaqDraftRequest(input: FaqDraftInput, requestId: string): AiRequest {
  const bounded = boundedFaqInput(input);
  const language = LANGUAGE_NAMES[bounded.language];
  return {
    scanId: monitoringConsentScanId(requestId),
    provider: 'openai',
    promptVersion: FAQ_PROMPT_VERSION,
    sequence: 1,
    question:
      `Write FAQ items in ${language} for the page that answers the customer questions. ` +
      'JSON shape: {"items":[{"q":"...","a":"..."}]}, between three and eight items.',
    brandFacts: brandFacts(bounded),
    pageTitles: pageTitles(bounded),
    systemInstructions: SYSTEM_INSTRUCTIONS.replace(
      '{placeholders}',
      PLACEHOLDER_EXAMPLES[bounded.language],
    ).replace('{language}', language),
    reasoningMode: 'disabled',
    responseSchema: FAQ_RESPONSE_SCHEMA,
    caps: FAQ_DRAFT_CAPS,
  };
}
