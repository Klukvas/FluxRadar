// The empty list of a paused site says it is paused, instead of promising a month that will not
// come.

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReportsScreen } from './ReportsScreen';
import { en, listOf, sample, SITE, stubApi } from './reports-test-support';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a paused site with no finished month', () => {
  it('says monitoring is paused', async () => {
    stubApi([listOf([], { site: { ...sample.site, paused: true }, firstReportDate: null })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.pausedTitle)).toBeTruthy();
    expect(screen.getByText(en.pausedBody)).toBeTruthy();
    expect(screen.queryByText(en.emptyTitle)).toBeNull();
    expect(screen.queryByText(en.emptyBody)).toBeNull();
  });

  it('keeps the usual words for an active site', async () => {
    stubApi([listOf([], { firstReportDate: null })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.emptyTitle)).toBeTruthy();
    expect(screen.queryByText(en.pausedTitle)).toBeNull();
  });
});
