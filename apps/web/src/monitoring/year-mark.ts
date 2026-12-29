/** Keeps "р." / "г." with its year when a date wraps, in the one place a date can break. */
export function keepYearMark(date: string): string {
  return date.replace(/\s([рг]\.)$/, '\u00A0$1');
}

/**
 * A date that ends a sentence: the Ukrainian and Russian year abbreviation ("2027 р.", "2027 г.")
 * already ends in a full stop, and a second one after it reads as a typo.
 */
export function endingSentence(date: string): string {
  return date.endsWith('.') ? date.slice(0, -1) : date;
}
