// The yearly renewal reminder: one email per period, 15 to 45 days before it
// renews (consumer-protection rules for auto-renewing annual plans). The send is
// claimed first through a unique `EmailNotification.eventKey`, so two sweeps or a
// restart can never send it twice.

import { isUniqueViolation } from '../billing/prisma-errors.ts';
import { renderSubscriptionRenewalReminderEmail } from '../email/subscription-renewal-reminder-email.ts';
import { describeError } from '../http/logger.ts';
import { monitoringTiers } from '../monitoring/config.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS } from './subscription-state.ts';

export const REMINDER_MIN_DAYS = 15;
export const REMINDER_MAX_DAYS = 45;
const EVENT_KIND = 'subscription-renewal-reminder';

export function reminderEventKey(subscriptionId: string, periodEnd: Date): string {
  return `${EVENT_KIND}:${subscriptionId}:${periodEnd.toISOString()}`;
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
    if (!(await claimReminder(runtime, row.accountId, eventKey))) continue;
    const config = monitoringTiers();
    const tier = config.tiers[row.tier as 'Monitor' | 'Pro' | 'Agency'];
    const amountCents =
      tier.priceAnnualCents + row.extraSiteUnits * config.extraSite.priceAnnualCents;
    const delivery = await runtime.mailer
      .send({
        to: row.account.email,
        ...renderSubscriptionRenewalReminderEmail({
          planName: row.tier,
          renewalDate: row.currentPeriodEnd,
          amountCents,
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
          ? { status: 'sent', sentAt: now, attemptCount: 1 }
          : { status: 'failed', attemptCount: 1, lastError: delivery.status },
    });
    if (delivery.status === 'sent') sent += 1;
  }
  return sent;
}

async function claimReminder(
  runtime: SubscriptionRuntime,
  accountId: string,
  eventKey: string,
): Promise<boolean> {
  try {
    await runtime.prisma.emailNotification.create({
      data: { accountId, eventKey, kind: EVENT_KIND, status: 'sending' },
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error, 'eventKey')) return false;
    throw error;
  }
}

function manageUrl(runtime: SubscriptionRuntime): string {
  const url = new URL(runtime.config.returnUrl);
  url.search = '';
  return url.toString();
}

function languageOf(value: string | undefined): 'en' | 'uk' | 'ru' {
  return value === 'uk' || value === 'ru' ? value : 'en';
}
