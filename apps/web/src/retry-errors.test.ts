import { afterEach, describe, expect, it, vi } from 'vitest';

import { appActions, type ActionContext } from './app-actions';
import type { Language } from './i18n';

/** Each code with the English the API sends beside it (api/src/billing/report-access.ts). */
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
] as const;

/** What the alert says after a retry the API answered with 409 and this code. */
async function alertAfterRetry(
  language: Language,
  code: string,
  message: string,
): Promise<unknown> {
  const body = JSON.stringify({ success: false, data: null, error: { code, message } });
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(body, { status: 409, headers: { 'content-type': 'application/json' } }),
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

describe('a refused retry of a monthly scan', () => {
  it.each(REFUSALS)('says %s in the language of the page', async (code, message, expected) => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(await alertAfterRetry(language, code, message)).toMatch(expected[language]);
    }
  });

  it('keeps the API’s words for a refusal it has no sentence for', async () => {
    const message = 'this scan has no unfinished section';
    expect(await alertAfterRetry('uk', 'RETRY_NOT_AVAILABLE', message)).toBe(message);
  });
});
