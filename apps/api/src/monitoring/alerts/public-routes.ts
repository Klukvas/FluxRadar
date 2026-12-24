// The routes of the monitoring area that need no session and no flag: the one-click unsubscribe
// of RFC 8058 (D-C61 (a)). A person who opts out must stay opted out whether or not monitoring is
// switched on, so this router is mounted at the app root, outside `if (monitoring.enabled)`.
//
// It sits at the root, so nothing here may leak into other routes: the urlencoded parser and the
// limiter are attached to the route itself, never with `router.use`.
//
//  - POST changes state. It answers 200 for any well-formed token, known or not, so a token cannot
//    be probed, and it takes the mail client's form body as well as the web page's JSON.
//  - GET never changes state: it only redirects (303, relative) to the web page, so a link scanner
//    that opens the URL from an email unsubscribes nobody.

import express, { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import { unsubscribeBodySchema, unsubscribeQuerySchema } from '@fluxradar/contracts';

import type { RequestRateLimiter } from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { ApiError } from '../../http/errors.ts';
import type { ApiLogger } from '../../http/logger.ts';
import { parseInput } from '../../http/validate.ts';
import { unsubscribeByToken } from './settings.ts';

export interface MonitoringPublicRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly requestRateLimiter: RequestRateLimiter;
  readonly logger: ApiLogger;
}

export const UNSUBSCRIBE_PATH = '/monitoring/unsubscribe';
/** Per IP, for the POST and the GET together. */
export const UNSUBSCRIBE_LIMIT = { requests: 30, windowMs: 10 * 60 * 1000 } as const;
/** The form body of a one-click POST is one short pair; a bigger one is refused. */
const FORM_BODY_LIMIT = '1kb';

function pickString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** `token` and `kind` from the JSON body when it has them, else from the link's query. */
function unsubscribeInput(body: unknown, query: unknown): { token?: string; kind?: string } {
  const fromBody =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const fromQuery =
    typeof query === 'object' && query !== null ? (query as Record<string, unknown>) : {};
  const token = pickString(fromBody['token']) ?? pickString(fromQuery['token']);
  const kind = pickString(fromBody['kind']) ?? pickString(fromQuery['kind']);
  return {
    ...(token === undefined ? {} : { token }),
    ...(kind === undefined ? {} : { kind }),
  };
}

export function monitoringPublicRouter(deps: MonitoringPublicRouterDeps): Router {
  const router = Router();

  const limitByIp: RequestHandler = (req, _res, next) => {
    deps.requestRateLimiter.assertAllowed(
      `monitoring-unsubscribe:ip:${req.ip ?? 'unknown'}`,
      UNSUBSCRIBE_LIMIT.requests,
      UNSUBSCRIBE_LIMIT.windowMs,
    );
    next();
  };
  const parseForm = express.urlencoded({ extended: false, limit: FORM_BODY_LIMIT });
  // The parser's own errors carry a status (413 for a body over the limit); say it as the API does.
  const formBody: RequestHandler = (req, res, next) => {
    parseForm(req, res, (error?: unknown) => {
      if (error === undefined) return next();
      const status = (error as { status?: unknown }).status;
      if (status === 413)
        return next(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'request body is too large'));
      if (typeof status === 'number' && status >= 400 && status < 500) {
        return next(new ApiError(400, 'VALIDATION', 'request body could not be read'));
      }
      return next(error);
    });
  };

  router.post(UNSUBSCRIBE_PATH, limitByIp, formBody, async (req, res) => {
    const { token, kind } = parseInput(
      unsubscribeBodySchema,
      unsubscribeInput(req.body, req.query),
    );
    await unsubscribeByToken(deps.prisma, token, kind);
    res.setHeader('Cache-Control', 'no-store');
    sendOk(res, { unsubscribed: true, kind });
  });

  router.get(UNSUBSCRIBE_PATH, limitByIp, (req, res) => {
    const query = unsubscribeQuerySchema.safeParse(unsubscribeInput(undefined, req.query));
    const target = query.success
      ? `/unsubscribe?token=${encodeURIComponent(query.data.token)}&kind=${query.data.kind}`
      : '/unsubscribe';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(303, target);
  });

  return router;
}
