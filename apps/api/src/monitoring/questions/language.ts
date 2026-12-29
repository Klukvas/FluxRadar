// The language questions are asked in.
//
// The market language is the customer's choice at activation: Ukrainian or
// English by default, Russian only when they pick it, Polish only for a `.pl`
// address. The sites service enforces that on the way in; this module is the
// second lock, so a stored value that should not exist is never asked in.

import type { MonitoringMarketLanguage } from '@fluxradar/contracts';

const DEFAULT_LANGUAGE: MonitoringMarketLanguage = 'en';

export function isPolishDomain(domain: string): boolean {
  try {
    return new URL(domain).hostname.toLowerCase().endsWith('.pl');
  } catch {
    return domain.trim().toLowerCase().endsWith('.pl');
  }
}

/** The languages a site may be asked in; Polish is offered for `.pl` addresses only. */
export function allowedQuestionLanguages(domain: string): readonly MonitoringMarketLanguage[] {
  return isPolishDomain(domain) ? ['uk', 'en', 'ru', 'pl'] : ['uk', 'en', 'ru'];
}

/** The language to ask in: the stored market language when the site may use it, else English. */
export function effectiveQuestionLanguage(site: {
  readonly domain: string;
  readonly marketLanguage: string;
}): MonitoringMarketLanguage {
  const allowed = allowedQuestionLanguages(site.domain);
  return allowed.find((language) => language === site.marketLanguage) ?? DEFAULT_LANGUAGE;
}

const CYRILLIC = /\p{Script=Cyrillic}/gu;
const LATIN = /\p{Script=Latin}/gu;
const UKRAINIAN_ONLY_LETTERS = /[іїєґІЇЄҐ]/u;
const RUSSIAN_ONLY_LETTERS = /[ыэъёЫЭЪЁ]/u;

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

/**
 * Whether a generated question is written in the language it was asked for.
 *
 * A cheap model sometimes answers in English to a Ukrainian brief. This does
 * not detect a language, it rejects the clear mismatches: the wrong script, a
 * Ukrainian-only letter in a Russian question and the other way round.
 */
export function matchesQuestionLanguage(text: string, language: MonitoringMarketLanguage): boolean {
  const cyrillic = count(text, CYRILLIC);
  const latin = count(text, LATIN);
  const letters = cyrillic + latin;
  if (letters === 0) return false;
  if (language === 'uk' || language === 'ru') {
    if (cyrillic / letters < 0.8) return false;
    if (language === 'uk') return !RUSSIAN_ONLY_LETTERS.test(text);
    return !UKRAINIAN_ONLY_LETTERS.test(text);
  }
  return latin / letters >= 0.8;
}
