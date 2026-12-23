// One read of the public prices per page load, shared by whoever asks first.
//
// The workspace header asks it whether monitoring exists, and the Basic dialog
// asks it what Basic costs. Two requests for the same answer is a regression for
// a deployment that has not switched monitoring on, so the header's read is
// handed to the first Basic dialog instead of being thrown away. Later dialogs
// ask again: availability can change while the page stays open.

import { apiRequest } from './api';

export interface PublicPrices {
  readonly plans: readonly {
    readonly plan: string;
    readonly priceUsd: number;
    readonly available: boolean;
  }[];
  readonly monitoringEnabled?: boolean;
}

let pageLoadRead: Promise<PublicPrices> | null = null;

/** The page-load read, started now if nobody has started it. It stays for the monitoring flag. */
export function readPageLoadPrices(): Promise<PublicPrices> {
  pageLoadRead ??= apiRequest<PublicPrices>('/billing/prices');
  return pageLoadRead;
}

/**
 * The prices for a purchase decision: the page-load read if it has not been
 * used for one yet (and it succeeded), a fresh request otherwise.
 */
export async function readPricesForPurchase(): Promise<PublicPrices> {
  const shared = pageLoadRead;
  pageLoadRead = null;
  if (shared !== null) {
    try {
      return await shared;
    } catch {
      // The shared read failed; the visitor deserves a real second try.
    }
  }
  return apiRequest<PublicPrices>('/billing/prices');
}

/** Forgets the shared read; tests use it. */
export function resetPublicPrices(): void {
  pageLoadRead = null;
}
