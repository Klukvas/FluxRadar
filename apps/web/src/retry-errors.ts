import { ApiRequestError } from './api';
import type { Language } from './i18n';

// The API writes its messages in English only, so a refused retry is said by its code, in the
// language of the page. A code without a sentence gets the general one.
type Sentence = Readonly<Record<Language, string>>;

const REFUSALS = new Map<string, Sentence>([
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
    // No monthly scan runs for anyone: the emergency stop, monitoring off or unfit models.
    'MONITORING_GRANT_HELD',
    {
      en: 'Monthly scans are paused for now, so the retry did not start. Your report is kept; try again once they resume.',
      uk: 'Щомісячні перевірки зараз призупинено, тому повтор не запустився. Звіт збережено; спробуйте ще раз, коли їх відновлять.',
      ru: 'Ежемесячные проверки сейчас приостановлены, поэтому повтор не запустился. Отчёт сохранён; попробуйте ещё раз, когда их возобновят.',
    },
  ],
  [
    // A past month, a spent budget or an inactive subscription: one code for all three.
    'MONITORING_GRANT_UNAVAILABLE',
    {
      en: 'This monthly scan cannot be run again: its service month is over, its budget is spent or the subscription is not active.',
      uk: 'Це місячне сканування не можна запустити знову: його сервісний місяць закінчився, бюджет витрачено або підписка неактивна.',
      ru: 'Это месячное сканирование нельзя запустить снова: его сервисный месяц закончился, бюджет израсходован или подписка неактивна.',
    },
  ],
  [
    'ENTITLEMENT_INACTIVE',
    {
      en: 'This scan cannot be retried: access to it has ended or been suspended.',
      uk: 'Це сканування не можна повторити: доступ до нього завершився або його призупинено.',
      ru: 'Это сканирование нельзя повторить: доступ к нему закончился или приостановлен.',
    },
  ],
  [
    'PLAN_RETIRED',
    {
      en: 'This scan belongs to a plan that is no longer available, so it cannot be retried.',
      uk: 'Це сканування належить до тарифу, якого вже немає, тому повторити його не можна.',
      ru: 'Это сканирование относится к тарифу, которого больше нет, поэтому повторить его нельзя.',
    },
  ],
  [
    // Nothing unfinished, or the report's AI answer is still being added.
    'RETRY_NOT_ALLOWED',
    {
      en: 'There is nothing to retry in this scan right now.',
      uk: 'Зараз у цьому скануванні нічого повторювати.',
      ru: 'Сейчас в этом сканировании нечего повторять.',
    },
  ],
  [
    // The one retry is used, or the scan moved on since the page was loaded.
    'INVALID_TRANSITION',
    {
      en: 'This scan cannot be retried: the retry has already been used or the scan has changed. Reload the page.',
      uk: 'Це сканування не можна повторити: повторну спробу вже використано або сканування змінилося. Оновіть сторінку.',
      ru: 'Это сканирование нельзя повторить: повторная попытка уже использована или сканирование изменилось. Обновите страницу.',
    },
  ],
  [
    'NOT_FOUND',
    {
      en: 'This scan was not found.',
      uk: 'Це сканування не знайдено.',
      ru: 'Это сканирование не найдено.',
    },
  ],
  [
    'UNAUTHORIZED',
    {
      en: 'Your session has expired. Sign in again to continue.',
      uk: 'Ваш сеанс завершився. Увійдіть знову, щоб продовжити.',
      ru: 'Ваш сеанс завершился. Войдите снова, чтобы продолжить.',
    },
  ],
  [
    'RATE_LIMITED',
    {
      en: 'Too many attempts. Try again in a few minutes.',
      uk: 'Забагато спроб. Спробуйте за кілька хвилин.',
      ru: 'Слишком много попыток. Попробуйте через несколько минут.',
    },
  ],
]);

/** The API was not reached, or it failed. */
const UNAVAILABLE: Sentence = {
  en: 'FluxRadar is temporarily unavailable. Try again in a moment.',
  uk: 'FluxRadar тимчасово недоступний. Спробуйте трохи пізніше.',
  ru: 'FluxRadar временно недоступен. Попробуйте чуть позже.',
};

const NOT_STARTED: Sentence = {
  en: 'The retry could not start. Try again.',
  uk: 'Повтор не запустився. Спробуйте ще раз.',
  ru: 'Повтор не запустился. Попробуйте ещё раз.',
};

/** What to tell the owner when a retry did not start. */
export function retryErrorMessage(caught: unknown, language: Language): string {
  if (!(caught instanceof ApiRequestError)) return NOT_STARTED[language];
  const coded = caught.code === null ? undefined : REFUSALS.get(caught.code);
  if (coded !== undefined) return coded[language];
  const isUnavailable = caught.status === 0 || caught.status >= 500;
  return (isUnavailable ? UNAVAILABLE : NOT_STARTED)[language];
}
