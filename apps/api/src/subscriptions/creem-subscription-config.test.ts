import { describe, expect, it } from 'vitest';

import {
  describeSubscriptionProduct,
  readCreemSubscriptionConfig,
  subscriptionProductId,
} from './creem-subscription-config.ts';
import { subscriptionTestEnv } from './test-support.ts';

function configured(overrides: Record<string, string> = {}) {
  const result = readCreemSubscriptionConfig({ ...subscriptionTestEnv(), ...overrides });
  if (result.state !== 'configured')
    throw new Error(`expected a configured result, got ${result.state}`);
  return result.config;
}

describe('Creem subscription configuration', () => {
  it('is off when Creem is not configured, and invalid when it is only half configured', () => {
    expect(readCreemSubscriptionConfig({}).state).toBe('not_configured');
    expect(readCreemSubscriptionConfig({ CREEM_API_KEY: 'only-a-key' }).state).toBe('invalid');
  });

  it('reads the product ids and finds the offer a product sells, in both directions', () => {
    const config = configured();
    expect(
      subscriptionProductId(config, { kind: 'base', tier: 'Pro', billingPeriod: 'year' }),
    ).toBe('prod_pro_year');
    expect(
      subscriptionProductId(config, {
        kind: 'extra-sites',
        tier: 'Agency',
        billingPeriod: 'month',
      }),
    ).toBe('prod_extra-sites_month');
    expect(describeSubscriptionProduct(config, 'prod_monitor_month')).toEqual({
      kind: 'base',
      tier: 'Monitor',
      billingPeriod: 'month',
    });
    expect(describeSubscriptionProduct(config, 'prod_extra-sites_year')).toEqual({
      kind: 'extra-sites',
      tier: 'Agency',
      billingPeriod: 'year',
    });
    expect(describeSubscriptionProduct(config, 'prod_unknown')).toBeNull();
  });

  it('sells nothing for a product that is not configured', () => {
    const config = configured({ MONITORING_CREEM_PRODUCT_PRO_YEARLY: '' });
    expect(
      subscriptionProductId(config, { kind: 'base', tier: 'Pro', billingPeriod: 'year' }),
    ).toBeNull();
  });

  it('defaults the grace window and the downgrade lead, and ignores malformed overrides', () => {
    expect(configured()).toMatchObject({ graceDays: 7, downgradeLeadHours: 24 });
    expect(
      configured({ MONITORING_GRACE_DAYS: '3', MONITORING_DOWNGRADE_LEAD_HOURS: '12' }),
    ).toMatchObject({
      graceDays: 3,
      downgradeLeadHours: 12,
    });
    expect(configured({ MONITORING_GRACE_DAYS: 'soon' }).graceDays).toBe(7);
  });

  it('returns to the subscription screen of the cabinet after paying', () => {
    expect(configured().returnUrl).toBe(
      'https://app.example.test/monitoring/subscription?checkout=return',
    );
  });
});
