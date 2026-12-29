// Counts with their nouns. Ukrainian and Russian have three forms (1, 2-4, 5+ with
// the 11-14 exception); English has two.

import type { Language } from '../i18n';

export type PluralForms = readonly [one: string, few: string, many: string];

function formIndex(language: Language, count: number): 0 | 1 | 2 {
  if (language === 'en') return count === 1 ? 0 : 2;
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return 0;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 1;
  return 2;
}

/** "1 site", "3 сайти", "5 сайтів": the number and the noun in the right form. */
export function counted(language: Language, count: number, forms: PluralForms): string {
  return `${count} ${forms[formIndex(language, count)]}`;
}

/** A sentence that ends in a date already ends in a full stop in Ukrainian and Russian ("р.", "г."). */
export function endSentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}
