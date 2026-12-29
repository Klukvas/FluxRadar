// The monitoring blocks and wording must not be part of the first client render: the
// prerendered page has none of them, so hydration has to draw exactly what the build drew,
// even when the prices have already been read and say monitoring is on.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { initialPublicRoute } from './app-routes';
import { monitoringMethodologyCopy } from './monitoring-methodology-copy';
import { monitoringPricingCopy } from './monitoring-pricing-copy';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';
import { readPageLoadPrices, resetPublicPrices } from './public-prices';
import { staticPublicFiles } from './static-public-render';

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';
const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as object;
const template = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

/** The markup the build writes, rendered without a browser as the build renders it. */
function prerender(): ReturnType<typeof staticPublicFiles> {
  vi.stubGlobal('window', undefined);
  vi.stubGlobal('document', undefined);
  try {
    return staticPublicFiles(template);
  } finally {
    vi.unstubAllGlobals();
  }
}

const files = prerender();

type HydratedPage = 'pricing' | 'checks' | 'faq';

function rootMarkup(page: HydratedPage, language: 'en' | 'uk' | 'ru'): string {
  const fileName = `${publicPagePath(page, language).slice(1)}/index.html`;
  const html = files.find((file) => file.fileName === fileName)?.html;
  if (html === undefined) throw new Error(`Missing prerender for ${fileName}`);
  const start = html.indexOf('>', html.indexOf('data-public-snapshot=')) + 1;
  return html.slice(start, html.lastIndexOf('</div>', html.indexOf('<noscript', start)));
}

let root: Root | null = null;

async function hydrate(page: HydratedPage, language: 'en' | 'uk' | 'ru', data: object) {
  window.history.replaceState(null, '', publicPagePath(page, language));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      new URL(input).pathname === '/billing/prices'
        ? Response.json({ success: true, data, error: null })
        : Response.json(
            { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No' } },
            { status: 401 },
          ),
    ),
  );
  // Already answered before the first client render.
  await readPageLoadPrices();
  const container = document.createElement('div');
  container.innerHTML = rootMarkup(page, language);
  document.body.appendChild(container);
  const onRecoverableError = vi.fn();
  await act(async () => {
    root = hydrateRoot(
      container,
      <App initialRoute={initialPublicRoute({ page, language })} initialLanguage={language} />,
      { onRecoverableError },
    );
  });
  await act(() => new Promise((done) => setTimeout(done, 0)));
  return { container, onRecoverableError };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  resetPublicPrices();
  window.history.replaceState(null, '', '/');
});

/** A piece of text each page gains once monitoring is on. */
const ADDED_TEXT = {
  pricing: (language: 'en' | 'uk' | 'ru') => monitoringPricingCopy[language].heading,
  checks: (language: 'en' | 'uk' | 'ru') => monitoringMethodologyCopy[language].heading,
  faq: (language: 'en' | 'uk' | 'ru') =>
    pricingPageCopy[language].monitoringSubscription.faqLastParagraph,
};

describe.each(['pricing', 'checks', 'faq'] as const)(
  'hydrating the prerendered /%s page',
  (page) => {
    it.each(['en', 'uk', 'ru'] as const)(
      'matches the server markup and then adds the monitoring text in %s',
      async (language) => {
        const { container, onRecoverableError } = await hydrate(page, language, sample);
        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(container.textContent).toContain(ADDED_TEXT[page](language));
      },
    );

    it('adds nothing when monitoring is off', async () => {
      const off = { ...sample, monitoringEnabled: false, subscriptions: null };
      const { container, onRecoverableError } = await hydrate(page, 'en', off);
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain(ADDED_TEXT[page]('en'));
    });
  },
);
