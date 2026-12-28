import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiRequest, ApiRequestError, subscribeNetworkStatus } from '../api';
import { requestSnapshot, SnapshotRefusal, type SnapshotRequest } from './snapshot-api';

const REQUEST: SnapshotRequest = {
  siteProfileId: 'clinic',
  marketLanguage: 'uk',
  consent: { providers: ['openai', 'perplexity'], noticeVersion: 'notice-9' },
};
const CLAIMED_AT = '2027-01-05T09:00:00.000Z';

const domainUsed = () =>
  Response.json(
    {
      success: false,
      data: { claimedAt: CLAIMED_AT },
      error: { code: 'SNAPSHOT_DOMAIN_USED', message: 'used' },
    },
    { status: 409 },
  );

async function refusalFrom(response: () => Response | Promise<Response>): Promise<SnapshotRefusal> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response()),
  );
  const error: unknown = await requestSnapshot(REQUEST).then(
    () => null,
    (refused: unknown) => refused,
  );
  if (!(error instanceof SnapshotRefusal)) throw new Error('expected a refusal');
  return error;
}

function watchNetwork() {
  const seen: boolean[] = [];
  const stop = subscribeNetworkStatus((offline) => seen.push(offline));
  return { seen, stop };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('asking for a snapshot', () => {
  it('reads the date of a used domain from the body of the refusal', async () => {
    const refusal = await refusalFrom(domainUsed);
    expect(refusal.code).toBe('SNAPSHOT_DOMAIN_USED');
    expect(refusal.claimedAt).toBe(CLAIMED_AT);
    expect(refusal.retryAt).toBeNull();
  });

  // Only this request reads the body of a refusal; every other caller sees what it saw before.
  it('leaves the shared request helper dropping that body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => domainUsed()),
    );
    const error: unknown = await apiRequest('/monitoring/snapshot').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).not.toHaveProperty('claimedAt');
    expect(error).not.toHaveProperty('data');
  });

  it('tells the offline banner when the server cannot be reached, and when it can', async () => {
    const network = watchNetwork();
    await refusalFrom(() => Promise.reject(new TypeError('offline')));
    await refusalFrom(domainUsed);
    network.stop();
    expect(network.seen).toEqual([true, false]);
  });
});
