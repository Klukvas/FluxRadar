// The free visibility snapshot: GET /monitoring/snapshot, GET /monitoring/snapshot/:id
// and POST /monitoring/snapshot. Mounted only while the runtime plan offers the
// snapshot; otherwise the paths do not exist.

import { Router } from 'express';
import type { Request } from 'express';
import type { PrismaClient } from '@prisma/client';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { snapshotDomainUsedSchema, snapshotRequestSchema } from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { validationError } from '../../http/errors.ts';
import { stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { requiredParam } from '../../http/params.ts';
import { parseInput } from '../../http/validate.ts';
import type { MonitoringRuntimePlan } from '../runtime-plan.ts';
import { SnapshotDomainUsedError } from './claim.ts';
import { snapshotIpSecret } from './ip-key.ts';
import { createSnapshotService } from './service.ts';

export interface MonitoringSnapshotRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly plan: MonitoringRuntimePlan;
  readonly requestRateLimiter?: RequestRateLimiter;
  readonly logger?: ApiLogger;
}

/** The dashboard's read ceiling (D-C46): the page polls while the snapshot runs. */
export const SNAPSHOT_READ_LIMITS = { account: 600, ip: 1_200, windowMs: 10 * 60 * 1000 } as const;
export const SNAPSHOT_WRITE_LIMITS = { account: 3, ip: 10, windowMs: 60 * 60 * 1000 } as const;

export function monitoringSnapshotRouter(deps: MonitoringSnapshotRouterDeps): Router {
  const router = Router();
  const { plan } = deps;
  if (!plan.snapshot || plan.env === null) return router;

  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter();
  const ipSecret = snapshotIpSecret();
  if (ipSecret === null) {
    (deps.logger ?? stdoutLogger).warn('monitoring.snapshot-has-no-address-secret', {});
  }
  const snapshots = createSnapshotService({
    prisma: deps.prisma,
    now: deps.now,
    env: plan.env,
    schedulerOn: plan.scheduler,
    ipSecret,
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
  });
  const limit = (
    action: string,
    req: Request,
    accountId: string,
    limits: typeof SNAPSHOT_READ_LIMITS | typeof SNAPSHOT_WRITE_LIMITS,
  ): void => {
    limiter.assertAllowedAll(accountAndIpRules(action, accountId, req.ip ?? 'unknown', limits));
  };

  router.get('/monitoring/snapshot', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limit('monitoring-snapshot-read', req, accountId, SNAPSHOT_READ_LIMITS);
    sendOk(res, await snapshots.state(accountId));
  });

  router.get('/monitoring/snapshot/:id', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limit('monitoring-snapshot-read', req, accountId, SNAPSHOT_READ_LIMITS);
    sendOk(res, { snapshot: await snapshots.view(accountId, requiredParam(req.params.id, 'id')) });
  });

  router.post('/monitoring/snapshot', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    const input = parseInput(snapshotRequestSchema, req.body);
    if (input.consent.noticeVersion !== CURRENT_MONITORING_PROCESSING_NOTICE_VERSION) {
      throw validationError('consent.noticeVersion: not the current notice version');
    }
    limit('monitoring-snapshot', req, accountId, SNAPSHOT_WRITE_LIMITS);
    try {
      const snapshot = await snapshots.create(accountId, req.ip ?? 'unknown', input);
      sendOk(res, { snapshot }, { status: 202 });
    } catch (error) {
      if (!(error instanceof SnapshotDomainUsedError)) throw error;
      // The one refusal that carries data: when the domain was claimed, and nothing else.
      res.status(409).json({
        success: false,
        data: snapshotDomainUsedSchema.parse({ claimedAt: error.claimedAt.toISOString() }),
        error: { code: 'SNAPSHOT_DOMAIN_USED', message: error.message },
      });
    }
  });

  return router;
}
