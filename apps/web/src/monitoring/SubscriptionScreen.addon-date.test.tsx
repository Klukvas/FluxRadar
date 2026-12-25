// The extra sites renew on their own date. When the server states it
// (`addonCurrentPeriodEnd`), the words name that date; without it they keep the general
// wording. Also the two refusals the server gives for a change that would mislead.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '../format-date';
import { SubscriptionScreen } from './SubscriptionScreen';
import { subscriptionCopy } from './subscription-copy';
import { envelope, refusal, stubApi, details, view, type Call } from './subscription-test-support';

const LANGUAGES = ['en', 'uk', 'ru'] as const;
const PLAN_END = '2027-02-09T12:00:00.000Z';
const ADDON_END = '2027-01-25T12:00:00.000Z';
const agency = (overrides = {}) =>
  details({
    tier: 'Agency',
    addonStatus: 'active',
    extraSiteUnits: 5,
    currentPeriodEnd: PLAN_END,
    addonCurrentPeriodEnd: ADDON_END,
    ...overrides,
  });
const isExtraSitesCall = (call: Call): boolean => call.path.endsWith('/extra-sites');

beforeEach(() => {
  // Only the date is faked, so waiting for the screen still runs on the real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-10T12:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('extra sites that are ending', () => {
  it.each(LANGUAGES)('say the date they end on, in %s', async (language) => {
    stubApi(() => view(agency({ addonStatus: 'scheduled_cancel' })));
    render(<SubscriptionScreen language={language} />);
    const words = subscriptionCopy[language];
    const ending = await screen.findByText(
      words.extraSitesEndingOn(formatDate(ADDON_END, language)),
    );
    expect(ending.textContent).toContain(formatDate(ADDON_END, language));
    expect(ending.textContent).not.toContain('..');
  });

  it('keep the general wording when the server does not state the date', async () => {
    stubApi(() => view(agency({ addonStatus: 'scheduled_cancel', addonCurrentPeriodEnd: null })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(subscriptionCopy.en.extraSitesEnding)).toBeTruthy();
  });
});

describe('extra sites that are not paid', () => {
  it.each(['past_due', 'paused', 'held'])(
    'keep the general wording for a %s add-on, not its period date',
    async (addonStatus) => {
      const words = subscriptionCopy.en;
      stubApi(() => view(agency({ addonStatus, pendingExtraSiteUnits: 3 })));
      render(<SubscriptionScreen language="en" />);
      await screen.findByText(words.extraSitesTitle);
      expect(document.body.textContent).not.toContain(formatDate(ADDON_END, 'en'));
    },
  );

  it('keep the general wording once the add-on period date is in the past', async () => {
    vi.setSystemTime(new Date('2027-01-26T12:00:00.000Z'));
    stubApi(() => view(agency({ addonStatus: 'scheduled_cancel' })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(subscriptionCopy.en.extraSitesEnding)).toBeTruthy();
    expect(document.body.textContent).not.toContain(formatDate(ADDON_END, 'en'));
  });
});

describe('a decrease of the extra sites', () => {
  it.each(LANGUAGES)('is dated by the extra-sites period end, in %s', async (language) => {
    const words = subscriptionCopy[language];
    const date = formatDate(ADDON_END, language);
    stubApi(
      () => view(agency()),
      (call) =>
        isExtraSitesCall(call) ? envelope(view(agency({ pendingExtraSiteUnits: 3 }))) : null,
    );
    render(<SubscriptionScreen language={language} />);
    fireEvent.change(await screen.findByLabelText(words.extraSitesLabel), {
      target: { value: '3' },
    });
    expect(screen.getByText(words.extraSitesDecreaseNoteOn(date))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: words.extraSitesApply }));
    expect(await screen.findByText(words.extraSitesPendingOn(3, date))).toBeTruthy();
  });

  it('keeps the general note when the date is unknown', async () => {
    const words = subscriptionCopy.en;
    stubApi(() => view(agency({ addonCurrentPeriodEnd: null })));
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(words.extraSitesLabel), {
      target: { value: '3' },
    });
    expect(screen.getByText(words.extraSitesDecreaseNote)).toBeTruthy();
  });
});

describe('removing all extra sites', () => {
  it('names the date they end on in the confirm', async () => {
    const words = subscriptionCopy.en;
    stubApi(() => view(agency()));
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(words.extraSitesLabel), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: words.extraSitesApply }));
    const group = await screen.findByRole('group');
    expect(group.textContent).toContain(
      words.extraSitesRemoveConfirmOn(formatDate(ADDON_END, 'en')),
    );
  });
});

describe('moving down from Agency with extra sites', () => {
  async function chooseProAndChange(language: (typeof LANGUAGES)[number]): Promise<HTMLElement> {
    const words = subscriptionCopy[language];
    await screen.findByText(words.extraSitesTitle);
    fireEvent.change(screen.getByRole('combobox', { name: words.newPlanLabel }), {
      target: { value: 'Pro' },
    });
    fireEvent.click(screen.getByRole('button', { name: words.changePlanAction }));
    return screen.findByRole('group');
  }
  const keepNothing = (call: Call) =>
    call.path.endsWith('/keep-candidates') ? envelope({ sites: [], questions: [] }) : null;

  it.each(LANGUAGES)('names the earlier date the extra sites end on, in %s', async (language) => {
    const words = subscriptionCopy[language];
    stubApi(() => view(agency()), keepNothing);
    render(<SubscriptionScreen language={language} />);
    const group = await chooseProAndChange(language);
    expect(group.textContent).toContain(
      words.downgradeExtraSitesConfirm(
        'Pro',
        formatDate(PLAN_END, language),
        5,
        formatDate(ADDON_END, language),
      ),
    );
  });

  it('keeps the plan-date wording when the extra sites end later than the plan or no date is known', async () => {
    const words = subscriptionCopy.en;
    for (const addonCurrentPeriodEnd of [null, '2027-03-01T12:00:00.000Z']) {
      stubApi(() => view(agency({ addonCurrentPeriodEnd })), keepNothing);
      const { unmount } = render(<SubscriptionScreen language="en" />);
      const group = await chooseProAndChange('en');
      expect(group.textContent).toContain(
        words.downgradeExtraSitesConfirm('Pro', formatDate(PLAN_END, 'en'), 5),
      );
      unmount();
      cleanup();
    }
  });
});

describe('the server refusals for extra sites', () => {
  it.each(LANGUAGES)(
    'ADDON_ENDING and ADDON_CHANGE_PENDING have their own words in %s',
    (language) => {
      const { errors, genericError } = subscriptionCopy[language];
      for (const code of ['ADDON_ENDING', 'ADDON_CHANGE_PENDING']) {
        expect(errors[code]).toBeTruthy();
        expect(errors[code]).not.toBe(genericError);
      }
      expect(errors['ADDON_ENDING']).not.toBe(errors['ADDON_CHANGE_PENDING']);
    },
  );

  it.each(['ADDON_ENDING', 'ADDON_CHANGE_PENDING'])(
    'shows the answer %s as an alert, not the generic error',
    async (code) => {
      const words = subscriptionCopy.en;
      stubApi(
        () => view(agency()),
        (call) => (isExtraSitesCall(call) ? refusal(409, code) : null),
      );
      render(<SubscriptionScreen language="en" />);
      fireEvent.change(await screen.findByLabelText(words.extraSitesLabel), {
        target: { value: '3' },
      });
      fireEvent.click(screen.getByRole('button', { name: words.extraSitesApply }));
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toContain(words.errors[code]!),
      );
    },
  );
});

describe('a failed price list', () => {
  it.each(LANGUAGES)('does not claim that nothing was charged, in %s', (language) => {
    expect(subscriptionCopy[language].offersFailed).not.toMatch(
      /nothing was charged|нічого не списано|ничего не списано/i,
    );
  });
});
