// The reduced-limit label (D-C66) is written twice: the web draws it from its reports copy, the
// PDFs from `copy.ts`. A customer reads both for one scan, so this holds them to the same words.
// The web copy is loaded by its path, as `action-copy.parity.test.ts` does, so the API build
// never compiles web code.

import { MONITORING_GRANT_SCAN_PLANS, TARIFFS } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { GRANT_SCAN_REQUEST_LABEL, grantScanReportLabel } from './copy.ts';

type Language = 'en' | 'uk' | 'ru';

interface WebReportsCopy {
  readonly reportsCopy: Readonly<
    Record<
      Language,
      {
        readonly requestLimit: (limit: number) => string;
        readonly reportLimitNote: (limit: number, isBelowOneTime: boolean) => string;
      }
    >
  >;
}

const WEB_COPY_URL = new URL('../../../../web/src/monitoring/reports-copy.ts', import.meta.url);
const LANGUAGES: readonly Language[] = ['en', 'uk', 'ru'];
const BELOW_ONE_TIME = TARIFFS.Complete.aiRequestLimit - 1;

async function loadWebCopy(): Promise<WebReportsCopy> {
  return (await import(/* @vite-ignore */ WEB_COPY_URL.href)) as WebReportsCopy;
}

describe('the reduced-limit label in the web report and in the PDF', () => {
  it.each(LANGUAGES)('is the same base label in %s', async (language) => {
    const { reportsCopy } = await loadWebCopy();
    expect(GRANT_SCAN_REQUEST_LABEL[language](50)).toBe(reportsCopy[language].requestLimit(50));
  });

  it.each(LANGUAGES)('adds the same lower-ceiling tail in %s', async (language) => {
    const { reportsCopy } = await loadWebCopy();
    const inPdf = grantScanReportLabel(language, BELOW_ONE_TIME, 'Complete', false);
    expect(inPdf).not.toBe(GRANT_SCAN_REQUEST_LABEL[language](BELOW_ONE_TIME));
    expect(inPdf).toBe(reportsCopy[language].reportLimitNote(BELOW_ONE_TIME, true));
  });

  // A plan missing from the PDF's own list would silently lose the tail for its customers.
  it.each(MONITORING_GRANT_SCAN_PLANS)('adds the tail to a reduced %s scan', async (plan) => {
    const { reportsCopy } = await loadWebCopy();
    const reduced = TARIFFS[plan].aiRequestLimit - 1;
    for (const language of LANGUAGES) {
      const inPdf = grantScanReportLabel(language, reduced, plan, false);
      expect(inPdf, language).not.toBe(GRANT_SCAN_REQUEST_LABEL[language](reduced));
      expect(inPdf, language).toBe(reportsCopy[language].reportLimitNote(reduced, true));
    }
  });

  it.each(LANGUAGES)('is the base label alone on a branded cover in %s', (language) => {
    expect(grantScanReportLabel(language, BELOW_ONE_TIME, 'Complete', true)).toBe(
      GRANT_SCAN_REQUEST_LABEL[language](BELOW_ONE_TIME),
    );
  });
});

// The limit also pays for question generation and UX review, direct questions and Gemini run
// without search, and Perplexity documents no cap, so no line can say how often a request searches.
describe('the reduced-limit label in the PDF', () => {
  it.each(LANGUAGES)('claims no search in %s', (language) => {
    const label = grantScanReportLabel(language, BELOW_ONE_TIME, 'Complete', false);
    expect(label).not.toMatch(/search|пошук|поиск/i);
  });
});
