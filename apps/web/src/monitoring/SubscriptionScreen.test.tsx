import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SubscriptionScreen } from './SubscriptionScreen';
import type {
  KeepCandidates,
  SubscriptionDetails,
  SubscriptionOffers,
  SubscriptionTierOffer,
  SubscriptionView,
} from './subscription-api';
import { subscriptionCopy } from './subscription-copy';

const copy = subscriptionCopy.en;

function offer(
  tier: SubscriptionTierOffer['tier'],
  overrides: Partial<SubscriptionTierOffer> = {},
) {
  const sizes: Readonly<Record<SubscriptionTierOffer['tier'], readonly [number, number]>> = {
    Monitor: [1, 10],
    Pro: [3, 30],
    Agency: [10, 100],
  };
  const [siteLimit, questionLimit] = sizes[tier];
  return {
    tier,
    priceMonthlyCents: { Monitor: 2900, Pro: 7900, Agency: 19900 }[tier],
    priceAnnualCents: { Monitor: 29000, Pro: 79000, Agency: 199000 }[tier],
    siteLimit,
    questionLimit,
    weeklyQuestions: 5,
    competitorLimit: 3,
    availableMonthly: true,
    availableAnnual: true,
    ...overrides,
  } satisfies SubscriptionTierOffer;
}

const offers: SubscriptionOffers = {
  currency: 'USD',
  tiers: [offer('Monitor'), offer('Pro'), offer('Agency', { availableAnnual: false })],
  extraSite: {
    priceMonthlyCents: 1500,
    priceAnnualCents: 15000,
    availableMonthly: true,
    availableAnnual: false,
  },
};

const terms = { renewalTermsVersion: 'monitoring-renewal-terms-v1', noticeVersion: 'notice-v1' };

function details(overrides: Partial<SubscriptionDetails> = {}): SubscriptionDetails {
  return {
    tier: 'Pro',
    billingPeriod: 'month',
    status: 'active',
    accessState: 'active',
    currentPeriodEnd: '2027-02-09T12:00:00.000Z',
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
    siteLimit: 3,
    questionLimit: 30,
    extraSiteUnits: 0,
    pendingExtraSiteUnits: null,
    addonStatus: null,
    pendingTier: null,
    pendingChangeAt: null,
    planChangeLocked: false,
    canResume: false,
    refund: null,
    ...overrides,
  };
}

function view(
  subscription: SubscriptionDetails | null,
  openCheckout: SubscriptionView['openCheckout'] = null,
) {
  return { terms, subscription, openCheckout } satisfies SubscriptionView;
}

function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** Answers the two reads every load makes, and whatever the test's handler says for the rest. */
function stubApi(
  current: () => SubscriptionView,
  handler: (call: Call) => Response | null = () => null,
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? 'GET',
        path: new URL(url).pathname,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      const special = handler(call);
      if (special !== null) return special;
      if (call.path === '/billing/prices') return envelope({ subscriptions: offers });
      return envelope(current());
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the subscription screen, without a subscription', () => {
  it('shows the renewal terms next to the price and sends the consent with the checkout', async () => {
    const openUrl = vi.fn();
    const calls = stubApi(
      () => view(null),
      (call) =>
        call.path.endsWith('/checkout')
          ? envelope(
              { reference: 'ref-1', checkoutUrl: 'https://pay.example/ch_1', expiresAt: 'x' },
              201,
            )
          : null,
    );
    render(<SubscriptionScreen language="en" openUrl={openUrl} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pro: Choose' }));
    expect(screen.getByText(/You pay \$79 every month/)).toBeTruthy();
    expect(screen.getByText(/renews automatically/)).toBeTruthy();
    expect(screen.getByText(copy.cancelTerms)).toBeTruthy();
    expect(screen.getByText(copy.currencyNote)).toBeTruthy();

    const pay = screen.getByRole('button', { name: copy.subscribe });
    expect((pay as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(pay);

    await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://pay.example/ch_1'));
    const sent = calls.find((call) => call.path.endsWith('/checkout'));
    expect(sent?.body).toEqual({
      kind: 'base',
      tier: 'Pro',
      billingPeriod: 'month',
      noticeVersion: 'notice-v1',
      renewalTermsVersion: 'monitoring-renewal-terms-v1',
      expressStartConsent: true,
    });
  });

  it('shows an error instead of doing nothing when the server sends a payment link that is not a Creem page', async () => {
    const calls = stubApi(
      () => view(null),
      (call) =>
        call.path.endsWith('/checkout')
          ? envelope(
              { reference: 'ref-1', checkoutUrl: 'https://evil.example/pay', expiresAt: 'x' },
              201,
            )
          : null,
    );
    // No openUrl: the screen's own rule decides where the browser may go.
    render(<SubscriptionScreen language="en" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pro: Choose' }));
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(screen.getByRole('button', { name: copy.subscribe }));

    expect(await screen.findByText(copy.unsafeLink)).toBeTruthy();
    expect(calls.some((call) => call.path.endsWith('/checkout'))).toBe(true);
    expect(window.location.hostname).not.toBe('evil.example');
  });

  it('offers only the periods that are on sale', async () => {
    stubApi(() => view(null));
    render(<SubscriptionScreen language="en" />);
    await screen.findByRole('button', { name: 'Agency: Choose' });
    fireEvent.click(screen.getByRole('radio', { name: copy.periodNames.year }));
    expect(screen.queryByRole('button', { name: 'Agency: Choose' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pro: Choose' })).toBeTruthy();
  });

  it('offers to continue or abandon a payment that is already open', async () => {
    const openUrl = vi.fn();
    const calls = stubApi(() =>
      view(null, {
        reference: 'ref-1',
        kind: 'base',
        tier: 'Pro',
        billingPeriod: 'month',
        checkoutUrl: 'https://pay.example/ch_1',
        expiresAt: '2027-01-11T00:00:00.000Z',
      }),
    );
    render(<SubscriptionScreen language="en" openUrl={openUrl} />);
    fireEvent.click(await screen.findByRole('button', { name: copy.continuePayment }));
    expect(openUrl).toHaveBeenCalledWith('https://pay.example/ch_1');
    expect(screen.queryByRole('button', { name: 'Pro: Choose' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.abandonCheckout }));
    await waitFor(() =>
      expect(calls.some((call) => call.path.endsWith('/checkout/abandon'))).toBe(true),
    );
  });

  it('says subscriptions are not open when nothing is on sale', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/billing/prices'
          ? envelope({ subscriptions: null })
          : envelope(view(null)),
      ),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.unavailable)).toBeTruthy();
  });

  it('relays a refusal in words and keeps the screen', async () => {
    stubApi(
      () => view(null),
      (call) => (call.path.endsWith('/checkout') ? refusal(409, 'CHECKOUT_OPEN') : null),
    );
    render(<SubscriptionScreen language="en" openUrl={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Monitor: Choose' }));
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(screen.getByRole('button', { name: copy.subscribe }));
    expect(await screen.findByText(copy.errors.CHECKOUT_OPEN!)).toBeTruthy();
  });
});

describe('the subscription screen, with a subscription', () => {
  it('shows the plan, the renewal date and the limits', async () => {
    stubApi(() => view(details()));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText('Pro, Monthly')).toBeTruthy();
    expect(screen.getByText(/Renews automatically on 9 February 2027/)).toBeTruthy();
    expect(screen.getByText('Up to 3 sites and 30 questions.')).toBeTruthy();
  });

  it('cancels only after a confirmation, then shows the scheduled-cancel copy with a resume', async () => {
    let current = view(details());
    const calls = stubApi(
      () => current,
      (call) => {
        if (call.path.endsWith('/cancel')) {
          current = view(
            details({ status: 'scheduled_cancel', cancelAtPeriodEnd: true, canResume: true }),
          );
          return envelope(current);
        }
        if (call.path.endsWith('/resume')) {
          current = view(details());
          return envelope(current);
        }
        return null;
      },
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cancelAction }));
    expect(calls.some((call) => call.path.endsWith('/cancel'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: copy.confirmCancel }));

    expect(await screen.findByText(copy.scheduledCancelBody('9 February 2027'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.cancelAction })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.resume }));
    expect(await screen.findByText(/Renews automatically/)).toBeTruthy();
  });

  it('tells the customer about the grace window on a failed payment and opens the portal', async () => {
    const openUrl = vi.fn();
    stubApi(
      () =>
        view(
          details({
            status: 'past_due',
            accessState: 'grace',
            graceEndsAt: '2027-02-16T12:00:00.000Z',
          }),
        ),
      (call) =>
        call.path.endsWith('/portal')
          ? envelope({ url: 'https://billing.example/p', expiresAt: null })
          : null,
    );
    render(<SubscriptionScreen language="en" openUrl={openUrl} />);
    expect(await screen.findByText(copy.pastDueBody('16 February 2027'))).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: copy.portalAction })[0]!);
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://billing.example/p'));
  });

  it('upgrades at once, without asking what to keep', async () => {
    const calls = stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/plan') ? envelope(view(details({ tier: 'Agency' }))) : null),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, Monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Agency' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/plan'))).toBe(true));
    expect(calls.find((call) => call.path.endsWith('/plan'))?.body).toEqual({ tier: 'Agency' });
    expect(calls.some((call) => call.path.endsWith('/keep-candidates'))).toBe(false);
  });

  it('asks which sites and questions stay on a smaller plan, within its limits', async () => {
    const candidates: KeepCandidates = {
      sites: [
        { id: 's1', name: 'One', domain: 'one.example' },
        { id: 's2', name: 'Two', domain: 'two.example' },
        { id: 's3', name: 'Three', domain: 'three.example' },
      ],
      questions: [{ id: 'q1', monitoredSiteId: 's1', text: 'Best shop?' }],
    };
    const calls = stubApi(
      () => view(details()),
      (call) => {
        if (call.path.endsWith('/keep-candidates')) return envelope(candidates);
        if (call.path.endsWith('/plan')) return envelope(view(details({ pendingTier: 'Monitor' })));
        return null;
      },
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, Monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Monitor' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(copy.keepDialog.title);
    // Monitor allows one site: the oldest is kept, the others are not ticked.
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.filter((box) => box.checked)).toHaveLength(2);
    fireEvent.click(screen.getByRole('checkbox', { name: /Two/ }));
    expect(
      (screen.getByRole('button', { name: copy.keepDialog.confirm }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Two/ }));
    fireEvent.click(screen.getByRole('button', { name: copy.keepDialog.confirm }));

    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/plan'))).toBe(true));
    expect(calls.find((call) => call.path.endsWith('/plan'))?.body).toEqual({
      tier: 'Monitor',
      keep: { siteIds: ['s1'], questionIds: ['q1'] },
    });
  });

  it('shows extra sites only on the Agency plan', async () => {
    stubApi(() => view(details()));
    const { unmount } = render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, Monthly');
    expect(screen.queryByText(copy.extraSitesTitle)).toBeNull();
    unmount();
    stubApi(() => view(details({ tier: 'Agency' })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.extraSitesTitle)).toBeTruthy();
  });

  it('offers a refund inside the first 14 days, after a confirmation', async () => {
    const calls = stubApi(
      () => view(details({ refund: { kind: 'full-14-day', automatic: true, requested: false } })),
      (call) =>
        call.path.endsWith('/refund')
          ? envelope(
              view(details({ refund: { kind: 'full-14-day', automatic: true, requested: true } })),
            )
          : null,
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.refundAction }));
    expect(calls.some((call) => call.path.endsWith('/refund'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: copy.confirmRefund }));
    expect(await screen.findByText(copy.refundRequested)).toBeTruthy();
  });

  it('says what is wrong when the subscription cannot be loaded, and retries', async () => {
    let failing = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (new URL(url).pathname === '/billing/prices') return envelope({ subscriptions: offers });
        return failing ? refusal(500, 'INTERNAL') : envelope(view(details()));
      }),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.loadFailed)).toBeTruthy();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(await screen.findByText('Pro, Monthly')).toBeTruthy();
  });
});

describe('the subscription copy', () => {
  it('has the same keys, with no empty text, in every language', () => {
    const shape = (value: unknown, path = ''): string[] =>
      typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([key, inner]) => shape(inner, `${path}.${key}`))
        : [path];
    expect(shape(subscriptionCopy.uk)).toEqual(shape(subscriptionCopy.en));
    expect(shape(subscriptionCopy.ru)).toEqual(shape(subscriptionCopy.en));
    for (const language of ['en', 'uk', 'ru'] as const) {
      for (const text of Object.values(subscriptionCopy[language].errors)) {
        expect(text.length).toBeGreaterThan(0);
      }
    }
  });
});
