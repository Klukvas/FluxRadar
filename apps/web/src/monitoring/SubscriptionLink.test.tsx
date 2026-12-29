import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from '../api';
import { MonitoredSitesScreen } from './MonitoredSitesScreen';
import type { MonitoringSitesResponse } from './monitoring-api';
import { QuestionsScreen } from './QuestionsScreen';
import { questionsCopy } from './questions-copy';
import { envelope, response as questionsResponse, stubApi } from './questions-test-support';
import { sitesCopy } from './sites-copy';

const shop = { id: 'p-shop', name: 'Shop', domain: 'https://shop.example' } as SiteProfile;

type Access = MonitoringSitesResponse['access'];

const LIVE_LIMITS = {
  tier: 'Pro',
  siteLimit: 3,
  activeSites: 0,
  activationsUsed: 0,
  activationsAllowed: 2,
  questionLimit: 20,
  competitorLimit: 5,
} as const;

function sitesResponse(access: Access): MonitoringSitesResponse {
  const hasLimits = access.state !== 'none';
  return { access, limits: hasLimits ? LIVE_LIMITS : null, sites: [] };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// The link must not depend on the subscription: a customer in any state can reach it.
const SUBSCRIBER_STATES: ReadonlyArray<readonly [string, Access]> = [
  ['active', { state: 'active', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' }],
  [
    'scheduled_cancel (still active until the period ends)',
    { state: 'active', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' },
  ],
  [
    'past_due, in grace',
    { state: 'grace', reason: null, accessEndsAt: '2027-02-04T00:00:00.000Z' },
  ],
  ['past_due, grace over', { state: 'none', reason: 'unpaid', accessEndsAt: null }],
  ['paused', { state: 'none', reason: 'paused', accessEndsAt: null }],
  ['canceled', { state: 'none', reason: 'canceled', accessEndsAt: null }],
  ['no subscription', { state: 'none', reason: 'no-subscription', accessEndsAt: null }],
];

describe('the persistent subscription link', () => {
  it.each(SUBSCRIBER_STATES)('is on the sites screen for %s', async (_state, access) => {
    stubApi(() => envelope(sitesResponse(access)));
    render(<MonitoredSitesScreen language="en" profiles={[shop]} />);
    const links = await screen.findAllByRole('link', { name: sitesCopy.en.subscriptionLink });
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('/monitoring/subscription');
  });

  it.each([
    ['active', { state: 'active', reason: null }],
    ['paused', { state: 'none', reason: 'paused' }],
    ['canceled', { state: 'none', reason: 'canceled' }],
    ['no subscription', { state: 'none', reason: 'no-subscription' }],
  ] as const)('is on the questions screen for %s', async (_state, access) => {
    stubApi(() =>
      envelope(
        questionsResponse({
          access,
          ...(access.state === 'none' ? { limits: null, questions: [] } : {}),
        }),
      ),
    );
    render(<QuestionsScreen language="uk" siteId="ms-1" />);
    const link = await screen.findByRole('link', { name: questionsCopy.uk.subscriptionLink });
    expect(link.getAttribute('href')).toBe('/monitoring/subscription');
  });

  it('is on the questions screen when the questions could not be loaded', async () => {
    stubApi(() => new Response('{}', { status: 500 }));
    render(<QuestionsScreen language="ru" siteId="ms-1" />);
    await screen.findByRole('alert');
    expect(screen.getByRole('link', { name: questionsCopy.ru.subscriptionLink })).toBeTruthy();
  });
});
