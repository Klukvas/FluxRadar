// How monitoring prices are written: the dollar price is the price, the hryvnia and zloty
// figures are approximations at the day's rate, each with its source and date.

import { INTL_LOCALES, type Language } from './i18n';
import type { FxRate, FxView } from './use-monitoring-offers';

const NON_BREAKING_SPACE = '\u00a0';
const MONTHS_PER_YEAR = 12;
const MONTHS_PAID_WITH_TWO_FREE = 10;

export type LocalCurrency = 'uah' | 'pln';

const ROUNDING_STEP: Readonly<Record<LocalCurrency, number>> = { uah: 10, pln: 1 };
/** What goes before the figure in English; zlotys take their code there. */
const ENGLISH_PREFIX: Readonly<Record<LocalCurrency, string>> = {
  uah: '₴',
  pln: `PLN${NON_BREAKING_SPACE}`,
};
const CURRENCY_SUFFIX: Readonly<Record<LocalCurrency, string>> = { uah: 'грн', pln: 'zł' };
const CYRILLIC_SOURCE: Readonly<Record<FxRate['source'], string>> = { NBU: 'НБУ', NBP: 'НБП' };

/** English writes the sign first and groups with commas; Ukrainian and Russian the reverse. */
function grouped(amount: string, language: Language): string {
  const separator = language === 'en' ? ',' : NON_BREAKING_SPACE;
  return amount.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/** The dollar price as the one-time cards write it, "$39 USD". */
export function listPrice(cents: number, language: Language): string {
  const [whole = '', fraction = ''] = (cents / 100).toFixed(2).split('.');
  const decimal = language === 'en' ? '.' : ',';
  const tail = fraction === '00' ? '' : `${decimal}${fraction}`;
  return `$${grouped(whole, language)}${tail} USD`;
}

/** The same price inside a sentence, where the figure must not be parted from "USD". */
export function listPriceInText(cents: number, language: Language): string {
  return listPrice(cents, language).replaceAll(' ', NON_BREAKING_SPACE);
}

export function approximateAmount(
  cents: number,
  currency: LocalCurrency,
  perUsd: number,
  language: Language,
): string {
  const step = ROUNDING_STEP[currency];
  const amount = Math.round(((cents / 100) * perUsd) / step) * step;
  const figure = grouped(String(amount), language);
  return language === 'en'
    ? `≈${NON_BREAKING_SPACE}${ENGLISH_PREFIX[currency]}${figure}`
    : `≈${NON_BREAKING_SPACE}${figure}${NON_BREAKING_SPACE}${CURRENCY_SUFFIX[currency]}`;
}

/** "24 Dec 2026" in English, "24.12.2026" in Ukrainian and Russian. */
export function formatRateDate(isoDate: string, language: Language): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : INTL_LOCALES[language], {
    day: language === 'en' ? 'numeric' : '2-digit',
    month: language === 'en' ? 'short' : '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function approximatePart(
  cents: number,
  currency: LocalCurrency,
  rate: FxRate | null,
  language: Language,
): string | null {
  if (rate === null || !(rate.perUsd > 0)) return null;
  const amount = approximateAmount(cents, currency, rate.perUsd, language);
  const source = sourceName(rate.source, language);
  // A currency never breaks across lines; only the two of them may.
  return `${amount} (${source}, ${formatRateDate(rate.rateDate, language)})`.replaceAll(
    ' ',
    NON_BREAKING_SPACE,
  );
}

function sourceName(source: FxRate['source'], language: Language): string {
  return language === 'en' ? source : CYRILLIC_SOURCE[source];
}

/** "(NBU, 23 Dec 2026)" after the static one-time hryvnia estimate; nothing without a date. */
export function estimateDateSuffix(isoDate: string | null, language: Language): string {
  if (isoDate === null) return '';
  return ` (${sourceName('NBU', language)}, ${formatRateDate(isoDate, language)})`;
}

/** One figure per currency that has a fresh rate, to go under a price. */
export function approximateParts(
  cents: number,
  fx: FxView | null | undefined,
  language: Language,
): readonly string[] {
  if (fx === null || fx === undefined) return [];
  return [
    approximatePart(cents, 'uah', fx.uah, language),
    approximatePart(cents, 'pln', fx.pln, language),
  ].filter((part) => part !== null);
}

export function monthlyEquivalentCents(annualCents: number): number {
  return Math.round(annualCents / MONTHS_PER_YEAR);
}

/** Only an annual price of exactly ten months may be called "2 months free". */
export function hasTwoMonthsFree(price: {
  readonly priceMonthlyCents: number;
  readonly priceAnnualCents: number;
}): boolean {
  return price.priceAnnualCents === MONTHS_PAID_WITH_TWO_FREE * price.priceMonthlyCents;
}
