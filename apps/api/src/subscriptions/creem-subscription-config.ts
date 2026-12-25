// What the subscription lifecycle needs from the environment: the Creem
// connection (shared with one-time checkout) and the subscription product ids.
//
// The product ids are the optional MONITORING_CREEM_PRODUCT_* variables, read
// here and not through `readCreemConfig`: that reader is all-or-nothing, and a
// deployment without subscription products must keep selling one-time scans.
// A missing product hides that one offer; it never invalidates the rest.
//
// Webhooks are processed whether or not MONITORING_ENABLED is set (payment state
// is money truth), so nothing here consults that flag.

import {
  SUBSCRIPTION_TIERS,
  type SubscriptionBillingPeriod,
  type SubscriptionTier,
} from '@fluxradar/contracts';

import { readCreemConfig, type CreemConfig } from '../billing/creem/config.ts';

export type SubscriptionProductKind = 'base' | 'extra-sites';

export interface SubscriptionProduct {
  readonly kind: SubscriptionProductKind;
  /** The tier a base product sells; Agency for the extra-site add-on, which only Agency may buy. */
  readonly tier: SubscriptionTier;
  readonly billingPeriod: SubscriptionBillingPeriod;
}

export interface CreemSubscriptionConfig {
  readonly creem: CreemConfig;
  readonly graceDays: number;
  readonly downgradeLeadHours: number;
  readonly ownerAlertEmail: string | null;
  /** Product id by `${tier}:${billingPeriod}`, or `extra-sites:${billingPeriod}`. */
  readonly productIds: ReadonlyMap<string, string>;
  /** Where the buyer returns to after paying: the subscription screen of the cabinet. */
  readonly returnUrl: string;
}

export type CreemSubscriptionConfigResult =
  | { readonly state: 'configured'; readonly config: CreemSubscriptionConfig }
  | { readonly state: 'not_configured' }
  | { readonly state: 'invalid'; readonly reason: string };

type Env = Readonly<Record<string, string | undefined>>;

export const DEFAULT_GRACE_DAYS = 7;
const DEFAULT_DOWNGRADE_LEAD_HOURS = 72;
const PERIOD_SUFFIX: Readonly<Record<SubscriptionBillingPeriod, string>> = {
  month: 'MONTHLY',
  year: 'YEARLY',
};

function productKey(
  kind: SubscriptionProductKind,
  tier: SubscriptionTier,
  period: SubscriptionBillingPeriod,
): string {
  return kind === 'extra-sites' ? `extra-sites:${period}` : `${tier}:${period}`;
}

function text(env: Env, name: string): string | null {
  const value = env[name]?.trim() ?? '';
  return value === '' ? null : value;
}

function boundedInteger(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = text(env, name);
  if (value === null) return fallback;
  const parsed = Number(value);
  // A malformed value falls back: the monitoring reader reports it at boot, and
  // a payment must not wait on an unrelated typo.
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function readProductIds(env: Env): Map<string, string> {
  const ids = new Map<string, string>();
  for (const period of ['month', 'year'] as const) {
    for (const tier of SUBSCRIPTION_TIERS) {
      const id = text(
        env,
        `MONITORING_CREEM_PRODUCT_${tier.toUpperCase()}_${PERIOD_SUFFIX[period]}`,
      );
      if (id !== null) ids.set(productKey('base', tier, period), id);
    }
    const extra = text(env, `MONITORING_CREEM_PRODUCT_EXTRA_SITE_${PERIOD_SUFFIX[period]}`);
    if (extra !== null) ids.set(productKey('extra-sites', 'Agency', period), extra);
  }
  return ids;
}

/** The subscription's own return page, derived from the one-time checkout's return URL. */
function subscriptionReturnUrl(creem: CreemConfig): string {
  return new URL('/monitoring/subscription?checkout=return', creem.returnUrl).toString();
}

export function readCreemSubscriptionConfig(env: Env = process.env): CreemSubscriptionConfigResult {
  const creem = readCreemConfig(env as NodeJS.ProcessEnv);
  if (creem.state === 'not_configured') return { state: 'not_configured' };
  if (creem.state === 'invalid') return { state: 'invalid', reason: creem.reason };
  return {
    state: 'configured',
    config: {
      creem: creem.config,
      graceDays: boundedInteger(env, 'MONITORING_GRACE_DAYS', DEFAULT_GRACE_DAYS, 0, 60),
      downgradeLeadHours: boundedInteger(
        env,
        'MONITORING_DOWNGRADE_LEAD_HOURS',
        DEFAULT_DOWNGRADE_LEAD_HOURS,
        1,
        168,
      ),
      ownerAlertEmail: text(env, 'MONITORING_OWNER_ALERT_EMAIL'),
      productIds: readProductIds(env),
      returnUrl: subscriptionReturnUrl(creem.config),
    },
  };
}

/** The Creem product that sells this offer, or null when the deployment has none for it. */
export function subscriptionProductId(
  config: CreemSubscriptionConfig,
  offer: SubscriptionProduct,
): string | null {
  return config.productIds.get(productKey(offer.kind, offer.tier, offer.billingPeriod)) ?? null;
}

/** What a Creem product id sells, or null for a product that is not one of ours. */
export function describeSubscriptionProduct(
  config: CreemSubscriptionConfig,
  productId: string,
): SubscriptionProduct | null {
  for (const [key, id] of config.productIds) {
    if (id !== productId) continue;
    const [first, period] = key.split(':') as [string, SubscriptionBillingPeriod];
    return first === 'extra-sites'
      ? { kind: 'extra-sites', tier: 'Agency', billingPeriod: period }
      : { kind: 'base', tier: first as SubscriptionTier, billingPeriod: period };
  }
  return null;
}
