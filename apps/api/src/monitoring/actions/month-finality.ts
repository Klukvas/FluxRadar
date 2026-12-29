// When a finished month's report stops changing (D-C70).
//
// A month's report is built from history entries dated inside the month. A check of that month can
// be recorded late, so the report may still change for 7 days after the month ends; after that it is
// final and nothing recorded later changes it. The PDF is offered only once the month is final, and
// until then the web says "final on <date>". Pure: the time is an argument.

import { MONTH_FINAL_AFTER_DAYS } from '../retention-windows.ts';

export { MONTH_FINAL_AFTER_DAYS };
const MONTH_FINAL_AFTER_MS = MONTH_FINAL_AFTER_DAYS * 24 * 60 * 60 * 1000;

/** The moment a month that ended at `monthEnd` becomes final: entries recorded up to it still count. */
export function monthFinalAt(monthEnd: Date): Date {
  return new Date(monthEnd.getTime() + MONTH_FINAL_AFTER_MS);
}

/** True once `now` is past `monthFinalAt`: by then every entry that counts has been recorded. */
export function isMonthFinal(monthEnd: Date, now: Date): boolean {
  return now.getTime() > monthFinalAt(monthEnd).getTime();
}
