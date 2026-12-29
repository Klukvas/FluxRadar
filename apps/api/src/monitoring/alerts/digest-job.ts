// Handler of `weekly-digest` jobs (one per account per ISO week, queued for Monday 12:00 UTC of the
// week after the one it reports).
//
// The order is the plan's: refresh the action list for every account first (digest on or off, so
// the list never goes stale for someone who stopped reading the email), then judge. Access is
// re-checked now, because the job may have waited. The email is a row of the outbox before it is a
// send, and its key holds the account and the week, so a job that runs twice writes one digest.

import { z } from 'zod';

import { NotConfiguredMailer } from '../../email/mailer.ts';
import { DEFAULT_FRONTEND_ORIGIN } from '../config.ts';
import { loadPlan } from '../questions/store.ts';
import type { MonitoringJobHandler } from '../queue/handler-types.ts';
import { actionsReader, sendClaimedRow, type NotificationDeps } from './delivery.ts';
import { digestHasData } from './digest-data.ts';
import { claimRow, digestEventKey, enqueueOutboxRows } from './email-outbox.ts';
import { ensureNotificationSettings } from './settings.ts';

export const scheduled = true;

const payloadSchema = z.object({ periodKey: z.string().regex(/^\d{4}-W\d{2}$/) });

export const handle: MonitoringJobHandler = async (job, context) => {
  const payload = payloadSchema.safeParse(job.payload);
  if (!payload.success || job.accountId === null) {
    return { outcome: 'skipped', reason: 'bad-payload' };
  }
  const { accountId } = job;
  const week = payload.data.periodKey;
  const deps: NotificationDeps = {
    prisma: context.prisma,
    now: context.now,
    mailer: context.mailer ?? new NotConfiguredMailer(),
    logger: context.logger,
    frontendOrigin: context.frontendOrigin ?? DEFAULT_FRONTEND_ORIGIN,
    // This job sends the email only. Telegram's copy is the notification sweep's: the email row
    // written here is what tells it a digest is due (`delivery.ts`).
    telegram: null,
    graceDays: context.graceDays,
  };

  // First, for everyone: this is what keeps the action list fresh (D-C59).
  const actions = await actionsReader(deps)(accountId);

  const plan = await loadPlan(context.prisma, accountId, context.now(), context.graceDays);
  if (plan.access.state === 'none') return { outcome: 'skipped', reason: 'no-access' };

  const settings = await ensureNotificationSettings(context.prisma, accountId);
  if (!settings.digestEnabled) return { outcome: 'skipped', reason: 'digest-disabled' };
  if (!(await digestHasData(context.prisma, accountId, week))) {
    return { outcome: 'skipped', reason: 'no-data' };
  }

  const eventKey = digestEventKey(accountId, week);
  const created = await enqueueOutboxRows(
    context.prisma,
    [{ accountId, eventKey, kind: 'monitoring-digest', detail: week }],
    context.now(),
  );
  // A row that exists is the sweep's: a retried job never sends the week twice.
  if (created === 0) return { outcome: 'done' };
  const row = await claimRow(context.prisma, eventKey, context.now());
  if (row !== null) await sendClaimedRow(deps, row, () => Promise.resolve(actions));
  return { outcome: 'done' };
};
