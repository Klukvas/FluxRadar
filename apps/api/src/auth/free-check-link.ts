import { httpsOriginSchema } from '@fluxradar/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { isFreeCheckAllowedOrigin } from '../billing/free-check-allowlist.ts';
import { renderFreeCheckLinkEmail } from '../email/free-check-link-email.ts';
import { createMailer } from '../email/mailer.ts';
import { sendOk } from '../http/envelope.ts';
import { conflict, rateLimited } from '../http/errors.ts';
import { parseInput } from '../http/validate.ts';
import { issueEmailToken } from './email-tokens.ts';
import {
  EMAIL_ACTION_WINDOW_MS,
  EMAIL_IP_ACTION_LIMIT,
  type RequestRateLimiter,
} from './rate-limit.ts';
import type { AuthRouterDeps } from './routes.ts';

const schema = z.object({
  email: z.email().max(254),
  site: httpsOriginSchema,
  language: z.enum(['en', 'uk', 'ru']),
});
const HOUR_MS = 60 * 60 * 1000;
const kind = 'free_check_link';

export function freeCheckLinkRouter(
  deps: AuthRouterDeps,
  limiter: RequestRateLimiter,
  origin: string,
): Router {
  const router = Router();
  router.post('/auth/free-check-link', async (req, res) => {
    const { email: rawEmail, site, language } = parseInput(schema, req.body);
    const email = rawEmail.toLowerCase();
    const ip = req.ip ?? 'unknown';
    limiter.assertAllowedAll([
      { key: `email-action:${ip}`, limit: EMAIL_IP_ACTION_LIMIT, windowMs: EMAIL_ACTION_WINDOW_MS },
      { key: `free-check-link:ip:${ip}`, limit: 5, windowMs: HOUR_MS },
    ]);
    if (
      !isFreeCheckAllowedOrigin(site, deps.freeCheckAllowedOrigins ?? new Set()) &&
      (await deps.prisma.freeCheckClaim.findUnique({ where: { origin: site } }))
    ) {
      throw conflict('FREE_CHECK_DOMAIN_USED', 'This domain has already used its free check.');
    }
    const configured = Number(process.env.FREE_CHECK_LINK_HOURLY_LIMIT ?? 30);
    const limit = Number.isSafeInteger(configured) && configured >= 0 ? configured : 30;
    const reservation = await deps.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fluxradar:free-check-link'))`;
      const now = deps.now();
      if (
        (await tx.emailNotification.count({
          where: { kind, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
        })) >= limit
      ) {
        deps.logger?.warn('free check link hourly limit reached', { limit });
        throw rateLimited('Too many free check requests. Please try again later.');
      }
      const account = await tx.account.upsert({
        where: { email },
        create: { email },
        update: { email },
        select: { id: true },
      });
      const recent = await tx.emailNotification.findMany({
        where: {
          kind,
          accountId: account.id,
          createdAt: { gt: new Date(now.getTime() - 24 * HOUR_MS) },
        },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { createdAt: true },
      });
      if (
        recent.length >= 3 ||
        (recent[0] && now.getTime() - recent[0].createdAt.getTime() < 60000)
      )
        return null;
      const eventKey = `free-check-link:${account.id}:${now.getTime()}`;
      await tx.emailNotification.create({
        data: { kind, eventKey, accountId: account.id, createdAt: now, status: 'reserved' },
      });
      return { accountId: account.id, now, eventKey };
    });
    sendOk(res, { status: 'accepted' }, { status: 202 });
    if (!reservation) return;
    const { accountId, now, eventKey } = reservation;
    async function deliver() {
      let code: string | null = null;
      try {
        const token = await issueEmailToken(deps.prisma, accountId, 'sign_in', now, 24 * HOUR_MS);
        const link = new URL('/', origin);
        link.search = new URLSearchParams({
          sign_in_token: token,
          free_check_site: site,
          lang: language,
        }).toString();
        const mailer = deps.mailer ?? createMailer();
        const result = await mailer.send({
          to: email,
          ...renderFreeCheckLinkEmail(link.href, site, language),
        });
        if (result.status !== 'sent') code = result.status;
      } catch {
        code = 'LINK_DELIVERY_FAILED';
      }
      if (code) deps.logger?.warn('free check link delivery failed', { eventKey, code });
      await deps.prisma.emailNotification.update({
        where: { eventKey },
        data: code ? { status: 'failed', lastError: code } : { status: 'sent', sentAt: deps.now() },
      });
    }
    void deliver().catch(() => {
      deps.logger?.warn('free check link status update failed', {
        eventKey,
        code: 'STATUS_UPDATE_FAILED',
      });
    });
  });
  return router;
}
