/** Keeps "р." / "г." with its year when a date wraps, in the one place a date can break. */
export function keepYearMark(date: string): string {
  return date.replace(/\s([рг]\.)$/, '\u00A0$1');
}
