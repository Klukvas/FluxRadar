// The internal free-access checkout: `/billing/internal-checkout`.
//
// It runs a paid plan without a payment, and only for a named internal account
// with a confirmed address — the FLUXRADAR_INTERNAL_FREE_EMAILS allowlist, which
// fails closed when unset (billing/internal-access.ts). Everyone else answers
// 402 and buys through the provider (billing-http/creem-routes.ts). There is no
// simulated payment here: nothing but a signed Creem order grants a purchase
// (D-229).

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { TARIFFS, scanScopeSchema, aiLanguageSchema } from '@fluxradar/contracts';
import type { AiProviderName } from '@fluxradar/ai';
import { z } from 'zod';

import { accountIdFrom, requireAuth } from '../auth/middleware.ts';
import { SESSION_COOKIE_NAME, findSessionAccount } from '../auth/sessions.ts';
import { hasInternalFreeAccess } from '../billing/internal-access.ts';
import { createInternalFreeScan } from '../billing/internal-checkout.ts';
import { aiConsentSchema } from '../billing/checkout-metadata.ts';
import { assertOptInProvidersAvailable } from '../billing/opt-in-consent.ts';
import { availableOptInAiProviders } from '../integrations/opt-in-ai-config.ts';
import { PAID_PLANS } from '../billing/plans.ts';
import { readCookie } from '../http/cookies.ts';
import { sendOk } from '../http/envelope.ts';
import { paymentRequired, unauthorized } from '../http/errors.ts';
import { parseInput } from '../http/validate.ts';
import { findOwnProfile } from '../profiles/routes.ts';
import type { EgressLocationMonitor } from '../integrations/crawl-egress-monitor.ts';
import { chosenOrSuggestedEgress, resolveLaunchEgressLocation } from '../scans/launch-egress.ts';
import { RequestRateLimiter, scanActionRules } from '../auth/rate-limit.ts';

const internalCheckoutInputSchema = z
  .object({
    siteProfileId: z.string().min(1),
    plan: z.enum(PAID_PLANS),
    scope: scanScopeSchema,
    aiConsent: aiConsentSchema.optional(),
    aiLanguage: aiLanguageSchema.optional(),
    expectedProfileConfigVersion: z.number().int().min(1).optional(),
  })
  .superRefine((input, ctx) => {
    const { urlLimit } = TARIFFS[input.plan];
    if (input.scope.maxPages !== undefined && input.scope.maxPages > urlLimit) {
      ctx.addIssue({
        code: 'custom',
        message: `maxPages exceeds the ${input.plan} plan limit of ${urlLimit} URLs`,
        path: ['scope', 'maxPages'],
      });
    }
  });

export interface InternalCheckoutRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly enqueueScan?: (scanId: string) => void;
  readonly internalFreeEmails: ReadonlySet<string>;
  readonly requestRateLimiter?: RequestRateLimiter;
  /** Checks the chosen egress location before a scan is created (D-228). */
  readonly egress: EgressLocationMonitor;
  /** Test seam; production reads GOOGLE_AI_API_KEY / PERPLEXITY_API_KEY. */
  readonly optInAiProviders?: readonly AiProviderName[];
}

export function internalCheckoutRouter(deps: InternalCheckoutRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const requestRateLimiter = deps.requestRateLimiter ?? new RequestRateLimiter();
  const optInAiProviders = deps.optInAiProviders ?? availableOptInAiProviders();

  router.post('/billing/internal-checkout', auth, async (req, res) => {
    const input = parseInput(internalCheckoutInputSchema, req.body);
    // No payment on this path, but the same promise: a scan that named an
    // unconfigured recipient would run every one of its requests into a closed
    // provider and report Partial. Say so instead.
    assertOptInProvidersAvailable(input.aiConsent, optInAiProviders);
    const accountId = accountIdFrom(res);
    requestRateLimiter.assertAllowedAll(
      scanActionRules('checkout', accountId, req.ip ?? 'unknown'),
    );
    // Session and account together, not the account alone: the session may have
    // ended since `auth` read it.
    const sessionToken = readCookie(req.headers.cookie, SESSION_COOKIE_NAME) ?? '';
    const account = await findSessionAccount(deps.prisma, sessionToken, deps.now());
    if (account === null) {
      throw unauthorized('session is invalid or expired');
    }
    // The one way in, and it does not depend on NODE_ENV: a named, confirmed
    // internal account. Everyone else pays the provider.
    if (!hasInternalFreeAccess(account, deps.internalFreeEmails)) {
      throw paymentRequired(
        'paid scans must be purchased through /billing/checkout-session; this route serves internal accounts only',
      );
    }
    const profile = await findOwnProfile(deps.prisma, accountId, input.siteProfileId);
    const egress = await resolveLaunchEgressLocation(
      deps.egress,
      await chosenOrSuggestedEgress(
        deps.egress,
        input.scope.egressLocation,
        profile,
        req.get('accept-language'),
      ),
    );
    const scan = await createInternalFreeScan({
      prisma: deps.prisma,
      accountId,
      siteProfileId: profile.id,
      plan: input.plan,
      scope: input.scope,
      egress,
      aiConsent: input.aiConsent,
      aiLanguage: input.aiLanguage,
      expectedProfileConfigVersion: input.expectedProfileConfigVersion,
      now: deps.now(),
    });
    // No purchase, entitlement or provider event exists for this scan, so the
    // response names none; `billing` says why.
    sendOk(res, { scanId: scan.id, plan: input.plan, billing: 'internal-free' }, { status: 201 });
    deps.enqueueScan?.(scan.id);
  });

  return router;
}
