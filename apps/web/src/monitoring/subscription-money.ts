// Prices on the subscription screen. The charge is always in US dollars; for a
// Ukrainian or Russian reader an approximate hryvnia amount goes next to it.

import { INTL_LOCALES, type Language } from '../i18n';
import { UAH_REFERENCE } from '../payment-trust';

const NON_BREAKING_SPACE = '\u00a0';
const UAH_ROUNDING_STEP = 10;

/**
 * "$79", "79 USD". The space before USD is an ordinary one: the locale's own
 * no-break space drew a double gap in the running text.
 */
export function formatUsd(cents: number, language: Language): string {
  const digits = cents % 100 === 0 ? 0 : 2;
  if (language === 'en') {
    return new Intl.NumberFormat(INTL_LOCALES.en, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: digits,
    }).format(cents / 100);
  }
  const number = new Intl.NumberFormat(INTL_LOCALES[language], {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100);
  return `${number} USD`;
}

/**
 * The dollar price in hryvnias, rounded to ten, at the display reference rate of
 * the public pages; null for English, which has no local currency to show.
 */
export function approximateLocalAmount(cents: number, language: Language): string | null {
  if (language === 'en') return null;
  const hryvnias =
    Math.round(((cents / 100) * UAH_REFERENCE.perUsd) / UAH_ROUNDING_STEP) * UAH_ROUNDING_STEP;
  const grouped = String(hryvnias).replace(/\B(?=(\d{3})+(?!\d))/g, NON_BREAKING_SPACE);
  return `${grouped} грн`;
}
