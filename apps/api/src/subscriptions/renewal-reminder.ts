// The yearly renewal reminder: one email per period, 15 to 45 days before it
// renews (consumer-protection rules for auto-renewing annual plans). The send is
// claimed first through a unique `EmailNotification.eventKey`, so two sweeps or a
// restart can never send it twice. A failed send is tried again once a day, three
// times in all.

import type { Prisma } from '@prisma/client';
import type { SubscriptionTier } from '@fluxradar/contracts';

import { isUniqueViolation } from '../billing/prisma-errors.ts';
import { renderSubscriptionRenewalReminderEmail } from '../email/subscription-renewal-reminder-email.ts';
import { describeError } from '../http/logger.ts';
import { monitoringTiers } from '../monitoring/config.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS, EXTRA_SITE_TIER } from './subscription-state.ts';

export const REMINDER_MIN_DAYS = 15;
export const REMINDER_MAX_DAYS = 45;
const EVENT_KIND = 'subscription-renewal-reminder';

export function reminderEventKey(subscriptionId: string, periodEnd: Date): string {
  return `${EVENT_KIND}:${subscriptionId}:${periodEnd.toISOString()}`;
}

/** A failed send is tried again the next day, up to this many times in all. */
export const REMINDER_MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = DAY_MS;

type ReminderRow = Prisma.SubscriptionGetPayload<{
  include: {
    account: {
      select: { email: true; monitoringSettings: { select: { notificationLanguage: true } } };
    };
  };
}>;

/**
 * What the next renewal will charge: the plan the customer will be on (a stored
 * downgrade is the plan that renews), plus the add-on only if it renews on the same
 * date as the base plan; an add-on on another date bills on its own and is not
 * in this amount.
 */
export function renewalAmountCents(row: ReminderRow): { tier: string; amountCents: number } {
  const config = monitoringTiers();
  const tier = (row.pendingTier ?? row.tier) as SubscriptionTier;
  const addonRenewsToo =
    tier === EXTRA_SITE_TIER &&
    row.addonStatus === 'active' &&
    row.addonCurrentPeriodEnd !== null &&
    Math.abs(row.addonCurrentPeriodEnd.getTime() - row.currentPeriodEnd.getTime()) <= DAY_MS;
  const units = addonRenewsToo ? (row.pendingExtraSiteUnits ?? row.extraSiteUnits) : 0;
  return {
    tier,
    amountCents: config.tiers[tier].priceAnnualCents + units * config.extraSite.priceAnnualCents,
  };
}

export async function sendRenewalReminders(runtime: SubscriptionRuntime): Promise<number> {
  const now = runtime.now();
  const due = await runtime.prisma.subscription.findMany({
    where: {
      billingPeriod: 'year',
      status: 'active',
      cancelAtPeriodEnd: false,
      currentPeriodEnd: {
        gte: new Date(now.getTime() + REMINDER_MIN_DAYS * DAY_MS),
        lte: new Date(now.getTime() + REMINDER_MAX_DAYS * DAY_MS),
      },
    },
    include: {
      account: {
        select: { email: true, monitoringSettings: { select: { notificationLanguage: true } } },
      },
    },
    take: 200,
  });
  let sent = 0;
  for (const row of due) {
    const eventKey = reminderEventKey(row.id, row.currentPeriodEnd);
    const attempt = await claimReminder(runtime, row.accountId, eventKey, now);
    if (attempt === null) continue;
    if (await deliver(runtime, row, eventKey, attempt, now)) sent += 1;
  }
  return sent;
}

async function deliver(
  runtime: SubscriptionRuntime,
  row: ReminderRow,
  eventKey: string,
  attempt: number,
  now: Date,
): Promise<boolean> {
  const plan = renewalAmountCents(row);
  const delivery = await runtime.mailer
    .send({
      to: row.account.email,
      ...renderSubscriptionRenewalReminderEmail({
        planName: plan.tier,
        renewalDate: row.currentPeriodEnd,
        amountCents: plan.amountCents,
        manageUrl: manageUrl(runtime),
        language: languageOf(row.account.monitoringSettings?.notificationLanguage),
      }),
    })
    .catch((error: unknown) => {
      runtime.logger.warn('renewal reminder email failed', { error: describeError(error) });
      return { status: 'provider-error' as const };
    });
  await runtime.prisma.emailNotification.update({
    where: { eventKey },
    data:
      delivery.status === 'sent'
        ? { status: 'sent', sentAt: now, attemptCount: attempt }
        : {
            status: 'failed',
            attemptCount: attempt,
            lastError: delivery.status,
            nextAttemptAt: new Date(now.getTime() + RETRY_DELAY_MS),
          },
  });
  return delivery.status === 'sent';
}

/**
 * Claims one send: a new row, or a failed one whose retry is due and that has attempts left.
 * Returns the attempt number, or null when somebody else has it, it was sent, or it gave up.
 */
async function claimReminder(
  runtime: SubscriptionRuntime,
  accountId: string,
  eventKey: string,
  now: Date,
): Promise<number | null> {
  try {
    await runtime.prisma.emailNotification.create({
      data: { accountId, eventKey, kind: EVENT_KIND, status: 'sending', attemptCount: 1 },
    });
    return 1;
  } catch (error) {
    if (!isUniqueViolation(error, 'eventKey')) throw error;
  }
  const failed = await runtime.prisma.emailNotification.findUnique({ where: { eventKey } });
  if (
    failed === null ||
    failed.status !== 'failed' ||
    failed.attemptCount >= REMINDER_MAX_ATTEMPTS ||
    failed.nextAttemptAt.getTime() > now.getTime()
  ) {
    return null;
  }
  const claimed = await runtime.prisma.emailNotification.updateMany({
    where: { eventKey, status: 'failed', attemptCount: failed.attemptCount },
    data: { status: 'sending', attemptCount: failed.attemptCount + 1 },
  });
  return claimed.count === 1 ? failed.attemptCount + 1 : null;
}

function manageUrl(runtime: SubscriptionRuntime): string {
  const url = new URL(runtime.config.returnUrl);
  url.search = '';
  return url.toString();
}

function languageOf(value: string | undefined): 'en' | 'uk' | 'ru' {
  return value === 'uk' || value === 'ru' ? value : 'en';
}
