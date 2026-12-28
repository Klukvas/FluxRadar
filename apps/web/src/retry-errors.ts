import { ApiRequestError } from './api';
import type { Language } from './i18n';

// The API writes its messages in English only. A monthly scan that may not be run again is
// refused with a code (409), so the alert can say why in the page's language.
const MONTHLY_SCAN_REFUSALS = new Map<string, Readonly<Record<Language, string>>>([
  [
    // Our cost safeguard holds the account's budget until a review is done.
    'MONITORING_GRANT_PAUSED',
    {
      en: 'This monthly scan is paused by our cost safeguard while we review it. It can run again this month once the review is done.',
      uk: 'Це місячне сканування призупинив наш захист від перевитрат, поки ми його перевіряємо. Після перевірки його знову можна буде запустити цього місяця.',
      ru: 'Это месячное сканирование приостановила наша защита от перерасхода, пока мы его проверяем. После проверки его снова можно будет запустить в этом месяце.',
    },
  ],
  [
    // A past month, a spent budget or an inactive subscription: one code for all three.
    'MONITORING_GRANT_UNAVAILABLE',
    {
      en: 'This monthly scan cannot be run again: its service month is over, its budget is spent or the subscription is not active.',
      uk: 'Це місячне сканування не можна запустити знову: його сервісний місяць закінчився, бюджет витрачено або підписка не активна.',
      ru: 'Это месячное сканирование нельзя запустить снова: его сервисный месяц закончился, бюджет израсходован или подписка не активна.',
    },
  ],
]);

/** What to tell the owner when a retry did not start. Other refusals keep the API's words. */
export function retryErrorMessage(caught: unknown, language: Language): string {
  const coded =
    caught instanceof ApiRequestError && caught.code !== null
      ? MONTHLY_SCAN_REFUSALS.get(caught.code)
      : undefined;
  if (coded !== undefined) return coded[language];
  return caught instanceof Error ? caught.message : 'The retry could not start';
}
