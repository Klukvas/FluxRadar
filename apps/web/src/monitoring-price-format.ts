// How monitoring prices are written: the dollar price is the price, the hryvnia and zloty
// figures are approximations at the day's rate, each with its source and date.

import { INTL_LOCALES, type Language } from './i18n';
import type { FxRate, FxView } from './use-monitoring-offers';

const NON_BREAKING_SPACE = '\u00a0';
const MONTHS_PER_YEAR = 12;
const MONTHS_PAID_WITH_TWO_FREE = 10;

export type LocalCurrency = 'uah' | 'pln';

const ROUNDING_STEP: Readonly<Record<LocalCurrency, number>> = { uah: 10, pln: 1 };
const CURRENCY_SIGN: Readonly<Record<LocalCurrency, string>> = { uah: '₴', pln: 'zł' };
const CURRENCY_SUFFIX: Readonly<Record<LocalCurrency, string>> = { uah: 'грн', pln: 'zł' };

/** English writes the sign first and groups with commas; Ukrainian and Russian the reverse. */
export function approximateAmount(
  cents: number,
  currency: LocalCurrency,
  perUsd: number,
  language: Language,
): string {
  const step = ROUNDING_STEP[currency];
  const amount = Math.round(((cents / 100) * perUsd) / step) * step;
  const separator = language === 'en' ? ',' : NON_BREAKING_SPACE;
  const grouped = String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return language === 'en'
    ? `≈${NON_BREAKING_SPACE}${CURRENCY_SIGN[currency]}${grouped}`
    : `≈${NON_BREAKING_SPACE}${grouped}${NON_BREAKING_SPACE}${CURRENCY_SUFFIX[currency]}`;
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
  return `${amount} (${rate.source}, ${formatRateDate(rate.rateDate, language)})`;
}

/** "(NBU, 23.12.2026)" after the static one-time hryvnia estimate; nothing without a date. */
export function estimateDateSuffix(isoDate: string | null, language: Language): string {
  return isoDate === null ? '' : ` (NBU, ${formatRateDate(isoDate, language)})`;
}

/** The line under a price, or null when there is no fresh rate for either currency. */
export function approximateLine(
  cents: number,
  fx: FxView | null | undefined,
  language: Language,
): string | null {
  if (fx === null || fx === undefined) return null;
  const parts = [
    approximatePart(cents, 'uah', fx.uah, language),
    approximatePart(cents, 'pln', fx.pln, language),
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' · ');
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
