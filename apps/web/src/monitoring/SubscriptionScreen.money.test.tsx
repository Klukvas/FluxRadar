// Money wording after the money review: what a cancel, a failed change, a refund or a
// payment that is being confirmed tells the customer, and what the screen offers then.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '../format-date';
import { SubscriptionScreen } from './SubscriptionScreen';
import { subscriptionCopy } from './subscription-copy';
import { controlId } from './subscription-ids';
import { details, envelope, refusal, stubApi, view, type Call } from './subscription-test-support';

const copy = subscriptionCopy.en;
const PERIOD_END = formatDate('2027-02-09T12:00:00.000Z', 'en');
const INSIDE_PAID_PERIOD = new Date('2027-01-20T12:00:00.000Z');
const AFTER_PAID_PERIOD = new Date('2027-02-12T12:00:00.000Z');

// Only the date is faked, so waiting for the screen still runs on the real timers.
function setNow(now: Date): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
}

beforeEach(() => {
  setNow(INSIDE_PAID_PERIOD);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const isViewRead = (call: Call): boolean =>
  call.method === 'GET' && call.path.endsWith('/monitoring/subscription');
const isPlanCall = (call: Call): boolean => call.path.endsWith('/plan');

async function chooseAndConfirmUpgrade(): Promise<void> {
  await screen.findByText('Pro, monthly');
  fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
    target: { value: 'Agency' },
  });
  fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
  fireEvent.click(await screen.findByRole('button', { name: copy.confirmUpgrade('Agency') }));
}

describe('cancelling', () => {
  it('says monitoring stops now and the subscription will not renew when the paid period is over, with no date', async () => {
    setNow(AFTER_PAID_PERIOD);
    stubApi(() =>
      view(
        details({
          status: 'past_due',
          accessState: 'grace',
          graceEndsAt: '2027-02-16T12:00:00.000Z',
        }),
      ),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cancelAction }));
    const group = await screen.findByRole('group');
    expect(group.textContent).toContain(copy.cancelConfirmPastDue);
    expect(group.textContent).toContain('stops now');
    expect(group.textContent).toContain('will not renew');
    // The provider may still collect the overdue invoice: no promise about payment attempts.
    expect(group.textContent).not.toMatch(/payment|charged|attempt/i);
    expect(group.textContent).not.toMatch(/\d{4}/);
  });

  it.each(['en', 'uk', 'ru'] as const)(
    'names the end of the paid period, not a stop now, while a failing payment is still inside it, in %s',
    async (language) => {
      const words = subscriptionCopy[language];
      stubApi(() => view(details({ status: 'past_due', accessState: 'grace' })));
      render(<SubscriptionScreen language={language} />);
      fireEvent.click(await screen.findByRole('button', { name: words.cancelAction }));
      const group = await screen.findByRole('group');
      expect(group.textContent).toContain(
        words.cancelConfirm(formatDate('2027-02-09T12:00:00.000Z', language)),
      );
      expect(group.textContent).not.toContain(words.cancelConfirmPastDue);
    },
  );

  it('still names the end of the paid period for an active subscription', async () => {
    stubApi(() => view(details()));
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: copy.cancelAction }));
    expect((await screen.findByRole('group')).textContent).toContain(PERIOD_END);
  });

  it.each(['uk', 'ru'] as const)(
    'has the past-due wording once the paid period is over, in %s',
    async (language) => {
      setNow(AFTER_PAID_PERIOD);
      stubApi(() =>
        view(
          details({
            status: 'past_due',
            accessState: 'grace',
            graceEndsAt: '2027-02-16T12:00:00.000Z',
          }),
        ),
      );
      render(<SubscriptionScreen language={language} />);
      const words = subscriptionCopy[language];
      fireEvent.click(await screen.findByRole('button', { name: words.cancelAction }));
      expect((await screen.findByRole('group')).textContent).toContain(words.cancelConfirmPastDue);
    },
  );

  it('names neither a date nor a resume when the cancelled period is over', async () => {
    stubApi(() =>
      view(details({ status: 'scheduled_cancel', accessState: 'none', canResume: false })),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.scheduledCancelEndedBody)).toBeTruthy();
    expect(screen.getByRole('heading', { name: copy.scheduledCancelEndedTitle })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.resume })).toBeNull();
    expect(document.body.textContent).not.toContain(PERIOD_END);
    expect(document.body.textContent).not.toMatch(/resume/i);
  });

  it('keeps the date and the resume button while the cancelled period still runs', async () => {
    stubApi(() => view(details({ status: 'scheduled_cancel', canResume: true })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.scheduledCancelBody(PERIOD_END))).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.resume })).toBeTruthy();
  });
});

describe('a plan or extra-sites change that fails', () => {
  it('never says "nothing was charged", maps the code it knows, and reads the view again', async () => {
    const calls = stubApi(
      () => view(details()),
      (call) => (isPlanCall(call) ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" />);
    await chooseAndConfirmUpgrade();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(copy.changeUnconfirmed);
    expect(alert.textContent).not.toContain('Nothing was charged');
    expect(copy.changeUnconfirmed).toContain('you are never charged twice');
    await waitFor(() => expect(calls.filter(isViewRead).length).toBeGreaterThan(1));
    // The refusal stays on screen after the view is read again.
    expect(screen.getByRole('alert').textContent).toContain(copy.changeUnconfirmed);
  });

  it.each(['PLAN_CHANGE_IN_PROGRESS', 'PLAN_CHANGE_UNAVAILABLE'] as const)(
    'says %s in words of its own',
    async (code) => {
      stubApi(
        () => view(details()),
        (call) => (isPlanCall(call) ? refusal(409, code) : null),
      );
      render(<SubscriptionScreen language="en" />);
      await chooseAndConfirmUpgrade();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(copy.errors[code]!);
      expect(copy.errors[code]).not.toBe(copy.genericError);
      expect(alert.textContent).not.toContain('Nothing was charged');
    },
  );

  it.each(['uk', 'ru'] as const)(
    'has the unconfirmed wording and the new code in %s',
    (language) => {
      const words = subscriptionCopy[language];
      expect(words.changeUnconfirmed).not.toBe(words.genericError);
      expect(words.errors.PLAN_CHANGE_IN_PROGRESS).toBeTruthy();
      expect(words.errors.PLAN_CHANGE_UNAVAILABLE).toBeTruthy();
    },
  );

  it('does not say "You are on Agency now" when the view still shows the old plan', async () => {
    stubApi(
      () => view(details()),
      (call) => (isPlanCall(call) ? envelope(view(details())) : null),
    );
    render(<SubscriptionScreen language="en" />);
    await chooseAndConfirmUpgrade();
    expect(await screen.findByText(copy.changeUnconfirmed)).toBeTruthy();
    expect(screen.queryByText(copy.planChanged('Agency'))).toBeNull();
  });

  it('reads the view again when starting a checkout fails, and keeps the refusal', async () => {
    const calls = stubApi(
      () => view(null),
      (call) => (call.path.endsWith('/checkout') ? refusal(500, 'INTERNAL') : null),
    );
    render(<SubscriptionScreen language="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pro: Choose' }));
    fireEvent.click(screen.getByRole('checkbox', { name: copy.expressConsent }));
    fireEvent.click(screen.getByRole('button', { name: copy.subscribe }));
    expect((await screen.findByRole('alert')).textContent).toContain(copy.genericError);
    await waitFor(() => expect(calls.filter(isViewRead).length).toBeGreaterThan(1));
  });
});

describe('the refund terms and the refund itself', () => {
  async function openTerms(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: 'Pro: Choose' }));
  }

  it('says the 14-day refund is for a first subscription only', async () => {
    stubApi(() => view(null));
    render(<SubscriptionScreen language="en" />);
    await openTerms();
    const terms = screen.getByText(copy.refundTerms);
    expect(terms.textContent).toContain('first subscription only');
  });

  it('does not promise the 14-day refund to someone subscribing again', async () => {
    stubApi(() => view(details({ status: 'canceled', accessState: 'none' })));
    render(<SubscriptionScreen language="en" />);
    await openTerms();
    expect(screen.getByText(copy.refundTermsAgain)).toBeTruthy();
    expect(screen.queryByText(copy.refundTerms)).toBeNull();
    expect(document.body.textContent).not.toMatch(/within 14 days/);
  });

  const yearly = () =>
    view(
      details({
        billingPeriod: 'year',
        refund: { kind: 'annual-prorata', automatic: false, requested: false },
      }),
    );

  it('tells a yearly refund request that the subscription ends at once when the refund is issued', async () => {
    stubApi(yearly);
    render(<SubscriptionScreen language="en" />);
    const body = await screen.findByText(copy.refundAnnualBody);
    expect(body.textContent).toContain('ends at once and monitoring stops');
    expect(body.textContent).toContain('until then it keeps working');
    fireEvent.click(screen.getByRole('button', { name: copy.refundAction }));
    const group = await screen.findByRole('group');
    expect(group.textContent).toContain(copy.refundConfirm(false));
    expect(group.textContent).toContain('ends at once and monitoring stops');
    expect(group.textContent).toContain('until then it keeps working');
  });

  it.each(['uk', 'ru'] as const)('says it in %s too', (language) => {
    const words = subscriptionCopy[language];
    expect(words.refundAnnualBody).not.toBe(subscriptionCopy.en.refundAnnualBody);
    expect(words.refundConfirm(false).length).toBeGreaterThan(words.refundConfirm(true).length);
    expect(words.refundTermsAgain).not.toBe(words.refundTerms);
  });
});

describe('after coming back from the payment page', () => {
  const waitingPayment = () =>
    view(null, {
      reference: 'r-1',
      kind: 'base',
      tier: 'Pro',
      billingPeriod: 'month',
      checkoutUrl: 'https://pay.example/c',
      expiresAt: '2027-02-10T12:00:00.000Z',
    });

  it('shows only the waiting notice and a way to check again: no cancel, no plan picker', async () => {
    window.history.replaceState(null, '', '/monitoring/subscription?checkout=return');
    const calls = stubApi(waitingPayment);
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.returnedNotice)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.abandonCheckout })).toBeNull();
    expect(screen.queryByRole('button', { name: copy.continuePayment })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pro: Choose' })).toBeNull();
    expect(screen.queryByRole('heading', { name: copy.plansTitle })).toBeNull();

    const reads = calls.filter(isViewRead).length;
    fireEvent.click(screen.getByRole('button', { name: copy.checkAgain }));
    await waitFor(() => expect(calls.filter(isViewRead).length).toBeGreaterThan(reads));
    await waitFor(() => expect(document.activeElement?.id).toBe(controlId('recheck')));
  });

  it('hides the cancel button of an extra-sites payment that is being confirmed', async () => {
    window.history.replaceState(null, '', '/monitoring/subscription?checkout=return');
    stubApi(() =>
      view(details({ tier: 'Agency' }), {
        reference: 'r',
        kind: 'extra-sites',
        tier: 'Agency',
        billingPeriod: 'month',
        checkoutUrl: 'https://pay.example/x',
        expiresAt: '2027-02-10T12:00:00.000Z',
      }),
    );
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByText(copy.returnedNotice)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.abandonCheckout })).toBeNull();
    expect(screen.getByRole('button', { name: copy.checkAgain })).toBeTruthy();
  });

  it('still offers to cancel an open payment when the customer did not just return from it', async () => {
    stubApi(waitingPayment);
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByRole('button', { name: copy.abandonCheckout })).toBeTruthy();
    expect(screen.queryByText(copy.returnedNotice)).toBeNull();
  });
});

describe('changing the plan', () => {
  it('is offered only while the subscription is active', async () => {
    stubApi(() =>
      view(
        details({
          status: 'past_due',
          accessState: 'grace',
          graceEndsAt: '2027-02-16T12:00:00.000Z',
        }),
      ),
    );
    render(<SubscriptionScreen language="en" />);
    await screen.findByText(copy.pastDueTitle);
    expect(screen.queryByRole('heading', { name: copy.changePlanTitle })).toBeNull();
    expect(screen.queryByRole('button', { name: copy.changePlanAction })).toBeNull();
  });

  describe('down from Agency', () => {
    const keepNothing = (call: Call) =>
      call.path.endsWith('/keep-candidates') ? envelope({ sites: [], questions: [] }) : null;
    const agency = (units: number) =>
      details({ tier: 'Agency', addonStatus: units > 0 ? 'active' : null, extraSiteUnits: units });

    async function chooseProAndChange(): Promise<void> {
      await screen.findByText('Agency, monthly');
      fireEvent.change(screen.getByRole('combobox', { name: copy.newPlanLabel }), {
        target: { value: 'Pro' },
      });
      fireEvent.click(screen.getByRole('button', { name: copy.changePlanAction }));
    }

    it('says the extra sites end with the period, and sends nothing before the confirm', async () => {
      const calls = stubApi(
        () => view(agency(2)),
        (call) =>
          isPlanCall(call)
            ? envelope(
                view({
                  ...agency(2),
                  pendingTier: 'Pro',
                  pendingChangeAt: '2027-02-06T12:00:00.000Z',
                }),
              )
            : keepNothing(call),
      );
      render(<SubscriptionScreen language="en" />);
      await chooseProAndChange();
      const group = await screen.findByRole('group');
      expect(group.textContent).toContain(copy.downgradeExtraSitesConfirm('Pro', PERIOD_END, 2));
      expect(group.textContent).toContain('extra sites');
      expect(calls.some(isPlanCall)).toBe(false);

      fireEvent.click(within(group).getByRole('button', { name: copy.confirmDowngrade('Pro') }));
      await waitFor(() => expect(calls.some(isPlanCall)).toBe(true));
      expect(await screen.findByText(copy.downgradeScheduled('Pro', PERIOD_END))).toBeTruthy();
    });

    it('asks nothing extra when there are no extra sites', async () => {
      const calls = stubApi(
        () => view(agency(0)),
        (call) => (isPlanCall(call) ? envelope(view(agency(0))) : keepNothing(call)),
      );
      render(<SubscriptionScreen language="en" />);
      await chooseProAndChange();
      await waitFor(() => expect(calls.some(isPlanCall)).toBe(true));
      expect(screen.queryByRole('group')).toBeNull();
    });
  });
});

describe('a paused subscription that cannot be resumed', () => {
  it('keeps offering the plans, as before', async () => {
    stubApi(() => view(details({ status: 'paused', accessState: 'none', canResume: false })));
    render(<SubscriptionScreen language="en" />);
    expect(await screen.findByRole('heading', { name: copy.resubscribeTitle })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.resume })).toBeNull();
  });
});
