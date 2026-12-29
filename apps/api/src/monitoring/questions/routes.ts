// The question set of a monitored site. Every route needs a session and is
// scoped to the account; a site or question of another account answers 404.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  applyTemplatesInputSchema,
  createQuestionInputSchema,
  generateQuestionsInputSchema,
  updateQuestionInputSchema,
} from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { requiredParam } from '../../http/params.ts';
import { parseInput } from '../../http/validate.ts';
import type { QuestionGenerationDeps } from './generate.ts';
import { createQuestionsService } from './service.ts';

export interface MonitoringQuestionsRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays?: number;
  /** False while the emergency stop is on: generation refuses. */
  readonly schedulerOn: boolean;
  readonly requestRateLimiter?: RequestRateLimiter;
  /** Provider and budget for AI generation; without them generation uses templates. */
  readonly generation?: QuestionGenerationDeps;
}

const DEFAULT_GRACE_DAYS = 7;
const TEN_MINUTES_MS = 10 * 60 * 1000;

/** Editing a set is many small writes in a row: toggling priorities, fixing wording. */
const EDIT_LIMITS = { account: 240, ip: 600, windowMs: TEN_MINUTES_MS } as const;
/** Generation reaches a paid provider; the monthly slots are the real limit, this stops hammering. */
const GENERATE_LIMITS = { account: 6, ip: 20, windowMs: TEN_MINUTES_MS } as const;

export function monitoringQuestionsRouter(deps: MonitoringQuestionsRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const questions = createQuestionsService({
    prisma: deps.prisma,
    now: deps.now,
    graceDays: deps.graceDays ?? DEFAULT_GRACE_DAYS,
    schedulerOn: deps.schedulerOn,
    ...(deps.generation === undefined ? {} : { generation: deps.generation }),
  });

  const base = '/monitoring/sites/:siteId/questions';

  router.get(base, auth, async (req, res) => {
    sendOk(
      res,
      await questions.list(accountIdFrom(res), requiredParam(req.params.siteId, 'siteId')),
    );
  });

  router.post(base, auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-question-edit', accountId, req.ip ?? 'unknown', EDIT_LIMITS),
    );
    const input = parseInput(createQuestionInputSchema, req.body);
    sendOk(
      res,
      await questions.add(accountId, requiredParam(req.params.siteId, 'siteId'), input.text),
      {
        status: 201,
      },
    );
  });

  router.post(`${base}/generate`, auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-question-generate',
        accountId,
        req.ip ?? 'unknown',
        GENERATE_LIMITS,
      ),
    );
    parseInput(generateQuestionsInputSchema, req.body ?? {});
    sendOk(res, await questions.generate(accountId, requiredParam(req.params.siteId, 'siteId')));
  });

  router.post(`${base}/templates`, auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-question-edit', accountId, req.ip ?? 'unknown', EDIT_LIMITS),
    );
    const input = parseInput(applyTemplatesInputSchema, req.body ?? {});
    sendOk(
      res,
      await questions.addTemplates(accountId, requiredParam(req.params.siteId, 'siteId'), input),
    );
  });

  router.patch(`${base}/:questionId`, auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules('monitoring-question-edit', accountId, req.ip ?? 'unknown', EDIT_LIMITS),
    );
    const input = parseInput(updateQuestionInputSchema, req.body);
    sendOk(
      res,
      await questions.update(
        accountId,
        requiredParam(req.params.siteId, 'siteId'),
        requiredParam(req.params.questionId, 'questionId'),
        input,
      ),
    );
  });

  return router;
}
