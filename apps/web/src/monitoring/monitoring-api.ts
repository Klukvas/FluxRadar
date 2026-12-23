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

let enabledRead: Promise<boolean> | null = null;

/**
 * Whether this deployment offers monitoring, read once per page load from the
 * public prices. A failed read counts as "no": the navigation entry stays hidden
 * rather than leading to a screen that would 404.
 */
export function readMonitoringEnabled(): Promise<boolean> {
  enabledRead ??= readPageLoadPrices()
    .then((prices) => prices.monitoringEnabled === true)
    .catch(() => false);
  return enabledRead;
}

/** Forgets the cached answer; tests and a sign-in switch use it. */
export function resetMonitoringEnabledCache(): void {
  enabledRead = null;
  resetPublicPrices();
}

/** `checking` until the public prices answer, so a direct visit is not bounced early. */
export type MonitoringAvailability = 'checking' | 'on' | 'off';

export function useMonitoringAvailability(): MonitoringAvailability {
  const [availability, setAvailability] = useState<MonitoringAvailability>('checking');
  useEffect(() => {
    let isCurrent = true;
    void readMonitoringEnabled().then((value) => {
      if (isCurrent) setAvailability(value ? 'on' : 'off');
    });
    return () => {
      isCurrent = false;
    };
  }, []);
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
