import { afterEach, describe, expect, it, vi } from 'vitest';

import { appActions, type ActionContext } from './app-actions';
import type { Language } from './i18n';

/** Each code with the English the API sends beside it (api/src/billing, scans, auth). */
const REFUSALS = [
  [
    'MONITORING_GRANT_PAUSED',
    'this monthly scan is paused by our cost safeguard while we review it; it can run again this month once the review is done',
    {
      en: /paused by our cost safeguard/,
      uk: /захист від перевитрат/,
      ru: /защита от перерасхода/,
    },
  ],
  [
    'MONITORING_GRANT_UNAVAILABLE',
    'this monthly scan cannot be run again: its service month is over, its budget is spent or the subscription is not active',
    {
      en: /cannot be run again/,
      uk: /не можна запустити знову/,
      ru: /нельзя запустить снова/,
    },
  ],
  [
    'ENTITLEMENT_INACTIVE',
    'this scan is unavailable after entitlement expiry or suspension',
    { en: /expired or is suspended/, uk: /закінчився або призупинений/, ru: /закончился или/ },
  ],
  [
    'PLAN_RETIRED',
    'this scan belongs to a plan that is no longer available',
    { en: /no longer available/, uk: /тарифу, якого вже немає/, ru: /тарифу, которого больше нет/ },
  ],
  [
    'RETRY_NOT_ALLOWED',
    'the scan has no retryable module',
    { en: /nothing to retry/, uk: /нічого повторювати/, ru: /нечего повторять/ },
  ],
  [
    'INVALID_TRANSITION',
    'scan s: compare-and-set Partial -> Running matched no row',
    { en: /retry is already used/, uk: /вже використано/, ru: /уже использована/ },
  ],
  ['NOT_FOUND', 'resource not found', { en: /was not found/, uk: /не знайдено/, ru: /не найдено/ }],
  [
    'UNAUTHORIZED',
    'authentication required',
    { en: /session has expired/, uk: /сеанс завершився/, ru: /сеанс завершился/ },
  ],
  [
    'RATE_LIMITED',
    'too many requests, try again later',
    { en: /Too many attempts/, uk: /Забагато спроб/, ru: /Слишком много попыток/ },
  ],
] as const;

const GENERAL = {
  en: 'The retry could not start. Try again.',
  uk: 'Не вдалося запустити повторну спробу. Спробуйте ще раз.',
  ru: 'Не удалось запустить повторную попытку. Попробуйте ещё раз.',
} as const;

const UNAVAILABLE = {
  en: /temporarily unavailable/,
  uk: /тимчасово недоступний/,
  ru: /временно недоступен/,
} as const;

/** What the alert says after a retry the API answered with this status and code. */
async function alertAfterRetry(
  language: Language,
  code: string,
  message: string,
  status = 409,
): Promise<unknown> {
  const body = JSON.stringify({ success: false, data: null, error: { code, message } });
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(body, { status, headers: { 'content-type': 'application/json' } }),
      ),
    ),
  );
  const setError = vi.fn();
  // A refused retry touches nothing else of the shell.
  const context = { language, setError } as unknown as ActionContext;
  await appActions(context).retryScan('scan-1');
  return setError.mock.calls[0]?.[0];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a refused retry', () => {
  it.each(REFUSALS)('says %s in the language of the page', async (code, message, expected) => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(await alertAfterRetry(language, code, message)).toMatch(expected[language]);
    }
  });

  it('says the general sentence, not the API’s English, for a code it does not know', async () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(await alertAfterRetry(language, 'SOMETHING_NEW', 'a new refusal')).toBe(
        GENERAL[language],
      );
    }
  });

  it('says the service is unavailable when the API fails or is not reached', async () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(await alertAfterRetry(language, 'INTERNAL', 'internal server error', 500)).toMatch(
        UNAVAILABLE[language],
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(new TypeError('failed to fetch'))),
      );
      const setError = vi.fn();
      await appActions({ language, setError } as unknown as ActionContext).retryScan('scan-1');
      expect(setError.mock.calls[0]?.[0]).toMatch(UNAVAILABLE[language]);
    }
  });
});
