// The monitoring offer as the public pages show it, read from the page-load prices.
//
// The offer is kept in state that only an effect writes. The first client render therefore
// draws what the prerender drew, even when the shared read has already answered, and every
// monitoring block appears after hydration (and never while monitoring is off).

import { createContext, useEffect, useState } from 'react';

import type { SubscriptionOffers, SubscriptionTierOffer } from './monitoring/subscription-api';
import { readPageLoadPrices, resetPublicPrices, type PublicPrices } from './public-prices';

// These shapes mirror subscription.ts in the contracts package by hand.

export interface FxRate {
  readonly perUsd: number;
  /** `YYYY-MM-DD`, shown to the visitor. */
  readonly rateDate: string;
  readonly source: 'NBU' | 'NBP';
}

export interface FxView {
  readonly uah: FxRate | null;
  readonly pln: FxRate | null;
}

export interface MonitoringTierOffer extends SubscriptionTierOffer {
  readonly monthlyRotationQuestions: number;
  readonly claudeQuestions: number;
  readonly scanPlan: 'Basic' | 'Complete';
  readonly report: 'none' | 'pdf' | 'branded-pdf';
}

export type MonitoringOffers = Omit<SubscriptionOffers, 'tiers'> & {
  readonly tiers: readonly MonitoringTierOffer[];
  readonly fx?: FxView | null;
  /** Absent means the free snapshot is not offered. */
  readonly snapshotAvailable?: boolean;
};

export type MonitoringOffersReading =
  | { readonly kind: 'loading' }
  /** The server says monitoring is off. */
  | { readonly kind: 'off' }
  /** The prices could not be read, which says nothing about the deployment. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'ready'; readonly offers: MonitoringOffers };

/**
 * The date of the static one-time hryvnia estimate (`YYYY-MM-DD`), to show next to it; null
 * while there is no monitoring offer on the page. Only the pricing page provides it.
 */
export const UahEstimateDateContext = createContext<string | null>(null);

type PricesWithOffers = PublicPrices & { readonly subscriptions?: MonitoringOffers | null };

function readingOf(prices: PricesWithOffers | null): MonitoringOffersReading {
  const offers = prices?.subscriptions ?? null;
  if (offers === null) return { kind: 'off' };
  return Array.isArray(offers.tiers) ? { kind: 'ready', offers } : { kind: 'unknown' };
}

/** `attempt` changes to ask again, after a failed read. */
export function useMonitoringOffersReading(attempt = 0): MonitoringOffersReading {
  const [reading, setReading] = useState<MonitoringOffersReading>({ kind: 'loading' });
  useEffect(() => {
    let isCurrent = true;
    setReading({ kind: 'loading' });
    const read = async () => {
      try {
        const prices: PricesWithOffers | null = await readPageLoadPrices();
        if (isCurrent) setReading(readingOf(prices));
      } catch {
        // A failed read is not remembered, so the next ask reads again.
        resetPublicPrices();
        if (isCurrent) setReading({ kind: 'unknown' });
      }
    };
    void read();
    return () => {
      isCurrent = false;
    };
  }, [attempt]);
  return reading;
}

export function hasPurchasableTier(offers: MonitoringOffers): boolean {
  return offers.tiers.some((tier) => tier.availableMonthly || tier.availableAnnual);
}

/** The offer to draw, or null while there is nothing to sell (or it is not read yet). */
export function useMonitoringOffers(): MonitoringOffers | null {
  const reading = useMonitoringOffersReading();
  return reading.kind === 'ready' && hasPurchasableTier(reading.offers) ? reading.offers : null;
}
