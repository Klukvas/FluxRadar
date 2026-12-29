// Drafts of an action: make one, read the latest five. Every route needs a session and is
// scoped to the account: a site (removed ones too) or an action that is not this account's
// answers 404, exactly as a missing one does. Making a draft needs access active or grace; a
// FAQ draft also needs a free slot, the processing consent and money (generate.ts).

import { Router } from 'express';
import { z } from 'zod';
import { draftRequestSchema } from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { notFound } from '../../http/errors.ts';
import { sendOk } from '../../http/envelope.ts';
import { requiredParam } from '../../http/params.ts';
import { parseInput } from '../../http/validate.ts';
import type { MonitoringAreaDeps } from '../area-deps.ts';
import { createDraftDeps, type DraftDeps } from './draft-deps.ts';
import { createDraftService } from './generate.ts';

const ONE_HOUR_MS = 60 * 60 * 1000;
const TEN_MINUTES_MS = 10 * 60 * 1000;

/** 20 drafts per account per hour, of every kind together, on top of the monthly FAQ slots. */
export const DRAFT_WRITE_LIMITS = { account: 20, ip: 60, windowMs: ONE_HOUR_MS } as const;
/** Reading the latest drafts is cheap; this stops a script that polls. */
export const DRAFT_READ_LIMITS = { account: 600, ip: 1200, windowMs: TEN_MINUTES_MS } as const;

/** One message for both rules of the write limit, so whichever one refuses, its own limit is named. */
export const DRAFT_WRITE_LIMIT_MESSAGE = `too many drafts: the limit is ${String(DRAFT_WRITE_LIMITS.account)} per hour per account and ${String(DRAFT_WRITE_LIMITS.ip)} per hour per network address`;

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export interface DraftsRouterOptions {
  /** Test seam: what FAQ drafts spend with, instead of the configured provider and ledger. */
  readonly drafts?: DraftDeps;
}

function idOf(raw: string | string[] | undefined, name: string, message: string): string {
  const parsed = idSchema.safeParse(requiredParam(raw, name));
  if (!parsed.success) throw notFound(message);
  return parsed.data;
}

export function monitoringDraftsRouter(
  deps: MonitoringAreaDeps,
  options: DraftsRouterOptions = {},
): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const drafts =
    options.drafts ??
    createDraftDeps({
      prisma: deps.prisma,
      now: deps.now,
      plan: deps.plan,
      ...(deps.logger === undefined ? {} : { logger: deps.logger }),
      ...(deps.mailer === undefined ? {} : { mailer: deps.mailer }),
      ...(deps.providerLimiter === undefined ? {} : { limiter: deps.providerLimiter }),
    });
  const service = createDraftService({
    prisma: deps.prisma,
    now: deps.now,
    graceDays: deps.graceDays,
    schedulerOn: deps.plan.scheduler,
    drafts,
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
  });
  const path = '/monitoring/sites/:siteId/actions/:actionId/drafts';

  router.post(path, auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-drafts-write',
        accountId,
        req.ip ?? 'unknown',
        DRAFT_WRITE_LIMITS,
      ),
      DRAFT_WRITE_LIMIT_MESSAGE,
    );
    const siteId = idOf(req.params.siteId, 'siteId', 'monitored site not found');
    const actionId = idOf(req.params.actionId, 'actionId', 'action not found');
    const input = parseInput(draftRequestSchema, req.body ?? {});
    sendOk(res, await service.create(accountId, siteId, actionId, input.kind), { status: 201 });
  });

  router.get(path, auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-drafts-read',
        accountId,
        req.ip ?? 'unknown',
        DRAFT_READ_LIMITS,
      ),
    );
    const siteId = idOf(req.params.siteId, 'siteId', 'monitored site not found');
    const actionId = idOf(req.params.actionId, 'actionId', 'action not found');
    sendOk(res, { items: await service.list(accountId, siteId, actionId) });
  });

  return router;
}
