import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SubscriptionScreen } from './SubscriptionScreen';
import { subscriptionCopy } from './subscription-copy';
import { controlId } from './subscription-ids';
import {
  details,
  envelope,
  offers,
  refusal,
  stubApi,
  terms,
  view,
} from './subscription-test-support';

const copy = subscriptionCopy.en;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('a subscription that has ended offers a new one', () => {
  it.each([
    ['canceled', copy.canceledBody],
    ['paused', copy.pausedBody],
  ] as const)('shows the %s notice with the plan picker under it', async (status, body) => {
    const openUrl = vi.fn();
    const calls = stubApi(
      () => view(details({ status, accessState: 'none' })),
      (call) =>
        call.path.endsWith('/checkout')
          ? envelope({ reference: 'r', checkoutUrl: 'https://pay.example/c', expiresAt: 'x' }, 201)
          : null,
    );
    render(<SubscriptionScreen language="en" openUrl={openUrl} />);

    expect(await screen.findByText(body)).toBeTruthy();
    expect(screen.getByRole('heading', { name: copy.resubscribeTitle })).toBeTruthy();
    expect(screen.getByText(copy.introEnded)).toBeTruthy();
    // A live subscription's controls are not offered for an ended one.
    expect(screen.queryByRole('button', { name: copy.cancelAction })).toBeNull();
    expect(screen.queryByRole('button', { name: copy.changePlanAction })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Pro: Choose' }));
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(screen.getByRole('button', { name: copy.subscribe }));
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://pay.example/c'));
    expect(calls.find((call) => call.path.endsWith('/checkout'))?.body).toMatchObject({
      kind: 'base',
      tier: 'Pro',
    });
  });

  it('shows the refusal next to the subscribe button, and keeps it', async () => {
    stubApi(
      () => view(details({ status: 'canceled', accessState: 'none' })),
      (call) => (call.path.endsWith('/checkout') ? refusal(409, 'CHECKOUT_OPEN') : null),
    );
    render(<SubscriptionScreen language="en" openUrl={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Monitor: Choose' }));
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(screen.getByRole('button', { name: copy.subscribe }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.errors.CHECKOUT_OPEN!);
    expect(document.activeElement?.id).toBe(controlId('subscribe'));
  });

  it('says monitoring is paused when a past-due grace window is over', async () => {
    stubApi(() => view(details({ status: 'past_due', accessState: 'none' })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.pastDueEndedBody)).toBeTruthy();
  });
});

describe('the plan picker', () => {
  it('marks the chosen plan as pressed, in every language', async () => {
    stubApi(() => view(null));
    render(<SubscriptionScreen language="en" />);
    const pro = await screen.findByRole('button', { name: 'Pro: Choose' });
    expect(pro.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pro);
    expect(pro.getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Monitor: Choose' }).getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('gives the screen a main landmark and headings for its blocks', async () => {
    stubApi(() => view(null));
    render(<SubscriptionScreen language="en" />);
    await screen.findByRole('button', { name: 'Pro: Choose' });
    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 2, name: copy.pageTitle })).toBeTruthy();
    expect(within(main).getByRole('heading', { level: 3, name: copy.plansTitle })).toBeTruthy();
  });

  it('shows approximate hryvnias next to the dollar price, labelled, for a Ukrainian reader only', async () => {
    stubApi(() => view(null));
    const { unmount } = render(<SubscriptionScreen language="uk" />);
    const approximate = await screen.findAllByText(/^≈ [\d ]+ грн, орієнтовно; оплата в USD$/);
    // One per plan, rounded to ten: $29, $79 and $199 at the reference rate.
    expect(approximate.map((node) => node.textContent?.replace(/\u00a0/g, ' '))).toEqual([
      '≈ 1 310 грн, орієнтовно; оплата в USD',
      '≈ 3 570 грн, орієнтовно; оплата в USD',
      '≈ 8 980 грн, орієнтовно; оплата в USD',
    ]);
    unmount();
    render(<SubscriptionScreen language="en" />);
    await screen.findByRole('button', { name: 'Pro: Choose' });
    expect(screen.queryByText(/грн/)).toBeNull();
  });

  it('writes the price with an ordinary space before USD', async () => {
    stubApi(() => view(null));
    render(<SubscriptionScreen language="uk" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pro: Обрати' }));
    const terms = screen.getByText(/^Ви платите/);
    expect(terms.textContent).toContain('79 USD щомісяця');
    expect(terms.textContent).not.toMatch(/\u00a0USD|\s\s/);
  });

  it('says the prices could not be loaded, instead of "not open for purchase", and retries', async () => {
    let pricesWork = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (new URL(url).pathname === '/billing/prices') {
          return pricesWork ? envelope({ subscriptions: offers }) : refusal(502, 'BAD_GATEWAY');
        }
        return envelope(view(null));
      }),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.offersFailed)).toBeTruthy();
    expect(screen.queryByText(copy.unavailable)).toBeNull();
    pricesWork = true;
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(await screen.findByRole('button', { name: 'Pro: Choose' })).toBeTruthy();
  });
});

describe('a payment that is already open', () => {
  it('reports a link it will not open next to the button, and leaves focus there', async () => {
    stubApi(() =>
      view(null, {
        reference: 'r',
        kind: 'base',
        tier: 'Pro',
        billingPeriod: 'month',
        checkoutUrl: 'https://evil.example/pay',
        expiresAt: '2027-01-11T00:00:00.000Z',
      }),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.continuePayment }));
    expect((await screen.findByRole('alert')).textContent).toContain(copy.unsafeLink);
    await waitFor(() => expect(document.activeElement?.id).toBe(controlId('continue')));
  });
});

describe('a failed payment', () => {
  it('has one payment-method button, in the notice', async () => {
    stubApi(() =>
      view(
        details({
          status: 'past_due',
          accessState: 'grace',
          graceEndsAt: '2027-02-16T12:00:00.000Z',
        }),
      ),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.pastDueBody('16 February 2027'));
    expect(screen.getAllByRole('button', { name: copy.portalAction })).toHaveLength(1);
  });

  it('keeps the portal refusal next to its button', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/portal') ? refusal(502, 'PORTAL_UNAVAILABLE') : null),
    );
    render(<SubscriptionScreen language="en" openUrl={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: copy.portalAction }));
    expect((await screen.findByRole('alert')).textContent).toContain(copy.genericError);
    await waitFor(() => expect(document.activeElement?.id).toBe(controlId('portal')));
  });
});

describe('extra sites on an Agency plan', () => {
  const agency = (overrides = {}) => details({ tier: 'Agency', ...overrides });

  it('starts the first purchase with a checkout of kind extra-sites, after the consent', async () => {
    const openUrl = vi.fn();
    const calls = stubApi(
      () => view(agency()),
      (call) =>
        call.path.endsWith('/checkout')
          ? envelope({ reference: 'r', checkoutUrl: 'https://pay.example/x', expiresAt: 'x' }, 201)
          : null,
    );
    render(<SubscriptionScreen language="en" openUrl={openUrl} />);
    expect(await screen.findByText(copy.extraSitesNone)).toBeTruthy();
    // There is no "total" field to change an add-on that does not exist yet.
    expect(screen.queryByLabelText(copy.extraSitesLabel)).toBeNull();

    fireEvent.change(screen.getByLabelText(copy.extraSitesAddLabel), { target: { value: '2' } });
    // The whole first amount is charged now, and the add-on then renews on its own date.
    expect(screen.getByText(/You pay \$30 now, in full/)).toBeTruthy();
    expect(screen.getByText(/renew on their own date/)).toBeTruthy();
    const buy = screen.getByRole('button', { name: copy.extraSitesBuy });
    expect((buy as HTMLButtonElement).disabled).toBe(true);
    const section = buy.closest('section') as HTMLElement;
    fireEvent.click(within(section).getByRole('checkbox'));
    fireEvent.click(buy);

    await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://pay.example/x'));
    expect(calls.find((call) => call.path.endsWith('/checkout'))?.body).toEqual({
      kind: 'extra-sites',
      units: 2,
      tier: 'Agency',
      billingPeriod: 'month',
      noticeVersion: terms.noticeVersion,
      renewalTermsVersion: terms.renewalTermsVersion,
      expressStartConsent: true,
    });
  });

  it('hides the panel when there is no add-on and no extra-site price', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/billing/prices'
          ? envelope({
              subscriptions: {
                ...offers,
                extraSite: { ...offers.extraSite, availableMonthly: false, availableAnnual: false },
              },
            })
          : envelope(view(agency())),
      ),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Agency, monthly');
    expect(screen.queryByText(copy.extraSitesTitle)).toBeNull();
  });

  it('changes the number in place once the add-on exists', async () => {
    const calls = stubApi(
      () => view(agency({ addonStatus: 'active', extraSiteUnits: 2 })),
      (call) =>
        call.path.endsWith('/extra-sites')
          ? envelope(view(agency({ addonStatus: 'active', extraSiteUnits: 4 })))
          : null,
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText('You have 2 extra sites.')).toBeTruthy();
    expect(screen.queryByText(copy.extraSitesNone)).toBeNull();
    fireEvent.change(screen.getByLabelText(copy.extraSitesLabel), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    // More sites are charged at once, so nothing is sent before the confirmation.
    const group = await screen.findByRole('group');
    expect(calls.some((call) => call.path.endsWith('/extra-sites'))).toBe(false);
    fireEvent.click(within(group).getByRole('button', { name: copy.confirmExtraSitesAdd }));
    await waitFor(() =>
      expect(calls.find((call) => call.path.endsWith('/extra-sites'))?.body).toEqual({ units: 4 }),
    );
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(copy.extraSitesCharged(4)),
    );
  });

  it('says in words that there is no add-on to change when the server answers ADDON_MISSING', async () => {
    stubApi(
      () => view(agency({ addonStatus: 'active', extraSiteUnits: 1 })),
      (call) => (call.path.endsWith('/extra-sites') ? refusal(409, 'ADDON_MISSING') : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmExtraSitesAdd }));
    expect((await screen.findByRole('alert')).textContent).toContain(copy.errors.ADDON_MISSING!);
    expect(copy.errors.ADDON_MISSING).not.toBe(copy.genericError);
  });

  it('offers to continue or abandon an extra-sites payment that is open', async () => {
    const openUrl = vi.fn();
    const calls = stubApi(() => ({
      ...view(agency()),
      openCheckout: {
        reference: 'r',
        kind: 'extra-sites' as const,
        tier: 'Agency' as const,
        billingPeriod: 'month' as const,
        checkoutUrl: 'https://pay.example/x',
        expiresAt: '2027-01-11T00:00:00.000Z',
      },
    }));
    render(<SubscriptionScreen language="en" openUrl={openUrl} />);
    fireEvent.click(await screen.findByRole('button', { name: copy.continuePayment }));
    expect(openUrl).toHaveBeenCalledWith('https://pay.example/x');
    expect(screen.queryByLabelText(copy.extraSitesAddLabel)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.abandonCheckout }));
    await waitFor(() =>
      expect(calls.some((call) => call.path.endsWith('/checkout/abandon'))).toBe(true),
    );
  });
});
