// The customer's subscription API: view, checkout, plan change, cancel and resume,
// extra sites, refund and the billing portal. Mounted by the monitoring router only
// while monitoring is on. Every route authenticates, acts on the signed-in
// account only (an id in a body or URL is never trusted), and validates its input.

import { Router, type Request, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  subscriptionCheckoutInputSchema,
  subscriptionExtraSitesInputSchema,
  subscriptionPlanChangeInputSchema,
} from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../auth/middleware.ts';
import {
  BRANDING_WRITE_IP_LIMIT,
  BRANDING_WRITE_LIMIT,
  BRANDING_WRITE_WINDOW_MS,
  RequestRateLimiter,
  accountAndIpRules,
} from '../auth/rate-limit.ts';
import { sendOk } from '../http/envelope.ts';
import { ApiError } from '../http/errors.ts';
import { parseInput } from '../http/validate.ts';
import { changeExtraSites } from './addon.ts';
import { resumeSubscription, scheduleCancellation } from './cancel.ts';
import { abandonOpenCheckout, createSubscriptionCheckout } from './checkout.ts';
import { loadKeepCandidates } from './keep-candidates.ts';
import { changePlan } from './plan-change.ts';
import { createPortalLink } from './portal.ts';
import { requestRefund } from './refunds.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { defaultSubscriptionRuntime } from './runtime-default.ts';
import { buildSubscriptionView } from './subscription-view.ts';

export interface SubscriptionsRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  /** Built from the environment when omitted. */
  readonly runtime?: SubscriptionRuntime | null;
  readonly requestRateLimiter?: RequestRateLimiter;
}

const DEFAULT_GRACE_DAYS = 7;

/** A subscription change costs a provider call: limited like the other account writes. */
const WRITE_LIMITS = {
  account: BRANDING_WRITE_LIMIT,
  ip: BRANDING_WRITE_IP_LIMIT,
  windowMs: BRANDING_WRITE_WINDOW_MS,
} as const;

type Handler = (req: Request, res: Response) => Promise<void>;

export function subscriptionsRouter(deps: SubscriptionsRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter();
  const runtimeOf = (): SubscriptionRuntime | null =>
    deps.runtime === undefined ? defaultSubscriptionRuntime(deps.prisma, deps.now) : deps.runtime;
  const requireRuntime = (): SubscriptionRuntime => {
    const runtime = runtimeOf();
    if (runtime === null) {
      throw new ApiError(
        503,
        'SUBSCRIPTION_NOT_AVAILABLE',
        'subscriptions are not available right now',
      );
    }
    return runtime;
  };
  const view = (accountId: string) =>
    buildSubscriptionView(
      deps.prisma,
      accountId,
      deps.now(),
      runtimeOf()?.config.graceDays ?? DEFAULT_GRACE_DAYS,
    );

  router.get('/monitoring/subscription', auth, async (_req, res) => {
    sendOk(res, await view(accountIdFrom(res)));
  });

  router.get('/monitoring/subscription/keep-candidates', auth, async (_req, res) => {
    sendOk(res, await loadKeepCandidates(deps.prisma, accountIdFrom(res)));
  });

  const write = (path: string, handler: Handler): void => {
    router.post(path, auth, async (req, res) => {
      limiter.assertAllowedAll(
        accountAndIpRules(
          'monitoring-subscription-write',
          accountIdFrom(res),
          req.ip ?? 'unknown',
          WRITE_LIMITS,
        ),
      );
      await handler(req, res);
    });
  };

  write('/monitoring/subscription/checkout', async (req, res) => {
    const input = parseInput(subscriptionCheckoutInputSchema, req.body);
    sendOk(res, await createSubscriptionCheckout(requireRuntime(), accountIdFrom(res), input), {
      status: 201,
    });
  });

  write('/monitoring/subscription/checkout/abandon', async (_req, res) => {
    const accountId = accountIdFrom(res);
    await abandonOpenCheckout(requireRuntime(), accountId);
    sendOk(res, await view(accountId));
  });

  write('/monitoring/subscription/plan', async (req, res) => {
    const accountId = accountIdFrom(res);
    const input = parseInput(subscriptionPlanChangeInputSchema, req.body);
    await changePlan(requireRuntime(), accountId, input);
    sendOk(res, await view(accountId));
  });

  write('/monitoring/subscription/cancel', async (_req, res) => {
    const accountId = accountIdFrom(res);
    await scheduleCancellation(requireRuntime(), accountId);
    sendOk(res, await view(accountId));
  });

  write('/monitoring/subscription/resume', async (_req, res) => {
    const accountId = accountIdFrom(res);
    const outcome = await resumeSubscription(requireRuntime(), accountId);
    const resumed = await view(accountId);
    sendOk(res, outcome.addonResumeFailed ? { ...resumed, addonResumeFailed: true } : resumed);
  });

  write('/monitoring/subscription/extra-sites', async (req, res) => {
    const accountId = accountIdFrom(res);
    const input = parseInput(subscriptionExtraSitesInputSchema, req.body);
    await changeExtraSites(requireRuntime(), accountId, input.units);
    sendOk(res, await view(accountId));
  });

  write('/monitoring/subscription/refund', async (_req, res) => {
    const accountId = accountIdFrom(res);
    await requestRefund(requireRuntime(), accountId);
    sendOk(res, await view(accountId));
  });

  write('/monitoring/subscription/portal', async (_req, res) => {
    sendOk(res, await createPortalLink(requireRuntime(), accountIdFrom(res)));
  });

  return router;
}
