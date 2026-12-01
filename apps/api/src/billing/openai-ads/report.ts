import type { PrismaClient } from '@prisma/client';

import type { BackgroundRuns } from '../../http/background-runs.ts';
import { describeError, type ApiLogger } from '../../http/logger.ts';
import type { FetchLike } from '../fetch-like.ts';
import { isPaidPlan } from '../plans.ts';
import type { OpenAiAdsConfigResult } from './config.ts';
import { orderCreatedEvent, sendOrderCreated } from './conversion.ts';
import { isWellFormedOppref } from './oppref.ts';

// Reports a confirmed purchase to OpenAI Ads, after the fact.
//
// It runs only once the Creem webhook has committed the purchase and answered,
// and only for a delivery that actually granted it — a redelivery of the same
// order is `deduplicated` and never gets here, so one order is one report.
// Nothing it does can reach back: it is detached work whose every failure ends
// in a log line, and the buyer's scan was queued before it started.
//
// The click id is claimed before it is sent: a compare-and-set clears the
// column, and only the caller whose clear took effect sends. That makes the
// report at most once even if two deliveries ever raced here, and it means the
// id is gone from our database whether OpenAI answered or not — there is no
// retry, so there is nothing left for it to be kept for.

export interface OpenAiAdsReportDeps {
  readonly prisma: PrismaClient;
  readonly config: OpenAiAdsConfigResult;
  readonly logger: ApiLogger;
  readonly runs: BackgroundRuns;
  /** Test seam for the OpenAI call. */
  readonly fetchImpl?: FetchLike;
}

/** What the Creem webhook calls for each purchase it confirmed; undefined when the feature is off. */
export type ReportPaidOrder = (purchaseId: string) => void;

export function createOpenAiAdsReporter(deps: OpenAiAdsReportDeps): ReportPaidOrder | undefined {
  if (deps.config.state !== 'configured') return undefined;
  const config = deps.config.config;
  return (purchaseId) => {
    deps.runs.start(
      async (signal) => {
        const order = await claimPaidOrder(deps.prisma, purchaseId);
        if (order === null) return;
        const result = await sendOrderCreated(
          {
            config,
            signal,
            ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
          },
          orderCreatedEvent(order, config.sourceUrl),
        );
        if (result.ok) {
          deps.logger.info('openai ads conversion sent', { reference: order.reference });
          return;
        }
        deps.logger.warn('openai ads conversion not sent', {
          reference: order.reference,
          status: result.status,
          reason: result.reason,
        });
      },
      (error) => {
        deps.logger.error(
          'openai ads conversion failed',
          { purchaseId, error: describeError(error) },
          error,
        );
      },
    );
  };
}

/**
 * The order behind a purchase, with its click id taken off the checkout row —
 * or null when there is nothing to report: no checkout, no click id, a click
 * id another caller already claimed, a test-mode order, or a row that does not
 * read as a paid order with a well-formed id.
 *
 * A Creem test-mode order is a rehearsal paid with a test card: reporting it
 * would credit an ad with revenue that never happened. Its click id is still
 * claimed and cleared, so it is not kept for a report that will never be sent.
 */
async function claimPaidOrder(prisma: PrismaClient, purchaseId: string) {
  const session = await prisma.checkoutSession.findUnique({
    where: { purchaseId },
    select: {
      id: true,
      reference: true,
      plan: true,
      liveMode: true,
      openaiOppref: true,
      purchase: { select: { createdAt: true } },
    },
  });
  if (session === null || session.openaiOppref === null || session.purchase === null) return null;
  // The value to send is the one just read; the statement only asks "is it
  // still there", so the click id never travels in a query of its own. The
  // column is written once, when the checkout opens, so whatever is still there
  // is that same value, and only the one caller whose clear took it sends.
  const claimed = await prisma.checkoutSession.updateMany({
    where: { id: session.id, openaiOppref: { not: null } },
    data: { openaiOppref: null },
  });
  if (claimed.count !== 1 || !session.liveMode) return null;
  if (!isPaidPlan(session.plan) || !isWellFormedOppref(session.openaiOppref)) return null;
  return {
    reference: session.reference,
    plan: session.plan,
    oppref: session.openaiOppref,
    paidAt: session.purchase.createdAt,
  };
}
