import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Language } from '../i18n';
import { SubscriptionScreen } from './SubscriptionScreen';
import type { KeepCandidates, SubscriptionView } from './subscription-api';
import { subscriptionCopy } from './subscription-copy';
import { controlId, regionId } from './subscription-ids';
import { approximateLocalAmount } from './subscription-money';
import { details, envelope, refusal, stubApi, view } from './subscription-test-support';

const copy = subscriptionCopy.en;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const focusedId = (): string | undefined => document.activeElement?.id;

const pausedResumable = () =>
  view(details({ status: 'paused', accessState: 'none', canResume: true }));

describe('a paused subscription the server can resume', () => {
  it('offers "Resume subscription" instead of the plan picker, and resumes through the same flow', async () => {
    let current: SubscriptionView = pausedResumable();
    const calls = stubApi(
      () => current,
      (call) => {
        if (!call.path.endsWith('/resume')) return null;
        current = view(details());
        return envelope(current);
      },
    );
    render(<SubscriptionScreen language="en" />);

    const resume = await screen.findByRole('button', { name: copy.resume });
    expect(screen.getByText(copy.pausedBody)).toBeTruthy();
    expect(screen.getByText(copy.introPaused)).toBeTruthy();
    expect(screen.queryByText(copy.introEnded)).toBeNull();
    expect(screen.queryByRole('heading', { name: copy.resubscribeTitle })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pro: Choose' })).toBeNull();

    fireEvent.click(resume);
    expect(await screen.findByText(copy.resumeDone)).toBeTruthy();
    expect(calls.filter((call) => call.path.endsWith('/resume'))).toHaveLength(1);
    await waitFor(() => expect(focusedId()).toBe(regionId('resume-result')));
    expect(screen.queryByRole('heading', { name: copy.resubscribeTitle })).toBeNull();
  });

  it('shows a refused resume next to the button and keeps focus on it', async () => {
    stubApi(pausedResumable, (call) =>
      call.path.endsWith('/resume') ? refusal(409, 'SUBSCRIPTION_NOT_RESUMABLE') : null,
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.resume }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.errors.SUBSCRIPTION_NOT_RESUMABLE!);
    await waitFor(() => expect(focusedId()).toBe(controlId('resume')));
  });

  it.each(['uk', 'ru'] as const)('has the resume button and intro in %s', async (language) => {
    stubApi(pausedResumable);
    render(<SubscriptionScreen language={language} />);
    const words = subscriptionCopy[language];
    expect(await screen.findByRole('button', { name: words.resume })).toBeTruthy();
    expect(screen.getByText(words.introPaused)).toBeTruthy();
  });

  it('keeps the plan picker for a paused subscription that cannot be resumed', async () => {
    stubApi(() => view(details({ status: 'paused', accessState: 'none', canResume: false })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByRole('heading', { name: copy.resubscribeTitle })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.resume })).toBeNull();
  });

  it('keeps the plan picker for a canceled subscription, whatever canResume says', async () => {
    stubApi(() => view(details({ status: 'canceled', accessState: 'none', canResume: true })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByRole('heading', { name: copy.resubscribeTitle })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.resume })).toBeNull();
  });
});

describe('the lead text says what the screen can do now', () => {
  const waitingPayment = view(null, {
    reference: 'r-1',
    kind: 'base',
    tier: 'Pro',
    billingPeriod: 'month',
    checkoutUrl: 'https://pay.example/c',
    expiresAt: '2027-02-10T12:00:00.000Z',
  });

  it('does not tell a customer with a payment waiting to pick a plan', async () => {
    stubApi(() => waitingPayment);
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.openCheckoutTitle);
    expect(screen.getByText(copy.introOpenCheckout)).toBeTruthy();
    expect(screen.queryByText(copy.introNew)).toBeNull();
  });

  it('does the same under an ended subscription with a payment waiting', async () => {
    stubApi(() =>
      view(details({ status: 'canceled', accessState: 'none' }), waitingPayment.openCheckout),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.openCheckoutTitle);
    expect(screen.getByText(copy.introOpenCheckout)).toBeTruthy();
    expect(screen.queryByText(copy.introEnded)).toBeNull();
  });

  it('does not tell a customer who could not be loaded to pick a plan', async () => {
    stubApi(
      () => view(null),
      () => refusal(500, 'INTERNAL'),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.loadFailed);
    expect(screen.getByText(copy.introUnknown)).toBeTruthy();
    expect(screen.queryByText(copy.introNew)).toBeNull();
  });

  it('still tells a new customer to pick a plan once the screen has loaded', async () => {
    stubApi(() => view(null));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.introNew)).toBeTruthy();
  });
});

describe('closing the keep dialog by a click outside it', () => {
  const candidates: KeepCandidates = {
    sites: [
      { id: 's1', name: 'One', domain: 'one.example' },
      { id: 's2', name: 'Two', domain: 'two.example' },
    ],
    questions: [],
  };

  it('keeps the click from taking focus away and gives it back to the plan button', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/keep-candidates') ? envelope(candidates) : null),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Monitor' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    await screen.findByRole('dialog');

    const backdrop = document.querySelector('.modal-backdrop');
    if (backdrop === null) throw new Error('no backdrop');
    // A browser moves focus to the page on a mouse press unless the press is cancelled.
    const wasNotCancelled = fireEvent.mouseDown(backdrop);
    expect(wasNotCancelled).toBe(false);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(focusedId()).toBe(controlId('plan-change')));
  });

  it('does not close when the press is inside the dialog', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/keep-candidates') ? envelope(candidates) : null),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Monitor' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('the approximate local price in Ukrainian and Russian', () => {
  const NESTED = /\([^)]*\(/;
  const DOUBLED_SPACE = /[\s\u00a0\u202f]{2}/;

  it.each([
    ['uk', /^≈ \d{1,3}(\u00a0\d{3})* грн, орієнтовно; оплата в USD$/],
    ['ru', /^≈ \d{1,3}(\u00a0\d{3})* грн, ориентировочно; оплата в USD$/],
  ] as const)('reads as one line without brackets in %s', (language, shape) => {
    for (const cents of [2900, 7900, 19900, 199000]) {
      const amount = approximateLocalAmount(cents, language);
      expect(amount).not.toBeNull();
      const text = subscriptionCopy[language].approximateLocal(amount ?? '');
      expect(text).toMatch(shape);
      expect(text).not.toMatch(DOUBLED_SPACE);
    }
  });

  it.each(['uk', 'ru'] as const)(
    'has no nested brackets and no doubled space in the upgrade confirmation in %s',
    async (language) => {
      stubApi(() => view(details()));
      render(<SubscriptionScreen language={language as Language} />);
      const words = subscriptionCopy[language];
      await screen.findByText(words.planLine('Pro', words.periodNames.month));
      fireEvent.change(screen.getByRole('combobox', { name: words.newPlanLabel }), {
        target: { value: 'Agency' },
      });
      fireEvent.click(screen.getByRole('button', { name: words.changePlanAction }));
      const confirmation = await screen.findByText(/≈/);
      const text = confirmation.textContent ?? '';
      expect(text).not.toMatch(NESTED);
      expect(text).not.toMatch(DOUBLED_SPACE);
      expect(text.split('(')).toHaveLength(2);
    },
  );
});
