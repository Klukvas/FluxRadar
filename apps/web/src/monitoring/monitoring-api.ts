// What the web app asks the monitoring API.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-sites.ts there by hand, the same way the rest of the app does.

import { useEffect, useState } from 'react';

import { apiRequest } from '../api';
import { readPageLoadPrices, resetPublicPrices } from '../public-prices';

export const MONITORING_MARKET_LANGUAGES = ['uk', 'en', 'ru', 'pl'] as const;
export type MonitoringMarketLanguage = (typeof MONITORING_MARKET_LANGUAGES)[number];

export type MonitoringAccessDenialReason =
  'no-subscription' | 'not-started' | 'period-ended' | 'unpaid' | 'canceled' | 'paused';

export interface MonitoredSiteView {
  readonly id: string;
  readonly siteProfileId: string;
  readonly name: string;
  readonly domain: string;
  readonly status: 'active' | 'paused' | 'removed';
  readonly pausedReason: 'user' | 'downgrade' | 'unpaid' | 'ended' | 'refunded' | null;
  readonly marketLanguage: MonitoringMarketLanguage;
  readonly activatedAt: string;
  readonly pausedAt: string | null;
}

export interface MonitoringSitesResponse {
  readonly access: {
    readonly state: 'active' | 'grace' | 'none';
    readonly reason: MonitoringAccessDenialReason | null;
    readonly accessEndsAt: string | null;
  };
  readonly limits: {
    readonly tier: string;
    readonly siteLimit: number;
    readonly activeSites: number;
    readonly activationsUsed: number;
    readonly activationsAllowed: number;
    readonly questionLimit: number;
    readonly competitorLimit: number;
  } | null;
  readonly sites: readonly MonitoredSiteView[];
}

export interface ActivateMonitoredSiteInput {
  readonly siteProfileId: string;
  readonly marketLanguage?: MonitoringMarketLanguage;
}

/** What the public prices say about monitoring; `unknown` when they could not be read. */
export type MonitoringReading = 'on' | 'off' | 'unknown';

/** `checking` until the public prices answer, so a direct visit is not bounced early. */
export type MonitoringAvailability = 'checking' | MonitoringReading;

let settledReading: 'on' | 'off' | null = null;
let readingInFlight: Promise<MonitoringReading> | null = null;
/** Screens that were told "unknown" and want to hear when a later read settles it. */
const settledListeners = new Set<(reading: 'on' | 'off') => void>();

async function readMonitoringOnce(): Promise<MonitoringReading> {
  try {
    const prices = await readPageLoadPrices();
    const reading = prices.monitoringEnabled === true ? 'on' : 'off';
    settledReading = reading;
    settledListeners.forEach((listener) => listener(reading));
    return reading;
  } catch {
    // A failed read says nothing about the deployment: it is not remembered, so the next
    // ask reads again, and the page shows a retry instead of sending a subscriber away.
    resetPublicPrices();
    return 'unknown';
  }
}

/**
 * Whether this deployment offers monitoring, read from the public prices once per page
 * load when the read works. Only a successful read is remembered; a failed one is
 * `unknown`, never "off".
 */
export function readMonitoringAvailability(): Promise<MonitoringReading> {
  if (settledReading !== null) return Promise.resolve(settledReading);
  readingInFlight ??= readMonitoringOnce().finally(() => {
    readingInFlight = null;
  });
  return readingInFlight;
}

/**
 * The navigation flag: on only when the server says so. An unreadable answer keeps the
 * entry hidden rather than leading to a screen that would 404.
 */
export async function readMonitoringEnabled(): Promise<boolean> {
  return (await readMonitoringAvailability()) === 'on';
}

/** Forgets the cached answer; tests and a sign-in switch use it. */
export function resetMonitoringEnabledCache(): void {
  settledReading = null;
  readingInFlight = null;
  resetPublicPrices();
}

/** `attempt` changes to ask again, after a failed read. */
export function useMonitoringAvailability(attempt = 0): MonitoringAvailability {
  const [availability, setAvailability] = useState<MonitoringAvailability>(
    settledReading ?? 'checking',
  );
  useEffect(() => {
    let isCurrent = true;
    setAvailability(settledReading ?? 'checking');
    const onSettled = (reading: 'on' | 'off') => {
      if (isCurrent) setAvailability(reading);
    };
    settledListeners.add(onSettled);
    void readMonitoringAvailability().then((value) => {
      if (isCurrent) setAvailability(value);
    });
    return () => {
      isCurrent = false;
      settledListeners.delete(onSettled);
    };
  }, [attempt]);
  return availability;
}

export function useMonitoringEnabled(): boolean {
  return useMonitoringAvailability() === 'on';
}

export function loadMonitoredSites(): Promise<MonitoringSitesResponse> {
  return apiRequest<MonitoringSitesResponse>('/monitoring/sites');
}

export function activateMonitoredSite(
  input: ActivateMonitoredSiteInput,
): Promise<MonitoredSiteView> {
  return apiRequest<MonitoredSiteView>('/monitoring/sites', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function pauseMonitoredSite(siteId: string): Promise<MonitoredSiteView> {
  return apiRequest<MonitoredSiteView>(`/monitoring/sites/${encodeURIComponent(siteId)}/pause`, {
    method: 'POST',
  });
}

/** Brings back a paused site; the server does not count it as a swap within its service month. */
export function resumeMonitoredSite(siteId: string): Promise<MonitoredSiteView> {
  return apiRequest<MonitoredSiteView>(`/monitoring/sites/${encodeURIComponent(siteId)}/resume`, {
    method: 'POST',
  });
}

export function removeMonitoredSite(siteId: string): Promise<{ readonly removed: true }> {
  return apiRequest<{ readonly removed: true }>(`/monitoring/sites/${encodeURIComponent(siteId)}`, {
    method: 'DELETE',
  });
}
