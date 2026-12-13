import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CheckoutConfig, CheckoutSession, CheckoutStatus } from './api';
import {
  resetCheckoutAnalyticsForTests,
  trackBeginCheckout,
  trackPurchase,
} from './checkout-analytics';

const trackEvent = vi.hoisted(() => vi.fn());
vi.mock('./analytics', () => ({ trackEvent }));

const plausibleGoal = vi.hoisted(() => vi.fn());
vi.mock('./plausible', () => ({ plausibleGoal }));

function config(mode: 'test' | 'live'): CheckoutConfig {
  return {
    provider: 'creem',
    available: true,
    mode,
    unavailableReason: null,
    plans: [
      { plan: 'Basic', priceUsd: 39, currency: 'USD' },
      { plan: 'Complete', priceUsd: 87, currency: 'USD' },
    ],
  };
}

const confirmed: CheckoutStatus = {
  reference: 'ref_1',
  plan: 'Complete',
  status: 'completed',
  reasonCode: null,
  scanId: 'scan_1',
  purchaseId: 'purchase_1',
  expiresAt: null,
};

function session(mode: 'test' | 'live'): CheckoutSession {
  return {
    reference: 'ref_1',
    sessionId: 'session_1',
    checkoutUrl: 'https://example.test/checkout',
    plan: 'Basic',
    amount: 39,
    currency: 'USD',
    mode,
    expiresAt: null,
  };
}

beforeEach(() => {
  resetCheckoutAnalyticsForTests();
  plausibleGoal.mockClear();
  trackEvent.mockReset();
});

describe('checkout milestones sent to analytics', () => {
  it('reports a confirmed live purchase with its id, plan and price', () => {
    trackPurchase(confirmed, config('live'));

    expect(trackEvent).toHaveBeenCalledWith('purchase', {
      transaction_id: 'purchase_1',
      currency: 'USD',
      value: 87,
      items: [{ item_id: 'Complete', item_name: 'FluxRadar Complete' }],
    });
  });

  // A test-card order in GA is revenue that can never be taken out again.
  it('never reports a test-mode purchase or checkout', () => {
    trackPurchase(confirmed, config('test'));
    trackBeginCheckout(session('test'), () => undefined);

    expect(trackEvent).not.toHaveBeenCalled();
    expect(plausibleGoal).not.toHaveBeenCalled();
  });

  it('waits for the config and for a purchase id before reporting anything', () => {
    trackPurchase(confirmed, null);
    trackPurchase({ ...confirmed, purchaseId: null }, config('live'));

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'counts each live reference before redirect when GA accepts = %s',
    (accepted) => {
      trackEvent.mockImplementation((_name, _params, { onDelivered }) => {
        if (accepted) onDelivered();
        return accepted;
      });
      const proceed = vi.fn();
      for (const reference of ['first', 'first', 'second']) {
        trackBeginCheckout({ ...session('live'), reference }, proceed);
      }
      expect(plausibleGoal.mock.calls).toEqual([['checkout_started'], ['checkout_started']]);
      expect(proceed).toHaveBeenCalledTimes(3);
      expect(plausibleGoal.mock.invocationCallOrder[0]).toBeLessThan(
        proceed.mock.invocationCallOrder[0]!,
      );
      expect(plausibleGoal.mock.invocationCallOrder[1]).toBeLessThan(
        proceed.mock.invocationCallOrder[2]!,
      );
    },
  );

  it('reports a live checkout start with the quoted amount', () => {
    trackBeginCheckout(session('live'), () => undefined);

    expect(trackEvent).toHaveBeenCalledWith(
      'begin_checkout',
      {
        currency: 'USD',
        value: 39,
        items: [{ item_id: 'Basic', item_name: 'FluxRadar Basic' }],
      },
      { onDelivered: expect.any(Function) },
    );
  });
});
