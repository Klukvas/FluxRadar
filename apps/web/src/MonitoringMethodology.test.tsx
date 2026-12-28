import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Language } from './i18n';
import { MonitoringMethodology, MonitoringMethodologyBlock } from './MonitoringMethodology';
import { monitoringMethodologyCopy } from './monitoring-methodology-copy';
import { resetPublicPrices } from './public-prices';
import type { MonitoringOffers } from './use-monitoring-offers';

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';
const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as {
  readonly subscriptions: MonitoringOffers;
};

const REQUIRED: Readonly<Record<Language, readonly string[]>> = {
  en: [
    'web search',
    'Without personalisation',
    'servers in the EU',
    'trend and the share of mentions',
    'Gemini without search',
    'Claude monthly',
    'fast search mode',
    'in Telegram',
  ],
  uk: [
    'пошуком в інтернеті',
    'без персоналізації',
    'у ЄС',
    'тренд і частку згадок',
    'Gemini без пошуку',
    'Claude щомісяця',
    'швидкому режимі пошуку',
    'у Telegram',
  ],
  ru: [
    'поиском в интернете',
    'без персонализации',
    'в ЕС',
    'тренд и долю упоминаний',
    'Gemini без поиска',
    'Claude ежемесячно',
    'быстром режиме поиска',
    'в Telegram',
  ],
};

const FORBIDDEN = [
  /guarantee/i,
  /гарант/i,
  /you are not listed on/i,
  /вас немає в каталозі|вас нет в каталоге/i,
  /one search per question/i,
  /trial|пробн/i,
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPublicPrices();
});

describe.each(['en', 'uk', 'ru'] as const)('the methodology block in %s', (language) => {
  const show = () => {
    const page = render(
      <MonitoringMethodologyBlock language={language} offers={sample.subscriptions} id="method" />,
    );
    return page.container.textContent ?? '';
  };

  it('states how it measures', () => {
    const text = show().toLowerCase();
    for (const phrase of REQUIRED[language]) {
      expect(text).toContain(phrase.toLowerCase());
    }
  });

  it('promises nothing it cannot show', () => {
    const text = show();
    for (const pattern of FORBIDDEN) {
      expect(text).not.toMatch(pattern);
    }
  });

  it('takes the Claude question counts from the offer', () => {
    const copy = monitoringMethodologyCopy[language];
    expect(show()).toContain(copy.claudeCount(25, 'Pro'));
    expect(document.body.textContent).toContain(copy.claudeCount(100, 'Agency'));
    expect(document.body.textContent).not.toContain(copy.claudeCount(0, 'Monitor'));
  });
});

it('keeps llms.txt and FAQ markup as suggestions without a promise', () => {
  render(<MonitoringMethodologyBlock language="en" offers={sample.subscriptions} id="method" />);
  const text = document.body.textContent ?? '';
  expect(text).toContain('llms.txt is a proposed convention that no assistant has confirmed using');
  expect(text).toContain('FAQ markup comes with no rich-result promise');
});

it('draws the /checks block only once the offer says monitoring exists', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ success: true, data: sample, error: null })),
  );
  render(<MonitoringMethodology language="en" />);
  expect(screen.queryByRole('heading')).toBeNull();
  expect(
    await screen.findByRole('heading', { name: monitoringMethodologyCopy.en.heading }),
  ).toBeInTheDocument();
});
