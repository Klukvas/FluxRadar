// The action list of a monitored site. Every route needs a session and is scoped to the account:
// a site, or an action that is not of that site and account, answers 404 exactly as a missing one
// does. Reads work in any access state; writes need access active or grace, and `writable` in the
// list says so, so the web hides Done / Dismiss / Reopen when they would be refused.

import { Router } from 'express';
import { z } from 'zod';
import type { ActionsListResponse } from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { notFound } from '../../http/errors.ts';
import { describeError } from '../../http/logger.ts';
import { sendOk } from '../../http/envelope.ts';
import { requiredParam } from '../../http/params.ts';
import { parseInput } from '../../http/validate.ts';
import type { MonitoringAreaDeps } from '../area-deps.ts';
import { faqDraftsEnabledFor } from '../drafts/draft-deps.ts';
import { changeActionStatus, listActions, viewOfItem, type ActionCommand } from './service.ts';

const TEN_MINUTES_MS = 10 * 60 * 1000;

/** A list read is a few indexed queries and the dashboard's own; this stops a script that polls. */
export const ACTION_READ_LIMITS = { account: 600, ip: 1200, windowMs: TEN_MINUTES_MS } as const;
/** Done, dismiss and reopen are single clicks: 120 per account per 10 minutes is far above use. */
export const ACTION_WRITE_LIMITS = { account: 120, ip: 600, windowMs: TEN_MINUTES_MS } as const;

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const emptyBodySchema = z.strictObject({});
const COMMANDS: readonly ActionCommand[] = ['done', 'dismiss', 'reopen'];

export function monitoringActionsRouter(deps: MonitoringAreaDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const { logger } = deps;
  const readDeps = {
    prisma: deps.prisma,
    now: deps.now,
    graceDays: deps.graceDays,
    faqDraftsEnabled: faqDraftsEnabledFor(deps.plan),
    ...(logger === undefined
      ? {}
      : {
          onRefreshError: (error: unknown, context: { accountId: string; siteId: string }) =>
            logger.warn('monitoring.actions-refresh-failed', {
              ...context,
              error: describeError(error),
            }),
        }),
  };

  function siteIdOf(raw: string | string[] | undefined): string {
    const parsed = idSchema.safeParse(requiredParam(raw, 'siteId'));
    if (!parsed.success) throw notFound('monitored site not found');
    return parsed.data;
  }

  router.get('/monitoring/sites/:siteId/actions', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-actions-read',
        accountId,
        req.ip ?? 'unknown',
        ACTION_READ_LIMITS,
      ),
    );
    const result = await listActions(readDeps, accountId, siteIdOf(req.params.siteId));
    const body: ActionsListResponse = {
      items: [...result.items],
      writable: result.writable,
      draftsAvailable: result.drafts.available,
      draftsLeftThisMonth: result.drafts.leftThisMonth,
      nextDraftSlotDate: result.drafts.nextSlotDate,
      displayTimeZone: result.displayTimeZone,
    };
    sendOk(res, body);
  });

  for (const command of COMMANDS) {
    router.post(
      `/monitoring/sites/:siteId/actions/:actionId/${command}`,
      auth,
      async (req, res) => {
        const accountId = accountIdFrom(res);
        limiter.assertAllowedAll(
          accountAndIpRules(
            'monitoring-actions-write',
            accountId,
            req.ip ?? 'unknown',
            ACTION_WRITE_LIMITS,
          ),
        );
        parseInput(emptyBodySchema, req.body ?? {});
        const siteId = siteIdOf(req.params.siteId);
        const parsedAction = idSchema.safeParse(requiredParam(req.params.actionId, 'actionId'));
        if (!parsedAction.success) throw notFound('action not found');
        const row = await changeActionStatus(
          readDeps,
          accountId,
          siteId,
          parsedAction.data,
          command,
        );
        const view = await viewOfItem(readDeps, accountId, siteId, row);
        if (view === null) throw notFound('action not found');
        sendOk(res, view);
      },
    );
  }

  return router;
}
