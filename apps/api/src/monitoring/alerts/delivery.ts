// Delivery of alerts: the email outbox, the Telegram enqueue and their retry sweeps.
//
// One email per site per health run (`monitoring-alert:<healthRunId>`), listing every new alert of
// the run that won a daily-cap marker. The fast path writes the row and sends it at once; the sweep
// is the backstop for a process that died in between, and the retry for a send that failed. Rows,
// claim and backoff are in `email-outbox.ts`; what an email says is built from the stored `Alert`
// rows each time it is sent, so no rendered text is kept.

import type { PrismaClient } from '@prisma/client';

import { IDEMPOTENT_DUPLICATE_ID, type Mailer } from '../../email/mailer.ts';
import { describeError, type ApiLogger } from '../../http/logger.ts';
import { topActionsForDigest, type ActionSummary } from '../actions/top-actions.ts';
import type { TelegramSender } from '../telegram/sender.ts';
import { alertsOfRun, prepareAlertEmail } from './alert-email-build.ts';
import { readAlertPayload } from './alert-payload.ts';
import { DIGEST_ACTIONS } from './digest-content.ts';
import { prepareDigestEmail } from './digest-data.ts';
import {
  EMAIL_SWEEP_BATCH,
  alertEventKey,
  claimNextDueRow,
  closeExhaustedRows,
  claimRow,
  enqueueOutboxRows,
  markFailed,
  markSent,
  markSkipped,
  type OutboxRow,
} from './email-outbox.ts';
import type { PreparedEmail } from './prepared-email.ts';
import { ensureNotificationSettings } from './settings.ts';

export interface AlertNotifier {
  /** Tells the channels about the alerts a health run opened. Never throws. */
  notifyNewAlerts(healthRunId: string): Promise<void>;
}

export interface NotificationDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly mailer: Mailer;
  readonly logger: ApiLogger;
  readonly frontendOrigin: string;
  /** The process's one sender; null when Telegram is not configured. */
  readonly telegram: TelegramSender | null;
  /** Days a past-due subscription keeps its access; only the digest's action refresh reads it. */
  readonly graceDays?: number;
}

/** What a sweep delivered, per channel. */
export interface NotificationSweepResult {
  readonly email: number;
  readonly telegram: number;
}

export const NO_OP_ALERT_NOTIFIER: AlertNotifier = {
  notifyNewAlerts: () => Promise.resolve(),
};

const DEFAULT_GRACE_DAYS = 7;
/** Alerts older than this are never mailed by a sweep: a day-old problem is the digest's to tell. */
const MISSED_ALERT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MISSED_ALERTS_READ = 500;
/** How `JSON.stringify` writes a payload that may be sent; the payload read still decides. */
const NOTIFY_TRUE_MARKER = '"notify":true';

export type DeliveryResult = 'sent' | 'skipped' | 'failed';

export type ReadActions = (accountId: string) => Promise<readonly ActionSummary[]>;

/** The digest's three actions; a refresh that fails costs the section, never the email. */
export function actionsReader(deps: NotificationDeps): ReadActions {
  return async (accountId) => {
    try {
      return await topActionsForDigest(
        { prisma: deps.prisma, now: deps.now, graceDays: deps.graceDays ?? DEFAULT_GRACE_DAYS },
        accountId,
        DIGEST_ACTIONS,
      );
    } catch (error) {
      deps.logger.warn('monitoring.digest-actions-unavailable', {
        accountId,
        error: describeError(error),
      });
      return [];
    }
  };
}

function prepare(
  deps: NotificationDeps,
  row: OutboxRow,
  readActions: ReadActions,
): Promise<PreparedEmail> {
  if (row.kind === 'monitoring-alert') {
    return prepareAlertEmail({ prisma: deps.prisma, frontendOrigin: deps.frontendOrigin }, row);
  }
  return prepareDigestEmail(
    {
      prisma: deps.prisma,
      graceDays: deps.graceDays ?? DEFAULT_GRACE_DAYS,
      frontendOrigin: deps.frontendOrigin,
    },
    row,
    readActions,
  );
}

interface MailerAnswer {
  readonly status: 'sent' | 'not-configured' | 'provider-error';
  readonly idempotentDuplicate: boolean;
}

/** What the mailer said. A throw is a provider error; the log never holds the address or a token. */
async function mailerStatus(
  deps: NotificationDeps,
  row: OutboxRow,
  message: Extract<PreparedEmail, { outcome: 'ready' }>['message'],
): Promise<MailerAnswer> {
  try {
    const answer = await deps.mailer.send(message, { idempotencyKey: row.eventKey });
    return { status: answer.status, idempotentDuplicate: answer.idempotentDuplicate === true };
  } catch (error) {
    deps.logger.warn('monitoring.email-send-failed', {
      eventKey: row.eventKey,
      error: describeError(error),
    });
    return { status: 'provider-error', idempotentDuplicate: false };
  }
}

/**
 * Sends one claimed row and records the outcome on it. A mailer that is not configured is a
 * failure with that reason (and a retry), never a delivery.
 */
export async function sendClaimedRow(
  deps: NotificationDeps,
  row: OutboxRow,
  readActions: ReadActions = actionsReader(deps),
): Promise<DeliveryResult> {
  let prepared: PreparedEmail;
  try {
    prepared = await prepare(deps, row, readActions);
  } catch (error) {
    deps.logger.warn('monitoring.email-prepare-failed', {
      eventKey: row.eventKey,
      error: describeError(error),
    });
    await markFailed(deps.prisma, row, 'prepare-error', deps.now());
    return 'failed';
  }
  if (prepared.outcome === 'skip') {
    await markSkipped(deps.prisma, row, prepared.reason);
    return 'skipped';
  }
  const { status, idempotentDuplicate } = await mailerStatus(deps, row, prepared.message);
  if (status === 'sent') {
    if (idempotentDuplicate) {
      // Logged once: the row leaves the retry queue as sent, so no later pass sees it again.
      deps.logger.warn('monitoring.email-idempotent-duplicate', { eventKey: row.eventKey });
    }
    await markSent(
      deps.prisma,
      row,
      deps.now(),
      idempotentDuplicate ? IDEMPOTENT_DUPLICATE_ID : null,
    );
    return 'sent';
  }
  await markFailed(deps.prisma, row, status, deps.now());
  return 'failed';
}

async function sendDueRows(deps: NotificationDeps): Promise<number> {
  const readActions = actionsReader(deps);
  await closeExhaustedRows(deps.prisma, deps.now());
  let sent = 0;
  for (let handled = 0; handled < EMAIL_SWEEP_BATCH; handled += 1) {
    // One row at a time, claimed right before its send: see `claimNextDueRow`.
    const row = await claimNextDueRow(deps.prisma, deps.now());
    if (row === null) break;
    if ((await sendClaimedRow(deps, row, readActions)) === 'sent') sent += 1;
  }
  return sent;
}

interface NotifiedRun {
  readonly healthRunId: string;
  readonly accountId: string;
}

/**
 * Runs with an unresolved alert that may be sent (notify = true), opened in the last 24 hours. Only
 * alerts that may be sent are read, newest first, so a busy day of held-back or old alerts cannot
 * push the newest runs out of the read.
 */
async function recentNotifiedRuns(deps: NotificationDeps): Promise<NotifiedRun[]> {
  const since = new Date(deps.now().getTime() - MISSED_ALERT_WINDOW_MS);
  const alerts = await deps.prisma.alert.findMany({
    where: {
      createdAt: { gte: since },
      resolvedAt: null,
      payloadJson: { contains: NOTIFY_TRUE_MARKER },
    },
    orderBy: { createdAt: 'desc' },
    take: MISSED_ALERTS_READ,
    select: { accountId: true, payloadJson: true },
  });
  const runs = new Map<string, NotifiedRun>();
  for (const alert of alerts) {
    const payload = readAlertPayload(alert.payloadJson);
    if (!payload.notify || payload.healthRunId === null) continue;
    runs.set(payload.healthRunId, { healthRunId: payload.healthRunId, accountId: alert.accountId });
  }
  return [...runs.values()];
}

/** The run of the given id, if any of its alerts may be sent; open or not. */
async function notifiedRunOf(
  deps: NotificationDeps,
  healthRunId: string,
): Promise<NotifiedRun | null> {
  const match = (await alertsOfRun(deps.prisma, healthRunId)).find(({ payload }) => payload.notify);
  return match === undefined ? null : { healthRunId, accountId: match.row.accountId };
}

async function accountsWithEmailAlertsOff(
  prisma: PrismaClient,
  accountIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const off = await prisma.monitoringSettings.findMany({
    where: { accountId: { in: [...accountIds] }, emailAlertsEnabled: false },
    select: { accountId: true },
  });
  return new Set(off.map((row) => row.accountId));
}

/** Queues the email of every recent run that has none; a run that already has a row is left alone. */
async function queueMissedAlertEmails(
  deps: NotificationDeps,
  runs: readonly NotifiedRun[],
): Promise<void> {
  if (runs.length === 0) return;
  const off = await accountsWithEmailAlertsOff(
    deps.prisma,
    runs.map((run) => run.accountId),
  );
  await enqueueOutboxRows(
    deps.prisma,
    runs
      .filter((run) => !off.has(run.accountId))
      .map((run) => ({
        accountId: run.accountId,
        eventKey: alertEventKey(run.healthRunId),
        kind: 'monitoring-alert' as const,
        detail: run.healthRunId,
      })),
    deps.now(),
  );
}

/** The Telegram side of the backstop: a recent run with no Telegram row is offered to the sender. */
async function offerMissedRunsToTelegram(
  deps: NotificationDeps,
  telegram: TelegramSender,
  runs: readonly NotifiedRun[],
): Promise<number> {
  if (runs.length === 0) return 0;
  const existing = await deps.prisma.telegramNotification.findMany({
    where: { eventKey: { in: runs.map((run) => `telegram-alert:${run.healthRunId}`) } },
    select: { eventKey: true },
  });
  const known = new Set(existing.map((row) => row.eventKey));
  let sent = 0;
  for (const run of runs) {
    if (known.has(`telegram-alert:${run.healthRunId}`)) continue;
    try {
      if ((await telegram.sendRunAlerts(run.accountId, run.healthRunId)) === 'sent') sent += 1;
    } catch (error) {
      deps.logger.warn('monitoring.telegram-offer-failed', {
        healthRunId: run.healthRunId,
        error: describeError(error),
      });
    }
  }
  return sent;
}

async function sweepTelegram(
  deps: NotificationDeps,
  runs: readonly NotifiedRun[],
): Promise<number> {
  const { telegram } = deps;
  if (telegram === null) return 0;
  let delivered = await offerMissedRunsToTelegram(deps, telegram, runs);
  try {
    delivered += await telegram.retryDue(EMAIL_SWEEP_BATCH);
  } catch (error) {
    deps.logger.warn('monitoring.telegram-retry-failed', { error: describeError(error) });
  }
  return delivered;
}

async function notifyByEmail(deps: NotificationDeps, run: NotifiedRun): Promise<void> {
  const settings = await ensureNotificationSettings(deps.prisma, run.accountId);
  if (!settings.emailAlertsEnabled) return;
  const eventKey = alertEventKey(run.healthRunId);
  const created = await enqueueOutboxRows(
    deps.prisma,
    [{ accountId: run.accountId, eventKey, kind: 'monitoring-alert', detail: run.healthRunId }],
    deps.now(),
  );
  // A row that already exists belongs to whoever wrote it (the sweep, or an earlier call).
  if (created === 0) return;
  const row = await claimRow(deps.prisma, eventKey, deps.now());
  if (row !== null) await sendClaimedRow(deps, row);
}

/**
 * The email and Telegram of one health run's new alerts. Called by the health handler after the
 * transaction that opened the alerts committed. It writes the run's one row and attempts the send
 * once; a failure is the sweep's to retry. A channel that fails never stops the other.
 */
export function createAlertNotifier(deps: NotificationDeps): AlertNotifier {
  return {
    async notifyNewAlerts(healthRunId) {
      try {
        const run = await notifiedRunOf(deps, healthRunId);
        if (run === null) return;
        try {
          await notifyByEmail(deps, run);
        } catch (error) {
          deps.logger.warn('monitoring.notify-email-failed', {
            healthRunId,
            error: describeError(error),
          });
        }
        if (deps.telegram !== null) {
          await deps.telegram.sendRunAlerts(run.accountId, healthRunId);
        }
      } catch (error) {
        deps.logger.warn('monitoring.notify-failed', { healthRunId, error: describeError(error) });
      }
    },
  };
}

/**
 * One pass of everything that is due: mail for recent runs that have none, every email row whose
 * time has come, then Telegram. Safe across processes: rows are unique by event key and claimed
 * with a lease.
 */
export async function runNotificationSweeps(
  deps: NotificationDeps,
): Promise<NotificationSweepResult> {
  const runs = await recentNotifiedRuns(deps);
  await queueMissedAlertEmails(deps, runs);
  const email = await sendDueRows(deps);
  const telegram = await sweepTelegram(deps, runs);
  return { email, telegram };
}
