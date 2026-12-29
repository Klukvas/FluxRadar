// Extra sites: the add-on is its own subscription with its own renewal date. More sites
// are charged at once (so they ask first), fewer take effect when the add-on's period
// ends, and an add-on that is already ending cannot be changed.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SubscriptionScreen } from './SubscriptionScreen';
import { subscriptionCopy } from './subscription-copy';
import { formatUsd } from './subscription-money';
import { controlId } from './subscription-ids';
import {
  details,
  envelope,
  offers,
  refusal,
  stubApi,
  view,
  type Call,
} from './subscription-test-support';

const copy = subscriptionCopy.en;
const agency = (overrides = {}) =>
  details({ tier: 'Agency', addonStatus: 'active', extraSiteUnits: 2, ...overrides });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const isExtraSitesCall = (call: Call): boolean => call.path.endsWith('/extra-sites');

describe('adding extra sites to an existing add-on', () => {
  it('asks first: (new - current) x price per period, the rest of the add-on period is charged now', async () => {
    let current = view(agency());
    const calls = stubApi(
      () => current,
      (call) => {
        if (!isExtraSitesCall(call)) return null;
        current = view(agency({ extraSiteUnits: 5 }));
        return envelope(current);
      },
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '5' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));

    const group = await screen.findByRole('group');
    expect(group.textContent).toContain('3 × $15 = $45 more per month');
    expect(group.textContent).toContain('charged now');
    expect(group.textContent).toContain('own date');
    await waitFor(() => expect(document.activeElement).toBe(group));
    expect(calls.some(isExtraSitesCall)).toBe(false);

    fireEvent.click(within(group).getByRole('button', { name: copy.confirmExtraSitesAdd }));
    await waitFor(() => expect(calls.find(isExtraSitesCall)?.body).toEqual({ units: 5 }));
    // The result says the part for the rest of the period was charged now.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(copy.extraSitesCharged(5)),
    );
    expect(document.activeElement?.textContent).toContain('charged now');
  });

  it('can be backed out of without any request, with focus back on the apply button', async () => {
    const calls = stubApi(() => view(agency()));
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.back }));
    await waitFor(() => expect(document.activeElement?.id).toBe(controlId('extra-apply')));
    expect(calls.some(isExtraSitesCall)).toBe(false);
  });

  it('does not claim the new number when the view does not show it yet', async () => {
    stubApi(
      () => view(agency()),
      (call) => (isExtraSitesCall(call) ? envelope(view(agency())) : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmExtraSitesAdd }));
    expect(await screen.findByText(copy.changeUnconfirmed)).toBeTruthy();
    expect(screen.queryByText(copy.extraSitesCharged(4))).toBeNull();
  });

  it.each(['uk', 'ru'] as const)('asks with the amounts in %s', async (language) => {
    stubApi(() => view(agency()));
    render(<SubscriptionScreen language={language} />);
    const words = subscriptionCopy[language];
    fireEvent.change(await screen.findByLabelText(words.extraSitesLabel), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: words.extraSitesApply }));
    const group = await screen.findByRole('group');
    const price = formatUsd(1500, language);
    expect(group.textContent).toContain(words.extraSitesIncreaseConfirm(1, price, price, 'month'));
    expect(within(group).getByRole('button', { name: words.confirmExtraSitesAdd })).toBeTruthy();
  });

  it('cannot add sites while the price of one is unknown, but can still reduce them', async () => {
    const calls = stubApi(
      () => view(agency()),
      (call) =>
        call.path.endsWith('/billing/prices')
          ? envelope({
              subscriptions: {
                ...offers,
                extraSite: { ...offers.extraSite, availableMonthly: false },
              },
            })
          : null,
    );
    render(<SubscriptionScreen language="en" />);
    const field = await screen.findByLabelText(copy.extraSitesLabel);
    expect(screen.getByText(copy.extraSitesPriceUnavailable)).toBeTruthy();
    fireEvent.change(field, { target: { value: '3' } });
    const apply = screen.getByRole('button', { name: copy.extraSitesApply });
    expect((apply as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: '1' } });
    expect((apply as HTMLButtonElement).disabled).toBe(false);
    expect(calls.some(isExtraSitesCall)).toBe(false);
  });
});

describe('removing some extra sites', () => {
  it('needs no confirmation, says when it takes effect, and keeps the current number until then', async () => {
    const calls = stubApi(
      () => view(agency({ extraSiteUnits: 5 })),
      (call) =>
        isExtraSitesCall(call)
          ? envelope(view(agency({ extraSiteUnits: 5, pendingExtraSiteUnits: 3 })))
          : null,
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '3' },
    });
    expect(screen.getByText(copy.extraSitesDecreaseNote)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));

    await waitFor(() => expect(calls.find(isExtraSitesCall)?.body).toEqual({ units: 3 }));
    expect(screen.queryByRole('group')).toBeNull();
    const result = await screen.findByText(copy.extraSitesPending(3));
    expect(result.textContent).toContain('end of the extra-sites billing period');
    expect(result.textContent).not.toContain('with your plan');
  });
});

describe('the words around the price of extra sites', () => {
  it.each(['en', 'uk', 'ru'] as const)('shows the new hint in %s', async (language) => {
    stubApi(() => view(details({ tier: 'Agency' })));
    render(<SubscriptionScreen language={language} />);
    const words = subscriptionCopy[language];
    const price = formatUsd(1500, language);
    expect(await screen.findByText(words.extraSitesHint(price, 'month'))).toBeTruthy();
  });

  it('says in English that the add-on has its own renewal date, not "with your plan"', () => {
    const hint = copy.extraSitesHint('$15', 'month');
    expect(hint).toContain('separate charge');
    expect(hint).toContain('own renewal date');
    expect(hint).not.toContain('with your plan');
    const terms = copy.extraSitesTerms('$30', 'month');
    expect(terms).toContain('now, in full');
    expect(terms).toContain('own date');
    expect(terms).not.toContain('with your plan');
  });
});

describe('an add-on that is already ending', () => {
  it.each([
    ['cancelled at the provider', { addonStatus: 'scheduled_cancel' }],
    ['taken to zero', { pendingExtraSiteUnits: 0 }],
  ])('shows that the sites end and no control to change them, when %s', async (_name, change) => {
    stubApi(() => view(agency(change)));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.extraSitesEnding)).toBeTruthy();
    expect(screen.getByText(copy.extraSitesCurrent(2))).toBeTruthy();
    expect(screen.queryByLabelText(copy.extraSitesLabel)).toBeNull();
    expect(screen.queryByRole('button', { name: copy.extraSitesApply })).toBeNull();
    expect(screen.queryByLabelText(copy.extraSitesAddLabel)).toBeNull();
    expect(screen.queryByRole('button', { name: copy.extraSitesBuy })).toBeNull();
  });

  it('does not name a date of the plan: the add-on has its own period', async () => {
    stubApi(() => view(agency({ pendingExtraSiteUnits: 0 })));
    render(<SubscriptionScreen language="en" />);
    const ending = await screen.findByText(copy.extraSitesEnding);
    expect(ending.textContent).toContain('extra-sites billing period');
    expect(ending.textContent).not.toMatch(/\d{4}/);
  });

  it('shows the result of taking the number to zero once, without the notice twice', async () => {
    let current = view(agency());
    stubApi(
      () => current,
      (call) => {
        if (!isExtraSitesCall(call)) return null;
        current = view(agency({ pendingExtraSiteUnits: 0 }));
        return envelope(current);
      },
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmExtraSitesRemove }));
    expect(await screen.findAllByText(copy.extraSitesEnding)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: copy.extraSitesApply })).toBeNull();
  });

  it('keeps the refusal of a change in words that do not claim nothing was charged', async () => {
    stubApi(
      () => view(agency()),
      (call) => (isExtraSitesCall(call) ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.change(await screen.findByLabelText(copy.extraSitesLabel), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmExtraSitesAdd }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.changeUnconfirmed);
    expect(alert.textContent).not.toContain('Nothing was charged');
  });
});

describe('opening the screen on the extra-sites panel', () => {
  it('scrolls to the panel and focuses its heading when the address points at it', async () => {
    window.history.replaceState(null, '', '/monitoring/subscription#subscription-extra-sites');
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      stubApi(() => view(agency()));
      render(<SubscriptionScreen language="en" />);
      const heading = await screen.findByRole('heading', { name: copy.extraSitesTitle });
      await waitFor(() => expect(document.activeElement).toBe(heading));
      expect(scrolled.map((element) => element.id)).toEqual(['subscription-extra-sites']);
      expect(heading.closest('section')?.id).toBe('subscription-extra-sites');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('keeps the usual start (the heading of the screen) without the anchor', async () => {
    window.history.replaceState(null, '', '/monitoring/subscription');
    stubApi(() => view(agency()));
    render(<SubscriptionScreen language="en" />);
    await screen.findByRole('heading', { name: copy.extraSitesTitle });
    expect(document.activeElement?.id).toBe('subscription-title');
  });
});
