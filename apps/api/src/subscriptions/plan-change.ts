// Changing the plan: up now, down at the end of the period.
//
// UPGRADE: sent to Creem at once with `proration-charge-immediately`. Weekly
// answers and the site and question limits switch immediately; the monthly items
// of the new tier start with the next service month (see subscription-sync.ts).
//
// DOWNGRADE: Creem has no scheduled plan change and its default would refund the
// unused time, so the downgrade is kept HERE with the customer's choice of what
// stays, and the downgrade sweep sends it with `proration-none` from 72 hours before
// the period ends. From that moment until the period ends the plan cannot be changed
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
import { EXTRA_SITE_TIER, downgradeSendAt, isUpgrade } from './subscription-state.ts';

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

/** A plan change that has been "being sent" this long is treated as abandoned (the process died mid-call). */
const PLAN_CHANGE_CLAIM_TTL_MS = 60_000;

export async function changePlan(
  runtime: SubscriptionRuntime,
  accountId: string,
  input: SubscriptionPlanChangeInput,
): Promise<PlanChangeResult> {
  const now = runtime.now();
  const row = await liveSubscriptionOf(runtime, accountId);
  assertChangeable(row, now);

  if (input.tier === row.tier) return withdrawDowngrade(runtime, row);
  const productId = subscriptionProductId(runtime.config, {
    kind: 'base',
    tier: input.tier,
    billingPeriod: row.billingPeriod as 'month' | 'year',
  });
  if (productId === null) {
    throw conflict('SUBSCRIPTION_NOT_AVAILABLE', 'this plan cannot be bought here yet');
  }
  if (isUpgrade(row.tier, input.tier)) return upgradePlan(runtime, row, productId, now);
  return storeDowngrade(runtime, row, input);
}

async function withdrawDowngrade(
  runtime: SubscriptionRuntime,
  row: Subscription,
): Promise<PlanChangeResult> {
  if (row.pendingTier === null) throw conflict('SAME_PLAN', 'this is already your plan');
  // The add-on's end was only there because of the downgrade: bring it back first, so a
  // failed call leaves the downgrade stored rather than half withdrawn.
  const restoresAddon = row.addonEndForDowngrade && row.addonProviderSubscriptionId !== null;
  if (restoresAddon) await runtime.client.resume(row.addonProviderSubscriptionId as string);
  const withdrawn = await runtime.prisma.subscription.updateMany({
    where: { id: row.id, pendingChangeSentAt: null },
    data: {
      pendingTier: null,
      pendingKeepJson: null,
      pendingChangeAt: null,
      pendingChangeAlertedAt: null,
      ...(restoresAddon ? { pendingExtraSiteUnits: null, addonEndForDowngrade: false } : {}),
    },
  });
  if (withdrawn.count !== 1) {
    if (restoresAddon)
      await runtime.client.cancel(row.addonProviderSubscriptionId as string, 'scheduled');
    throw conflict('PLAN_CHANGE_LOCKED', 'the subscription changed; reload and try again');
  }
  if (restoresAddon)
    await applyAndRun(
      runtime,
      row.addonProviderSubscriptionId as string,
      'api-downgrade-withdrawn',
    );
  return 'downgrade-withdrawn';
}

/**
 * One upgrade at a time per subscription, and none that Creem already shows done: a second
 * click or tab finds the claim taken (or the product already changed) instead of charging
 * the proration twice. The new tier is adopted only from the snapshot Creem then returns.
 */
async function upgradePlan(
  runtime: SubscriptionRuntime,
  row: Subscription,
  productId: string,
  now: Date,
): Promise<PlanChangeResult> {
  const claimed = await runtime.prisma.subscription.updateMany({
    where: {
      id: row.id,
      status: 'active',
      OR: [
        { planChangeStartedAt: null },
        { planChangeStartedAt: { lt: new Date(now.getTime() - PLAN_CHANGE_CLAIM_TTL_MS) } },
      ],
    },
    data: { planChangeStartedAt: now },
  });
  if (claimed.count !== 1) {
    throw conflict(
      'PLAN_CHANGE_IN_PROGRESS',
      'a plan change is already being processed; wait a moment',
    );
  }
  try {
    const current = await runtime.client.getSubscription(row.providerSubscriptionId);
    if (current?.productId !== productId) {
      await runtime.client.upgrade({
        subscriptionId: row.providerSubscriptionId,
        productId,
        updateBehavior: 'proration-charge-immediately',
      });
    }
    await applyAndRun(runtime, row.providerSubscriptionId, 'api-upgrade');
  } finally {
    await runtime.prisma.subscription.updateMany({
      where: { id: row.id },
      data: { planChangeStartedAt: null },
    });
  }
  return 'upgraded';
}

async function applyAndRun(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  trigger: string,
): Promise<void> {
  const outcome = await fetchAndApply(runtime, providerSubscriptionId, trigger);
  if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
}

async function storeDowngrade(
  runtime: SubscriptionRuntime,
  row: Subscription,
  input: SubscriptionPlanChangeInput,
): Promise<PlanChangeResult> {
  const keep = await validatedKeepChoice(runtime, row.accountId, input.tier, input.keep);
  const sendAt = downgradeSendAt(row.currentPeriodEnd, runtime.config.downgradeLeadHours);
  // Below Agency there are no extra sites: the add-on is scheduled to end with the downgrade.
  const addonId = row.addonProviderSubscriptionId;
  const endsAddon =
    row.tier === EXTRA_SITE_TIER &&
    input.tier !== EXTRA_SITE_TIER &&
    addonId !== null &&
    row.addonStatus === 'active';
  const stored = await runtime.prisma.subscription.updateMany({
    where: { id: row.id, status: 'active', pendingChangeSentAt: null },
    data: {
      pendingTier: input.tier,
      pendingKeepJson: keep === null ? null : JSON.stringify(keep),
      pendingChangeAt: sendAt,
      pendingChangeAlertedAt: null,
      ...(endsAddon ? { pendingExtraSiteUnits: 0, addonEndForDowngrade: true } : {}),
    },
  });
  if (stored.count !== 1)
    throw conflict('PLAN_CHANGE_LOCKED', 'the subscription changed; reload and try again');
  if (endsAddon) {
    try {
      await runtime.client.cancel(addonId, 'scheduled');
    } catch (error) {
      await runtime.prisma.subscription.updateMany({
        where: { id: row.id },
        data: {
          pendingTier: null,
          pendingKeepJson: null,
          pendingChangeAt: null,
          pendingExtraSiteUnits: null,
          addonEndForDowngrade: false,
        },
      });
      throw error;
    }
    await applyAndRun(runtime, addonId, 'api-downgrade-addon-end');
  }
  return 'downgrade-scheduled';
}
