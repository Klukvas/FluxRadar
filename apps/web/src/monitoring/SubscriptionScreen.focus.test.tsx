import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SubscriptionScreen } from './SubscriptionScreen';
import type { KeepCandidates } from './subscription-api';
import { subscriptionCopy } from './subscription-copy';
import { controlId, regionId, NOTICE_ID, TITLE_ID, LOAD_ERROR_ID } from './subscription-ids';
import { details, envelope, refusal, stubApi, view } from './subscription-test-support';

const copy = subscriptionCopy.en;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const focusedId = (): string | undefined => document.activeElement?.id;

/** The panel with this heading: an alert has to be inside the block of the control that failed. */
function panelOf(heading: string): HTMLElement {
  const section = screen.getByRole('heading', { name: heading }).closest('section');
  if (section === null) throw new Error(`no panel for ${heading}`);
  return section;
}

describe('a refusal is shown where the customer acted', () => {
  it('puts a failed plan change in an alert inside the plan block, and keeps it until it is dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/plan') ? refusal(409, 'PLAN_CHANGE_LOCKED') : null),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Agency' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    fireEvent.click(screen.getByRole('button', { name: copy.confirmUpgrade('Agency') }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.errors.PLAN_CHANGE_LOCKED!);
    expect(panelOf(copy.changePlanTitle).contains(alert)).toBe(true);
    // Not the green timed notice: no status toast, and it outlives the old notice timeout.
    expect(document.querySelector('.notice')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByRole('alert')).toBe(alert);

    // Focus is back on the control the customer used, and dismissing keeps it there.
    expect(focusedId()).toBe(controlId('plan-change'));
    fireEvent.click(within(alert).getByRole('button', { name: copy.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(focusedId()).toBe(controlId('plan-change'));
  });

  it('clears the alert when the next change starts', async () => {
    let refuse = true;
    stubApi(
      () => view(details({ tier: 'Agency', addonStatus: 'active', extraSiteUnits: 1 })),
      (call) => {
        if (!call.path.endsWith('/extra-sites')) return null;
        return refuse
          ? refusal(409, 'ADDON_UNREADABLE')
          : envelope(view(details({ tier: 'Agency', addonStatus: 'active', extraSiteUnits: 3 })));
      },
    );
    render(<SubscriptionScreen language="en" />);
    const field = await screen.findByLabelText(copy.extraSitesLabel);
    fireEvent.change(field, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmExtraSitesAdd }));
    expect((await screen.findByRole('alert')).textContent).toContain(copy.errors.ADDON_UNREADABLE!);
    expect(focusedId()).toBe(controlId('extra-apply'));

    refuse = false;
    fireEvent.click(screen.getByRole('button', { name: copy.extraSitesApply }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmExtraSitesAdd }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(await screen.findByText(copy.extraSitesCharged(3))).toBeTruthy();
  });
});

describe('focus after every action', () => {
  it('moves into a confirm group and back to its trigger, and lands on the notice after cancelling', async () => {
    let current = view(details());
    stubApi(
      () => current,
      (call) => {
        if (!call.path.endsWith('/cancel')) return null;
        current = view(
          details({ status: 'scheduled_cancel', cancelAtPeriodEnd: true, canResume: true }),
        );
        return envelope(current);
      },
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cancelAction }));
    await waitFor(() => expect(focusedId()).toBe(regionId('cancel-group')));

    fireEvent.click(screen.getByRole('button', { name: copy.keepSubscription }));
    await waitFor(() => expect(focusedId()).toBe(controlId('cancel')));

    fireEvent.click(screen.getByRole('button', { name: copy.cancelAction }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmCancel }));
    // The cancel button is gone; focus is on the block that now explains what happens.
    await waitFor(() => expect(focusedId()).toBe(NOTICE_ID));
    expect(document.activeElement?.textContent).toBe(copy.scheduledCancelTitle);
  });

  it('returns focus to the cancel button when cancelling fails', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/cancel') ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cancelAction }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirmCancel }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.genericError);
    await waitFor(() => expect(focusedId()).toBe(controlId('cancel')));
  });

  it('moves into the refund confirmation and back out of it', async () => {
    stubApi(() =>
      view(details({ refund: { kind: 'full-14-day', automatic: true, requested: false } })),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.refundAction }));
    await waitFor(() => expect(focusedId()).toBe(regionId('refund-group')));
    fireEvent.click(screen.getByRole('button', { name: copy.keepSubscription }));
    await waitFor(() => expect(focusedId()).toBe(controlId('refund')));
  });

  it('puts focus on the screen heading on arrival', async () => {
    stubApi(() => view(details()));
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    expect(focusedId()).toBe(TITLE_ID);
  });

  it('puts focus on the load failure, and back on the heading after a successful retry', async () => {
    let failing = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (new URL(url).pathname === '/billing/prices') return envelope({ subscriptions: null });
        return failing ? refusal(500, 'INTERNAL') : envelope(view(details()));
      }),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.loadFailed);
    await waitFor(() => expect(focusedId()).toBe(LOAD_ERROR_ID));
    expect(screen.getByRole('alert').textContent).toContain(copy.loadFailed);

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    await screen.findByText('Pro, monthly');
    await waitFor(() => expect(focusedId()).toBe(TITLE_ID));
  });

  it('says it is the rate limit when the load is refused with 429', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path === '/monitoring/subscription' ? refusal(429, 'RATE_LIMITED') : null),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.loadRateLimited)).toBeTruthy();
    expect(screen.queryByText(copy.loadFailed)).toBeNull();
  });
});

describe('changing the plan', () => {
  it('asks first for an upgrade, with the price and what is paid now, and posts only after the confirm', async () => {
    let current = view(details());
    const calls = stubApi(
      () => current,
      (call) => {
        if (!call.path.endsWith('/plan')) return null;
        current = view(details({ tier: 'Agency' }));
        return envelope(current);
      },
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Agency' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));

    const group = await screen.findByRole('group');
    expect(group.textContent).toContain('$199 per month');
    expect(group.textContent).toContain('You pay the difference');
    await waitFor(() => expect(document.activeElement).toBe(group));
    expect(calls.some((call) => call.path.endsWith('/plan'))).toBe(false);

    fireEvent.click(within(group).getByRole('button', { name: copy.confirmUpgrade('Agency') }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/plan'))).toBe(true));
    // The result is said, and focus lands on it.
    await waitFor(() => expect(focusedId()).toBe(regionId('plan-result')));
    expect(document.activeElement?.textContent).toBe(copy.planChanged('Agency'));
  });

  it('can be abandoned at the confirm step without any request', async () => {
    const calls = stubApi(() => view(details()));
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Agency' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    fireEvent.click(await screen.findByRole('button', { name: copy.back }));
    await waitFor(() => expect(focusedId()).toBe(controlId('plan-change')));
    expect(calls.some((call) => call.path.endsWith('/plan'))).toBe(false);
  });

  it('shows the price in every plan option', async () => {
    stubApi(() => view(details()));
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    const select = screen.getByRole('combobox', { name: copy.newPlanLabel });
    expect(within(select).getByRole('option', { name: 'Monitor: $29 per month' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: 'Agency: $199 per month' })).toBeTruthy();
  });

  it('shows a scheduled downgrade with the end of the period, not the day it is sent', async () => {
    stubApi(() =>
      view(
        details({
          pendingTier: 'Monitor',
          // The sweep sends the change three days before the period ends (D-C32).
          pendingChangeAt: '2027-02-06T12:00:00.000Z',
          currentPeriodEnd: '2027-02-09T12:00:00.000Z',
        }),
      ),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText('Switches to Monitor on 9 February 2027.')).toBeTruthy();
    expect(screen.queryByText(/6 February 2027/)).toBeNull();
  });

  const candidates: KeepCandidates = {
    sites: [
      { id: 's1', name: 'One', domain: 'one.example' },
      { id: 's2', name: 'Two', domain: 'two.example' },
    ],
    questions: [],
  };

  it('gives focus back to the plan button when the keep dialog is closed', async () => {
    stubApi(
      () => view(details()),
      (call) => (call.path.endsWith('/keep-candidates') ? envelope(candidates) : null),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Monitor' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: copy.keepDialog.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(focusedId()).toBe(controlId('plan-change')));
  });

  it('shows a refusal inside the dialog, where it can be seen, and lands on the result after success', async () => {
    let refuse = true;
    stubApi(
      () => view(details()),
      (call) => {
        if (call.path.endsWith('/keep-candidates')) return envelope(candidates);
        if (!call.path.endsWith('/plan')) return null;
        return refuse
          ? refusal(409, 'PLAN_CHANGE_UNAVAILABLE')
          : envelope(view(details({ pendingTier: 'Monitor' })));
      },
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText('Pro, monthly');
    fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
      target: { value: 'Monitor' },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: copy.keepDialog.confirm }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      copy.errors.PLAN_CHANGE_UNAVAILABLE!,
    );
    await waitFor(() => expect(focusedId()).toBe(controlId('keep-confirm')));

    refuse = false;
    fireEvent.click(within(dialog).getByRole('button', { name: copy.keepDialog.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(focusedId()).toBe(regionId('plan-result')));
    expect(document.activeElement?.textContent).toBe(
      copy.downgradeScheduled('Monitor', '9 February 2027'),
    );
  });
});
