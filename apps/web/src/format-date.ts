import { INTL_LOCALES, type Language } from './i18n';

/**
 * A calendar date in the reader's language — "18 September 2026",
 * «18 вересня 2026 р.», «18 сентября 2026 г.» — or a dash when there is none.
 *
 * One helper for every screen that shows a date on its own: the account, the
 * report blocks and the client report each had a copy, and the copies had
 * already drifted apart in month style and null handling.
 */
/** English dates read as "18 September 2026", so en uses the British order. */
const DATE_LOCALES: Readonly<Record<Language, string>> = { ...INTL_LOCALES, en: 'en-GB' };

/**
 * `timeZone` names the zone the calendar day is read in; without one the browser's zone is used.
 * A name the browser does not know falls back to UTC rather than throwing in the middle of a render.
 */
export function formatDate(
  value: string | null,
  language: Language,
  month: 'long' | 'short' = 'long',
  timeZone?: string,
): string {
  if (value === null) return '—';
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month, year: 'numeric' };
  const date = new Date(value);
  if (timeZone === undefined) return date.toLocaleDateString(DATE_LOCALES[language], options);
  try {
    return date.toLocaleDateString(DATE_LOCALES[language], { ...options, timeZone });
  } catch {
    // An unknown zone name throws a RangeError: UTC is the account's default zone too.
    return date.toLocaleDateString(DATE_LOCALES[language], { ...options, timeZone: 'UTC' });
  }
}
