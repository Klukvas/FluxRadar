// The drafts that cost nothing: schema (JSON-LD) and llms.txt are built from the site profile
// and the latest health summary, with no model call and no slot (P5). Also the renderer that
// turns validated FAQ items into the text the customer copies.
//
// Pure: no database, no clock, no network. Every value comes from the facts handed in, and
// the output is checked by validate.ts like any other draft. The text is meant to be pasted
// into a page, so everything interpolated into HTML is escaped, and a JSON-LD block can never
// close its own script element.

import type {
  ActionDraftKind,
  ActionKind,
  MonitoringMarketLanguage,
  MonitoringNicheKey,
} from '@fluxradar/contracts';

import type { ActionParamMap } from '../actions/history.ts';
import type { HealthSummary } from '../health/summary.ts';
import { effectiveQuestionLanguage } from '../questions/language.ts';
import { cityFromRegion, detectNiche, nicheTemplates } from '../questions/templates.ts';
import { registrableDomain } from '../runs/answer-parse.ts';
import type { FaqDraftInput } from './prompts.ts';
import {
  validateLlmsTxt,
  validateSchemaDraft,
  type DraftCheck,
  type SchemaCheckContext,
} from './validate.ts';

export const DETERMINISTIC_MODEL_ID = 'deterministic';

const MAX_DESCRIPTION_LENGTH = 300;
const MAX_SERVICES = 12;
const MAX_SERVICE_LENGTH = 80;
const MAX_LISTED_PAGES = 10;
const MAX_TITLE_LENGTH = 120;

export interface DraftPage {
  readonly url: string;
  readonly title: string | null;
}

/** What a draft is built from: the customer's profile and what the health check read. */
export interface DraftSiteFacts {
  readonly language: MonitoringMarketLanguage;
  readonly brand: string;
  /** The site's frozen domain, e.g. `https://example.com`. */
  readonly domain: string;
  /** The home page the health check read, or the domain. */
  readonly homeUrl: string;
  readonly niche: MonitoringNicheKey | null;
  readonly city: string | null;
  readonly services: string | null;
  readonly description: string | null;
  /** Pages of the site the health check read with status 200, home first. */
  readonly pages: readonly DraftPage[];
  /** The directory profiles the site's own pages link to: the only `sameAs` values. */
  readonly directoryUrls: readonly string[];
}

/** The action a schema draft is for. */
export type SchemaDraftTarget =
  { readonly kind: 'business' } | { readonly kind: 'question'; readonly question: string };

const NICHE_SCHEMA_TYPE: Readonly<Record<MonitoringNicheKey, string>> = {
  dentistry: 'Dentist',
  lawyers: 'LegalService',
  'real-estate': 'RealEstateAgent',
  'online-store': 'Store',
  'beauty-salon': 'BeautySalon',
  'car-service': 'AutoRepair',
};

interface DraftCopy {
  readonly answerPlaceholder: string;
  readonly faqHeading: string;
  readonly services: string;
  readonly pages: string;
  readonly home: string;
}

const COPY: Readonly<Record<MonitoringMarketLanguage, DraftCopy>> = {
  en: {
    answerPlaceholder: '[Your answer to this question]',
    faqHeading: 'Frequently asked questions',
    services: 'Services',
    pages: 'Pages',
    home: 'Home page',
  },
  uk: {
    answerPlaceholder: '[Ваша відповідь на це питання]',
    faqHeading: 'Поширені запитання',
    services: 'Послуги',
    pages: 'Сторінки',
    home: 'Головна сторінка',
  },
  ru: {
    answerPlaceholder: '[Ваш ответ на этот вопрос]',
    faqHeading: 'Частые вопросы',
    services: 'Услуги',
    pages: 'Страницы',
    home: 'Главная страница',
  },
  pl: {
    answerPlaceholder: '[Twoja odpowiedź na to pytanie]',
    faqHeading: 'Najczęściej zadawane pytania',
    services: 'Usługi',
    pages: 'Strony',
    home: 'Strona główna',
  },
};

/** One line of plain text: no control characters, single spaces, cut to `limit`. */
function plainLine(value: string | null, limit: number): string | null {
  if (value === null) return null;
  const text = value
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit)
    .trim();
  return text === '' ? null : text;
}

/** Markdown text with no way to open an HTML element or a link of its own. */
function markdownText(value: string): string {
  return value.replace(/[<>]/gu, '').replace(/([[\]()])/gu, '\\$1');
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

/**
 * A JSON-LD block ready to paste. `<`, `>` and `&` are written as JSON escapes, so a value
 * holding `</script>` stays a string and the element cannot be closed from inside.
 */
export function jsonLdScript(value: Readonly<Record<string, unknown>>): string {
  const json = JSON.stringify(value, null, 2)
    .replace(/</gu, '\\u003c')
    .replace(/>/gu, '\\u003e')
    .replace(/&/gu, '\\u0026')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
  return `<script type="application/ld+json">\n${json}\n</script>`;
}

export function servicesList(services: string | null): readonly string[] {
  if (services === null) return [];
  return [
    ...new Set(
      services
        .split(/[,;\n•]+/u)
        .flatMap((service) => plainLine(service, MAX_SERVICE_LENGTH) ?? []),
    ),
  ].slice(0, MAX_SERVICES);
}

export function nicheLabel(
  niche: MonitoringNicheKey | null,
  language: MonitoringMarketLanguage,
): string | null {
  return niche === null ? null : (nicheTemplates().niches[niche].labels[language] ?? null);
}

function businessSchema(facts: DraftSiteFacts): Record<string, unknown> {
  const description = plainLine(facts.description, MAX_DESCRIPTION_LENGTH);
  const city = plainLine(facts.city, MAX_TITLE_LENGTH);
  return {
    '@context': 'https://schema.org',
    '@type': facts.niche === null ? 'LocalBusiness' : NICHE_SCHEMA_TYPE[facts.niche],
    name: plainLine(facts.brand, MAX_TITLE_LENGTH) ?? facts.brand,
    url: facts.homeUrl,
    ...(description === null ? {} : { description }),
    ...(city === null ? {} : { areaServed: { '@type': 'City', name: city } }),
    ...(facts.directoryUrls.length === 0 ? {} : { sameAs: [...facts.directoryUrls] }),
  };
}

function questionSchema(facts: DraftSiteFacts, question: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: plainLine(question, 300) ?? question,
        acceptedAnswer: { '@type': 'Answer', text: COPY[facts.language].answerPlaceholder },
      },
    ],
  };
}

/** The JSON-LD object of a schema draft; validate.ts checks it before it is rendered. */
export function buildSchemaObject(
  facts: DraftSiteFacts,
  target: SchemaDraftTarget,
): Record<string, unknown> {
  return target.kind === 'question'
    ? questionSchema(facts, target.question)
    : businessSchema(facts);
}

function pageLine(page: DraftPage, facts: DraftSiteFacts): string {
  const fallback = page.url === facts.homeUrl ? COPY[facts.language].home : page.url;
  const title = markdownText(plainLine(page.title, MAX_TITLE_LENGTH) ?? fallback);
  return `- [${title}](${page.url})`;
}

/** The llms.txt draft: brand heading, a summary line, services and the pages that were read. */
export function buildLlmsTxt(facts: DraftSiteFacts): string {
  const copy = COPY[facts.language];
  const brand = llmsTxtHeadingName(facts.brand);
  const summary = [
    plainLine(facts.description, MAX_DESCRIPTION_LENGTH),
    [nicheLabel(facts.niche, facts.language), plainLine(facts.city, MAX_TITLE_LENGTH)]
      .filter((part): part is string => part !== null)
      .join(', '),
  ].find((line): line is string => line !== null && line !== '');
  const services = servicesList(facts.services);
  const pages = facts.pages.length === 0 ? [{ url: facts.homeUrl, title: null }] : facts.pages;
  const lines = [
    `# ${brand}`,
    ...(summary === undefined ? [] : ['', `> ${markdownText(summary)}`]),
    ...(services.length === 0
      ? []
      : [
          '',
          `## ${copy.services}`,
          '',
          ...services.map((service) => `- ${markdownText(service)}`),
        ]),
    '',
    `## ${copy.pages}`,
    '',
    ...pages.slice(0, MAX_LISTED_PAGES).map((page) => pageLine(page, facts)),
  ];
  return `${lines.join('\n')}\n`;
}

/** The brand as the llms.txt heading writes it; the validator compares the first line with it. */
export function llmsTxtHeadingName(brand: string): string {
  return markdownText(plainLine(brand, MAX_TITLE_LENGTH) ?? brand);
}

/** Validated FAQ items as the text the customer copies: an HTML block and its FAQPage JSON-LD. */
export function renderFaqDraft(
  items: readonly { readonly q: string; readonly a: string }[],
  language: MonitoringMarketLanguage,
): string {
  const html = [
    '<section class="faq">',
    `  <h2>${escapeHtml(COPY[language].faqHeading)}</h2>`,
    ...items.flatMap((item) => [
      `  <h3>${escapeHtml(item.q)}</h3>`,
      `  <p>${escapeHtml(item.a)}</p>`,
    ]),
    '</section>',
  ].join('\n');
  return `${html}\n\n${jsonLdScript(faqPageObject(items))}\n`;
}

export function faqPageObject(
  items: readonly { readonly q: string; readonly a: string }[],
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
}

// ---------------------------------------------------------------------------
// From the stored site to the facts, and from the facts to a free draft
// ---------------------------------------------------------------------------

/** The parts of a monitored site and its profile a draft reads. */
export interface DraftSiteSource {
  readonly domain: string;
  readonly marketLanguage: string;
  readonly siteProfile: {
    readonly name: string;
    readonly industry: string | null;
    readonly region: string | null;
    readonly offerings: string | null;
    readonly businessDescription: string | null;
  };
}

function onSite(url: string, own: string | null): boolean {
  return own !== null && registrableDomain(url) === own;
}

/** The facts of a site: its profile, and the pages and directory links its latest health run read. */
export function draftFactsOf(site: DraftSiteSource, summary: HealthSummary | null): DraftSiteFacts {
  const profile = site.siteProfile;
  const own = registrableDomain(site.domain);
  const pages = (summary?.pages ?? [])
    .filter((page) => page.status === 200 && page.isHtml && onSite(page.url, own))
    .map((page) => ({ url: page.url, title: page.title ?? page.h1 }));
  const homeUrl =
    summary !== null && onSite(summary.checkedUrl, own) ? summary.checkedUrl : site.domain;
  return {
    language: effectiveQuestionLanguage(site),
    brand: profile.name,
    domain: site.domain,
    homeUrl,
    niche: detectNiche(profile),
    city: cityFromRegion(profile.region),
    services: profile.offerings,
    description: profile.businessDescription,
    pages,
    directoryUrls: [...new Set((summary?.directoryLinks ?? []).map((link) => link.url))],
  };
}

/** What the FAQ prompt is written from: the profile, the action's question and the home page. */
export function faqInputOf(facts: DraftSiteFacts, params: ActionParamMap): FaqDraftInput {
  const question = typeof params.question === 'string' ? params.question : null;
  const home = facts.pages.find((page) => page.url === facts.homeUrl) ?? facts.pages[0] ?? null;
  return {
    language: facts.language,
    brand: facts.brand,
    domain: facts.domain,
    niche: nicheLabel(facts.niche, facts.language),
    city: facts.city,
    services: facts.services,
    questions: question === null ? [] : [question],
    page: home === null ? { url: facts.homeUrl, title: null } : home,
  };
}

export function schemaContext(facts: DraftSiteFacts): SchemaCheckContext {
  return {
    siteUrl: facts.domain,
    directoryUrls: facts.directoryUrls,
    inputValues: [facts.brand, facts.domain, facts.city, facts.services, facts.description].filter(
      (value): value is string => value !== null,
    ),
  };
}

/**
 * A free draft for an action, already checked like any other. A problem here means the stored
 * facts produced something the rules refuse, and nothing is stored.
 */
export function buildDeterministicDraft(
  kind: Exclude<ActionDraftKind, 'faq'>,
  facts: DraftSiteFacts,
  actionKind: ActionKind,
  params: ActionParamMap,
): DraftCheck<string> {
  if (kind === 'llms-txt') {
    return validateLlmsTxt(buildLlmsTxt(facts), {
      brand: llmsTxtHeadingName(facts.brand),
      siteUrl: facts.domain,
    });
  }
  const question = typeof params.question === 'string' ? params.question : null;
  const target: SchemaDraftTarget =
    actionKind === 'page-for-question' && question !== null
      ? { kind: 'question', question }
      : { kind: 'business' };
  const checked = validateSchemaDraft(buildSchemaObject(facts, target), schemaContext(facts));
  return checked.ok ? { ok: true, value: `${jsonLdScript(checked.value)}\n` } : checked;
}
