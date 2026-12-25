import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import { SubscriptionScreen } from './SubscriptionScreen';
import { subscriptionCopy } from './subscription-copy';
import { formatUsd } from './subscription-money';
import { counted, endSentence } from './subscription-plural';
import { details, stubApi, view } from './subscription-test-support';

const LANGUAGES = ['en', 'uk', 'ru'] as const satisfies readonly Language[];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a date at the end of a sentence', () => {
  // Ukrainian and Russian dates end in "р." and "г.": a sentence must not add another point.
  const lines = (language: Language): string[] => {
    const copy = subscriptionCopy[language];
    const date = formatDate('2027-01-23T12:00:00.000Z', language);
    return [
      copy.pendingChange('Pro', date),
      copy.downgradeScheduled('Pro', date),
      copy.downgradeExtraSitesConfirm('Pro', date, 2),
      copy.downgradeExtraSitesConfirm('Pro', date, 2, date),
      copy.extraSitesEndingOn(date),
      copy.extraSitesDecreaseNoteOn(date),
      copy.extraSitesPendingOn(3, date),
      copy.extraSitesRemoveConfirmOn(date),
      copy.cancelConfirm(date),
      copy.scheduledCancelBody(date),
      copy.pastDueBody(date),
      copy.renewsOn(date, 'month'),
    ];
  };

  it.each(LANGUAGES)('has no doubled full stop in %s', (language) => {
    for (const line of lines(language)) {
      expect(line).not.toContain('..');
      expect(line).not.toMatch(/\s\./);
    }
  });

  it('still ends each of them with one full stop', () => {
    for (const language of LANGUAGES) {
      for (const line of lines(language)) expect(line.endsWith('.')).toBe(true);
    }
    expect(endSentence('a.')).toBe('a.');
    expect(endSentence('a')).toBe('a.');
  });

  it.each(['uk', 'ru'] as const)('renders a clean date on the screen in %s', async (language) => {
    stubApi(() =>
      view(
        details({
          pendingTier: 'Monitor',
          pendingChangeAt: '2027-02-06T12:00:00.000Z',
          currentPeriodEnd: '2027-02-09T12:00:00.000Z',
        }),
      ),
    );
    render(<SubscriptionScreen language={language} />);
    await screen.findByRole('heading', { name: subscriptionCopy[language].changePlanTitle });
    expect(document.body.textContent).not.toContain('..');
  });
});

describe('counts with their nouns', () => {
  it.each([
    ['en', 1, 'Up to 1 site and 1 question.'],
    ['en', 3, 'Up to 3 sites and 3 questions.'],
    ['uk', 1, 'До 1 сайту і 1 запитання.'],
    ['uk', 2, 'До 2 сайтів і 2 запитань.'],
    ['uk', 5, 'До 5 сайтів і 5 запитань.'],
    ['uk', 21, 'До 21 сайту і 21 запитання.'],
    ['uk', 12, 'До 12 сайтів і 12 запитань.'],
    ['ru', 1, 'До 1 сайта и 1 вопроса.'],
    ['ru', 3, 'До 3 сайтов и 3 вопросов.'],
    ['ru', 21, 'До 21 сайта и 21 вопроса.'],
  ] as const)('says the limits in %s for %i', (language, count, expected) => {
    expect(subscriptionCopy[language].limitsLine({ sites: count, questions: count })).toBe(
      expected,
    );
  });

  it('forms the count of extra sites', () => {
    const forms = ['сайт', 'сайти', 'сайтів'] as const;
    expect(counted('uk', 1, forms)).toBe('1 сайт');
    expect(counted('uk', 4, forms)).toBe('4 сайти');
    expect(counted('uk', 11, forms)).toBe('11 сайтів');
    expect(subscriptionCopy.uk.extraSitesCurrent(1)).toBe('У вас 1 додатковий сайт.');
    expect(subscriptionCopy.ru.extraSitesCurrent(2)).toBe('У вас 2 дополнительных сайта.');
    expect(subscriptionCopy.en.extraSitesCurrent(1)).toBe('You have 1 extra site.');
  });
});

describe('dollar prices', () => {
  it('keeps one ordinary space before USD and no doubled spaces', () => {
    for (const language of ['uk', 'ru'] as const) {
      const price = formatUsd(79000, language);
      expect(price.endsWith(' USD')).toBe(true);
      expect(price).not.toMatch(/\u00a0USD|\s\s/);
    }
    expect(formatUsd(7900, 'en')).toBe('$79');
    expect(formatUsd(1550, 'en')).toBe('$15.50');
  });
});

describe('what a failed money change never claims', () => {
  it.each(LANGUAGES)('says it is unconfirmed, not "nothing was charged", in %s', (language) => {
    const { changeUnconfirmed, genericError, unsafeLink } = subscriptionCopy[language];
    expect(changeUnconfirmed).not.toBe(genericError);
    for (const text of [changeUnconfirmed, unsafeLink]) {
      expect(text).not.toMatch(/nothing was charged|нічого не списано|ничего не списано/i);
    }
  });
});

describe('the words every state needs', () => {
  it.each(LANGUAGES)('has a refusal in %s for the add-on codes', (language) => {
    const { errors, genericError } = subscriptionCopy[language];
    for (const code of [
      'ADDON_MISSING',
      'ADDON_EXISTS',
      'PERIOD_MISMATCH',
      'ADDON_ENDING',
      'ADDON_CHANGE_PENDING',
    ]) {
      expect(errors[code]).toBeTruthy();
      expect(errors[code]).not.toBe(genericError);
    }
  });
});
