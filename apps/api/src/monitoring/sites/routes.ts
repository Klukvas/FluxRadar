import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { activateMonitoredSiteInputSchema } from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import {
  BRANDING_WRITE_IP_LIMIT,
  BRANDING_WRITE_LIMIT,
  BRANDING_WRITE_WINDOW_MS,
  RequestRateLimiter,
  accountAndIpRules,
} from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { requiredParam } from '../../http/params.ts';
import { parseInput } from '../../http/validate.ts';
import { createSitesService } from './service.ts';

export interface SitesRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
  readonly requestRateLimiter?: RequestRateLimiter;
}

/** Changing which sites are monitored has the same cost profile as saving a brand. */
const WRITE_LIMITS = {
  account: BRANDING_WRITE_LIMIT,
  ip: BRANDING_WRITE_IP_LIMIT,
  windowMs: BRANDING_WRITE_WINDOW_MS,
} as const;

export function monitoringSitesRouter(deps: SitesRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const sites = createSitesService(deps);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter();

  router.get('/monitoring/sites', auth, async (_req, res) => {
    sendOk(res, await sites.list(accountIdFrom(res)));
  });

  router.post('/monitoring/sites', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-site-write', accountId, req.ip ?? 'unknown', WRITE_LIMITS),
    );
    const input = parseInput(activateMonitoredSiteInputSchema, req.body);
    sendOk(res, await sites.activate(accountId, input), { status: 201 });
  });

  router.post('/monitoring/sites/:siteId/pause', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-site-write', accountId, req.ip ?? 'unknown', WRITE_LIMITS),
    );
    sendOk(res, await sites.pause(accountId, requiredParam(req.params.siteId, 'siteId')));
  });

  router.post('/monitoring/sites/:siteId/resume', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-site-write', accountId, req.ip ?? 'unknown', WRITE_LIMITS),
    );
    sendOk(res, await sites.resume(accountId, requiredParam(req.params.siteId, 'siteId')));
  });

  router.delete('/monitoring/sites/:siteId', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-site-write', accountId, req.ip ?? 'unknown', WRITE_LIMITS),
    );
    await sites.remove(accountId, requiredParam(req.params.siteId, 'siteId'));
    sendOk(res, { removed: true });
  });

  return router;
}
