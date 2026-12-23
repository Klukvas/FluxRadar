// Changing the plan: up now, down at the end of the period.
//
// UPGRADE: sent to Creem at once with `proration-charge-immediately`. Weekly
// answers and the site and question limits switch immediately; the monthly items
// of the new tier start with the next service month (see subscription-sync.ts).
//
// DOWNGRADE: Creem has no scheduled plan change and its default would refund the
// unused time, so the downgrade is kept HERE with the customer's choice of what
// stays, and the downgrade sweep sends it with `proration-none` a day before the
// period ends. From that moment until the period ends the plan cannot be changed
// again, and a cancellation clears the pending downgrade.

import type { Subscription } from '@prisma/client';
import type {
  SubscriptionKeepChoice,
  SubscriptionPlanChangeInput,
  SubscriptionTier,
} from '@fluxradar/contracts';

import { conflict, validationError } from '../http/errors.ts';
import { monitoringTiers } from '../monitoring/config.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { liveSubscriptionOf } from './cancel.ts';
import { subscriptionProductId } from './creem-subscription-config.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { HOUR_MS, isUpgrade } from './subscription-state.ts';

export type PlanChangeResult = 'upgraded' | 'downgrade-scheduled' | 'downgrade-withdrawn';

function assertChangeable(row: Subscription, now: Date): void {
  if (row.status === 'scheduled_cancel') {
    throw conflict('RESUME_FIRST', 'resume the subscription before changing the plan');
  }
  if (row.status !== 'active') {
    throw conflict(
      'PLAN_CHANGE_UNAVAILABLE',
      'the plan can be changed once the subscription is paid and active',
    );
  }
  if (row.pendingChangeSentAt !== null && now.getTime() < row.currentPeriodEnd.getTime()) {
    throw conflict(
      'PLAN_CHANGE_LOCKED',
      'a plan change is already on its way; it takes effect at the end of the period',
    );
  }
}

/** The customer's choice must name only their own active sites and questions, and fit the new plan. */
async function validatedKeepChoice(
  runtime: SubscriptionRuntime,
  accountId: string,
  target: SubscriptionTier,
  keep: SubscriptionKeepChoice | undefined,
): Promise<SubscriptionKeepChoice | null> {
  const limits = monitoringTiers().tiers[target];
  const sites = await runtime.prisma.monitoredSite.findMany({
    where: { accountId, status: 'active' },
    select: { id: true },
  });
  const questions = await runtime.prisma.monitoredQuestion.findMany({
    where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
    select: { id: true },
  });
  const sitesSurplus = sites.length > limits.siteLimit;
  const questionsSurplus = questions.length > limits.questionLimit;
  if (!sitesSurplus && !questionsSurplus) return keep ?? null;
  if (keep === undefined) {
    throw validationError('choose which sites and questions stay active on the smaller plan');
  }
  const ownSites = new Set(sites.map((site) => site.id));
  const ownQuestions = new Set(questions.map((question) => question.id));
  if (
    !keep.siteIds.every((id) => ownSites.has(id)) ||
    !keep.questionIds.every((id) => ownQuestions.has(id))
  ) {
    throw validationError('the choice names a site or question that is not yours');
  }
  if (keep.siteIds.length > limits.siteLimit || keep.questionIds.length > limits.questionLimit) {
    throw validationError('the choice keeps more than the smaller plan allows');
  }
  return keep;
}

export async function changePlan(
  runtime: SubscriptionRuntime,
  accountId: string,
  input: SubscriptionPlanChangeInput,
): Promise<PlanChangeResult> {
  const now = runtime.now();
  const row = await liveSubscriptionOf(runtime, accountId);
  assertChangeable(row, now);

  if (input.tier === row.tier) {
    if (row.pendingTier === null) throw conflict('SAME_PLAN', 'this is already your plan');
    await runtime.prisma.subscription.updateMany({
      where: { id: row.id, pendingChangeSentAt: null },
      data: { pendingTier: null, pendingKeepJson: null, pendingChangeAt: null },
    });
    return 'downgrade-withdrawn';
  }
  const productId = subscriptionProductId(runtime.config, {
    kind: 'base',
    tier: input.tier,
    billingPeriod: row.billingPeriod as 'month' | 'year',
  });
  if (productId === null) {
    throw conflict('SUBSCRIPTION_NOT_AVAILABLE', 'this plan cannot be bought here yet');
  }

  if (isUpgrade(row.tier, input.tier)) {
    await runtime.client.upgrade({
      subscriptionId: row.providerSubscriptionId,
      productId,
      updateBehavior: 'proration-charge-immediately',
    });
    await runtime.prisma.subscription.update({
      where: { id: row.id },
      data: { pendingTier: null, pendingKeepJson: null, pendingChangeAt: null },
    });
    const outcome = await fetchAndApply(runtime, row.providerSubscriptionId, 'api-upgrade');
    if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
    return 'upgraded';
  }

  const keep = await validatedKeepChoice(runtime, accountId, input.tier, input.keep);
  const sendAt = new Date(
    row.currentPeriodEnd.getTime() - runtime.config.downgradeLeadHours * HOUR_MS,
  );
  const stored = await runtime.prisma.subscription.updateMany({
    where: { id: row.id, status: 'active', pendingChangeSentAt: null },
    data: {
      pendingTier: input.tier,
      pendingKeepJson: keep === null ? null : JSON.stringify(keep),
      pendingChangeAt: sendAt,
    },
  });
  if (stored.count !== 1)
    throw conflict('PLAN_CHANGE_LOCKED', 'the subscription changed; reload and try again');
  return 'downgrade-scheduled';
}
