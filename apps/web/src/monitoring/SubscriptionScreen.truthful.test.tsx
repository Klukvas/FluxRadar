// What the screen says when it cannot know whether money moved: no failure text claims
// "nothing was charged", a failed look at a payment says so in its own words, and an
// open payment warns against cancelling one that was already paid.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SubscriptionScreen } from './SubscriptionScreen';
import { subscriptionCopy } from './subscription-copy';
import { details, envelope, refusal, stubApi, view, type Call } from './subscription-test-support';

const copy = subscriptionCopy.en;
const LANGUAGES = ['en', 'uk', 'ru'] as const;
const NO_CHARGE_CLAIM = /nothing was charged|ничего не списано|нічого не списано/i;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const isViewRead = (call: Call): boolean =>
  call.method === 'GET' && call.path === '/monitoring/subscription';

const openPayment = (kind: 'base' | 'extra-sites' = 'base') =>
  ({
    reference: 'r-1',
    kind,
    tier: 'Pro',
    billingPeriod: 'month',
    checkoutUrl: 'https://pay.example/c',
    expiresAt: '2027-02-10T12:00:00.000Z',
  }) as const;

describe('failure texts after a step that may have moved money', () => {
  it.each(LANGUAGES)(
    'none of the texts a failure can show claims nothing was charged in %s',
    (language) => {
      const words = subscriptionCopy[language];
      const texts = [
        words.genericError,
        words.recheckFailed,
        words.changeUnconfirmed,
        words.unsafeLink,
        ...Object.values(words.errors),
      ];
      for (const text of texts) expect(text).not.toMatch(NO_CHARGE_CLAIM);
    },
  );

  it.each([
    ['cancel', 500, 'INTERNAL'],
    ['cancel', 429, 'RATE_LIMITED'],
  ] as const)(
    'a failed %s (%i) does not claim nothing was charged',
    async (_step, status, code) => {
      stubApi(
        () => view(details()),
        (call) => (call.path.endsWith('/cancel') ? refusal(status, code) : null),
      );
      render(<SubscriptionScreen language="en" />);
      fireEvent.click(await screen.findByRole('button', { name: copy.cancelAction }));
      fireEvent.click(await screen.findByRole('button', { name: copy.confirmCancel }));
      expect((await screen.findByRole('alert')).textContent).not.toMatch(NO_CHARGE_CLAIM);
    },
  );

  it('a failed refund does not claim nothing was charged', async () => {
    stubApi(
      () =>
        view(
          details({
            billingPeriod: 'year',
            refund: { kind: 'annual-prorata', automatic: false, requested: false },
          }),
        ),
      (call) => (call.path.endsWith('/refund') ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.refundAction }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmRefund }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.genericError);
    expect(alert.textContent).not.toMatch(NO_CHARGE_CLAIM);
  });

  it('a failed checkout does not claim nothing was charged', async () => {
    stubApi(
      () => view(null),
      (call) => (call.path.endsWith('/checkout') ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pro: Choose' }));
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(screen.getByRole('button', { name: copy.subscribe }));
    expect((await screen.findByRole('alert')).textContent).not.toMatch(NO_CHARGE_CLAIM);
  });

  it('a failed portal link does not claim nothing was charged', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/portal') ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" openUrl={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: copy.portalAction }));
    expect((await screen.findByRole('alert')).textContent).not.toMatch(NO_CHARGE_CLAIM);
  });
});

describe('checking again after coming back from the payment page', () => {
  it.each(LANGUAGES)(
    'says the look failed, and never that nothing was charged, in %s',
    async (language) => {
      const words = subscriptionCopy[language];
      window.history.replaceState(null, '', '/monitoring/subscription?checkout=return');
      let isReadFailing = false;
      const calls = stubApi(
        () => view(null, openPayment()),
        (call) => (isViewRead(call) && isReadFailing ? refusal(500, 'INTERNAL') : null),
      );
      render(<SubscriptionScreen language={language} />);
      await screen.findByText(words.returnedNotice);
      isReadFailing = true;
      const reads = calls.filter(isViewRead).length;
      fireEvent.click(screen.getByRole('button', { name: words.checkAgain }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(words.recheckFailed);
      expect(alert.textContent).not.toMatch(NO_CHARGE_CLAIM);
      expect(calls.filter(isViewRead).length).toBeGreaterThan(reads);
      await waitFor(() => expect(document.activeElement?.id).toContain('recheck'));
    },
  );

  it('keeps the rate-limit sentence when the look is refused with 429', async () => {
    window.history.replaceState(null, '', '/monitoring/subscription?checkout=return');
    let isReadFailing = false;
    stubApi(
      () => view(null, openPayment()),
      (call) => (isViewRead(call) && isReadFailing ? refusal(429, 'RATE_LIMITED') : null),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.returnedNotice);
    isReadFailing = true;
    fireEvent.click(screen.getByRole('button', { name: copy.checkAgain }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.errors.RATE_LIMITED!);
    expect(alert.textContent).not.toMatch(NO_CHARGE_CLAIM);
  });
});

describe('an open payment that is not being confirmed', () => {
  it.each(LANGUAGES)(
    'warns against cancelling one that was already paid in %s',
    async (language) => {
      const words = subscriptionCopy[language];
      stubApi(() => view(null, openPayment()));
      render(<SubscriptionScreen language={language} />);
      const cancel = await screen.findByRole('button', { name: words.abandonCheckout });
      expect(words.abandonCheckoutNote.length).toBeGreaterThan(20);
      const panel = cancel.closest('section') ?? document.body;
      expect(within(panel as HTMLElement).getByText(words.abandonCheckoutNote)).toBeTruthy();
    },
  );

  it('says in English to wait a minute instead of cancelling', () => {
    expect(copy.abandonCheckoutNote).toBe(
      'If you already paid, do not cancel — it can take a minute to show here.',
    );
  });

  it('shows the same warning for an open extra-sites payment', async () => {
    stubApi(() => view(details({ tier: 'Agency' }), openPayment('extra-sites')));
    render(<SubscriptionScreen language="en" />);
    await screen.findByRole('button', { name: copy.abandonCheckout });
    expect(screen.getByText(copy.abandonCheckoutNote)).toBeTruthy();
  });

  it('does not show the warning while the payment is being confirmed', async () => {
    window.history.replaceState(null, '', '/monitoring/subscription?checkout=return');
    stubApi(() => view(null, openPayment()));
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.returnedNotice);
    expect(screen.queryByText(copy.abandonCheckoutNote)).toBeNull();
  });
});

describe('taking the extra sites to zero', () => {
  const agency = (overrides = {}) =>
    details({ tier: 'Agency', addonStatus: 'active', extraSiteUnits: 2, ...overrides });
  const isExtraSitesCall = (call: Call): boolean => call.path.endsWith('/extra-sites');

  async function askForZero(language: (typeof LANGUAGES)[number]) {
    const words = subscriptionCopy[language];
    fireEvent.change(await screen.findByLabelText(words.extraSitesLabel), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: words.extraSitesApply }));
    return screen.findByRole('group');
  }

  it('asks first, says when it ends and that it cannot be undone here, and sends nothing yet', async () => {
    const calls = stubApi(() => view(agency()));
    render(<SubscriptionScreen language="en" />);
    const group = await askForZero('en');
    expect(group.textContent).toContain(copy.extraSitesRemoveConfirm);
    expect(group.textContent).toContain('end of the extra-sites billing period');
    expect(group.textContent).toContain('cannot be undone on this screen');
    expect(group.textContent).toContain('buy extra sites again');
    expect(calls.some(isExtraSitesCall)).toBe(false);
  });

  it.each(LANGUAGES)(
    'says the extra sites end now when the server marks the past-due add-on as lapsed, in %s',
    async (language) => {
      const words = subscriptionCopy[language];
      stubApi(() => view(agency({ addonStatus: 'past_due', addonLapsed: true })));
      render(<SubscriptionScreen language={language} />);
      const group = await askForZero(language);
      expect(group.textContent).toContain(words.extraSitesRemoveConfirmLapsed);
      expect(group.textContent).not.toContain(words.extraSitesRemoveConfirm);
    },
  );

  it.each(LANGUAGES)(
    'keeps the end-of-period words for a past-due add-on that still has paid time, in %s',
    async (language) => {
      const words = subscriptionCopy[language];
      stubApi(() => view(agency({ addonStatus: 'past_due', addonLapsed: false })));
      render(<SubscriptionScreen language={language} />);
      const group = await askForZero(language);
      expect(group.textContent).not.toContain(words.extraSitesRemoveConfirmLapsed);
      expect(group.textContent).toContain(words.extraSitesRemoveConfirm);
    },
  );

  it('keeps the end-of-period words for a past-due add-on when the server states nothing', async () => {
    stubApi(() => view(agency({ addonStatus: 'past_due' })));
    render(<SubscriptionScreen language="en" />);
    const group = await askForZero('en');
    expect(group.textContent).not.toContain(copy.extraSitesRemoveConfirmLapsed);
  });

  it.each(LANGUAGES)('does not promise buying extra sites "at any time" in %s', (language) => {
    expect(subscriptionCopy[language].extraSitesRemoveConfirmLapsed).not.toMatch(
      /at any time|будь-коли|в любой момент/i,
    );
  });

  it('keeps the end-of-period words for an add-on that is paid', async () => {
    stubApi(() => view(agency({ addonStatus: 'active' })));
    render(<SubscriptionScreen language="en" />);
    const group = await askForZero('en');
    expect(group.textContent).not.toContain(copy.extraSitesRemoveConfirmLapsed);
  });

  it('sends the request only after the confirmation', async () => {
    let current = view(agency());
    const calls = stubApi(
      () => current,
      (call) => {
        if (!isExtraSitesCall(call)) return null;
        current = view(agency({ pendingExtraSiteUnits: 0 }));
        return envelope(current);
      },
    );
    render(<SubscriptionScreen language="en" />);
    const group = await askForZero('en');
    fireEvent.click(within(group).getByRole('button', { name: copy.confirmExtraSitesRemove }));
    await waitFor(() => expect(calls.find(isExtraSitesCall)?.body).toEqual({ units: 0 }));
  });

  it('can be backed out of without any request', async () => {
    const calls = stubApi(() => view(agency()));
    render(<SubscriptionScreen language="en" />);
    const group = await askForZero('en');
    fireEvent.click(within(group).getByRole('button', { name: copy.back }));
    expect(screen.queryByRole('group')).toBeNull();
    expect(calls.some(isExtraSitesCall)).toBe(false);
  });

  it('asks even when the price of an extra site is unknown', async () => {
    stubApi(
      () => view(agency()),
      (call) =>
        call.path.endsWith('/billing/prices')
          ? envelope({
              subscriptions: {
                currency: 'USD',
                tiers: [],
                extraSite: {
                  priceMonthlyCents: 1500,
                  priceAnnualCents: 15000,
                  availableMonthly: false,
                  availableAnnual: false,
                },
              },
            })
          : null,
    );
    render(<SubscriptionScreen language="en" />);
    const group = await askForZero('en');
    expect(group.textContent).toContain(copy.extraSitesRemoveConfirm);
  });

  it('still needs no confirmation for a smaller number above zero', async () => {
    const calls = stubApi(() => view(agency({ extraSiteUnits: 5 })));
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    await waitFor(() => expect(calls.some(isExtraSitesCall)).toBe(true));
    expect(screen.queryByRole('group')).toBeNull();
  });

  it.each(['uk', 'ru'] as const)('asks in %s too', async (language) => {
    const words = subscriptionCopy[language];
    stubApi(() => view(agency()));
    render(<SubscriptionScreen language={language} />);
    const group = await askForZero(language);
    expect(group.textContent).toContain(words.extraSitesRemoveConfirm);
    expect(within(group).getByRole('button', { name: words.confirmExtraSitesRemove })).toBeTruthy();
  });
});
