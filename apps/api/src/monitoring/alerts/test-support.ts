// Builders for the notification DB tests: an account with one monitored site, alert rows as the
// health package writes them, a mailer whose answers a test scripts, and the delivery deps.

import { randomUUID } from 'node:crypto';

import type { Alert, MonitoredSite, PrismaClient } from '@prisma/client';

import type { EmailDeliveryStatus, EmailMessage, Mailer, SendOptions } from '../../email/mailer.ts';
import { silentLogger } from '../../http/logger.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { seedAccountWithProfile, type SeededAccount } from '../../test-utils/test-db.ts';
import type { TelegramSender } from '../telegram/sender.ts';
import type { NotificationDeps } from './delivery.ts';

export const TEST_ORIGIN = 'https://app.example.com';
export const TEST_NOW = new Date('2027-01-20T10:00:00Z');

export interface AccountWithSite {
  readonly account: SeededAccount;
  readonly site: MonitoredSite;
  readonly email: string;
}

export async function seedAccountWithSite(
  prisma: PrismaClient,
  options: { readonly domain?: string; readonly language?: 'en' | 'uk' | 'ru' } = {},
): Promise<AccountWithSite> {
  const account = await seedAccountWithProfile(prisma);
  const subscription = await seedSubscription(prisma, { accountId: account.accountId });
  const site = await seedMonitoredSite(prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
    domain: options.domain ?? 'https://smile.example',
  });
  if (options.language !== undefined) {
    await prisma.monitoredSite.update({
      where: { id: site.id },
      data: { marketLanguage: options.language },
    });
  }
  const row = await prisma.account.findUniqueOrThrow({
    where: { id: account.accountId },
    select: { email: true },
  });
  return { account, site, email: row.email };
}

export interface AlertSeed {
  readonly accountId: string;
  readonly siteId: string;
  readonly healthRunId: string;
  readonly kind?: string;
  readonly domain?: string;
  readonly notify?: boolean;
  readonly returned?: boolean;
  /** Closed without a passing re-check (alerts.ts `retireAlertEpisode`). */
  readonly retired?: boolean;
  readonly createdAt?: Date;
  readonly resolvedAt?: Date | null;
  readonly metric?: readonly { name: string; value: number | string }[];
  readonly severity?: string;
}

const HEALTH_RUN_HEAD_START_MS = 60 * 60 * 1000;

/**
 * The run an alert names, written the first time a test uses its id: the notification reads look
 * the run up for its site and start. It starts an hour before the alert, so an alert seeded for
 * the same run later still falls inside it.
 */
async function ensureHealthRun(
  prisma: PrismaClient,
  seed: AlertSeed,
  alertCreatedAt: Date,
): Promise<void> {
  const startedAt = new Date(alertCreatedAt.getTime() - HEALTH_RUN_HEAD_START_MS);
  await prisma.healthRun.upsert({
    where: { id: seed.healthRunId },
    update: {},
    create: {
      id: seed.healthRunId,
      monitoredSiteId: seed.siteId,
      periodKey: `2027-W03-${seed.healthRunId}`,
      status: 'completed',
      startedAt,
      finishedAt: alertCreatedAt,
    },
  });
}

/** An alert episode as the health package stores it (Interface E). */
export async function seedAlert(prisma: PrismaClient, seed: AlertSeed): Promise<Alert> {
  await ensureHealthRun(prisma, seed, seed.createdAt ?? TEST_NOW);
  return prisma.alert.create({
    data: {
      accountId: seed.accountId,
      monitoredSiteId: seed.siteId,
      kind: seed.kind ?? 'certificate-expiring',
      dedupKey: `health:${seed.siteId}:${randomUUID()}`,
      severity: seed.severity ?? 'warning',
      createdAt: seed.createdAt ?? TEST_NOW,
      resolvedAt: seed.resolvedAt ?? null,
      payloadJson: JSON.stringify({
        domain: seed.domain ?? 'smile.example',
        fingerprint: randomUUID(),
        healthRunId: seed.healthRunId,
        notify: seed.notify ?? true,
        metric: seed.metric ?? [{ name: 'daysLeft', value: 9 }],
        returned: seed.returned ?? false,
        ...(seed.retired === true ? { retired: true } : {}),
        openedPeriodKey: '2027-W03',
        appPath: `/monitoring/sites/${seed.siteId}`,
      }),
    },
  });
}

/** A mailer that answers from a script (then `fallback`) and keeps what it was asked to send. */
export class ScriptedMailer implements Mailer {
  readonly configured = true;
  readonly messages: EmailMessage[] = [];
  readonly attempts: EmailMessage[] = [];
  /** The idempotency key of every attempt, in order; undefined where a caller gave none. */
  readonly idempotencyKeys: (string | undefined)[] = [];
  constructor(
    private readonly script: ReadonlyArray<EmailDeliveryStatus | 'throw'> = [],
    private readonly fallback: EmailDeliveryStatus = 'sent',
  ) {}

  async send(
    message: EmailMessage,
    options?: SendOptions,
  ): Promise<{ readonly status: EmailDeliveryStatus }> {
    const step = this.script[this.attempts.length] ?? this.fallback;
    this.attempts.push(message);
    this.idempotencyKeys.push(options?.idempotencyKey);
    if (step === 'throw') throw new Error('provider exploded for user@example.com');
    if (step === 'sent') this.messages.push(message);
    return { status: step };
  }
}

export interface FakeTelegram extends TelegramSender {
  readonly sent: { accountId: string; healthRunId: string }[];
  readonly digests: { accountId: string; isoWeek: string }[];
  retryCalls: number;
}

export function fakeTelegram(
  answer: Awaited<ReturnType<TelegramSender['sendRunAlerts']>> = 'sent',
): FakeTelegram {
  const sender: FakeTelegram = {
    sent: [],
    digests: [],
    retryCalls: 0,
    sendRunAlerts: (accountId, healthRunId) => {
      sender.sent.push({ accountId, healthRunId });
      return Promise.resolve(answer);
    },
    sendDigest: (accountId, isoWeek) => {
      sender.digests.push({ accountId, isoWeek });
      return Promise.resolve(answer);
    },
    retryDue: () => {
      sender.retryCalls += 1;
      return Promise.resolve(2);
    },
  };
  return sender;
}

export function deliveryDeps(
  prisma: PrismaClient,
  overrides: Partial<NotificationDeps> & { readonly clock?: { now: Date } } = {},
): NotificationDeps {
  const { clock, ...rest } = overrides;
  return {
    prisma,
    now: () => clock?.now ?? TEST_NOW,
    mailer: new ScriptedMailer(),
    logger: silentLogger,
    frontendOrigin: TEST_ORIGIN,
    telegram: null,
    ...rest,
  };
}
