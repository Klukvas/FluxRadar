// The monthly work of one subscription: the rotation run and the full-scan grant
// of each site, per service month.
//
// What a month includes is frozen when it is opened (period-budgets.ts): the tier
// and the site limit of that moment. Everything here reads those terms, never the
// subscription's current tier, which is how an upgrade or an add-on bought on day
// 30 of 31 changes nothing until the next service month. The unique keys
// (site + cadence + period, site + period) make pausing and resuming unable to
// create a second run or grant for the same month, and grant slots (below) make
// swapping sites, or deleting a profile, unable to create more of them.
//
// A grant slot is a marker row (`grant-slot:<subscription>:<month>:<n>`), not a
// count of grant rows: grant rows cascade away with their site, markers cascade
// only with the account, so a deleted site never frees its slot. The sites that
// were active when the month opened own the first slots in order; a site that
// arrives later may take a slot nobody was promised (a second site switched on a
// day after the first), never one that is reserved.

import { randomUUID } from 'node:crypto';

import type { MonitoredSite, PrismaClient, Subscription } from '@prisma/client';

import type { MonitoringTiersConfig } from '../config.ts';
import { enqueueJob, type MonitoringJobKind } from '../queue/job-store.ts';
import {
  currentServiceMonthSlice,
  grantBudgetFor,
  previousServiceMonthSlice,
  type ServiceMonthSlice,
} from './billing-periods.ts';
import { monthlySlotFor } from './periods.ts';
import { billingPeriodOf, openServiceMonth, type OpenServiceMonth } from './period-budgets.ts';

export interface MonthlyWorkDeps {
  readonly prisma: PrismaClient;
  readonly now: Date;
  readonly tiers: MonitoringTiersConfig;
  readonly kinds: ReadonlySet<MonitoringJobKind>;
}

export interface MonthlyWorkResult {
  readonly monthlyRunsCreated: number;
  readonly grantsCreated: number;
}

interface MonthlyTarget {
  readonly slice: ServiceMonthSlice;
  readonly scheduledFor: Date;
}

/**
 * The newest service month whose slot for this site has been reached: the
 * current one, or, when its slot is still ahead, the previous one (a month a
 * restart missed). A site is never given a month it was not yet part of.
 */
function monthlyTarget(
  site: MonitoredSite,
  current: ServiceMonthSlice,
  previous: ServiceMonthSlice | null,
  now: Date,
): MonthlyTarget | null {
  const reached = (slice: ServiceMonthSlice): Date | null => {
    if (site.activatedAt.getTime() >= slice.end.getTime()) return null;
    const slot = monthlySlotFor(site.id, slice.start, slice.end);
    const effective = new Date(Math.max(slot.getTime(), site.activatedAt.getTime()));
    return effective.getTime() <= now.getTime() ? effective : null;
  };
  const currentSlot = reached(current);
  if (currentSlot !== null) return { slice: current, scheduledFor: currentSlot };
  if (previous === null) return null;
  const previousSlot = reached(previous);
  return previousSlot === null ? null : { slice: previous, scheduledFor: previousSlot };
}

async function createMonthlyRun(
  deps: MonthlyWorkDeps,
  subscription: Subscription,
  site: MonitoredSite,
  target: MonthlyTarget,
): Promise<boolean> {
  const id = randomUUID();
  return deps.prisma.$transaction(async (tx) => {
    const { count } = await tx.visibilityRun.createMany({
      data: [
        {
          id,
          monitoredSiteId: site.id,
          accountId: subscription.accountId,
          subscriptionId: subscription.id,
          cadence: 'monthly',
          periodKey: target.slice.key,
          billingPeriodStart: subscription.currentPeriodStart,
          scheduledFor: target.scheduledFor,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return false;
    await enqueueJob(tx, {
      kind: 'visibility-run',
      dedupKey: `visibility-run:${site.id}:monthly:${target.slice.key}`,
      accountId: subscription.accountId,
      monitoredSiteId: site.id,
      refId: id,
      payload: { cadence: 'monthly', periodKey: target.slice.key },
      notBefore: target.scheduledFor,
    });
    return true;
  });
}

export const GRANT_SLOT_JOB_KIND = 'grant-slot';

function slotPrefix(subscription: Subscription, target: MonthlyTarget): string {
  return `${GRANT_SLOT_JOB_KIND}:${subscription.id}:${target.slice.key}:`;
}

/** The slot indexes a site may try, in order: its reserved one, or the unpromised ones. */
function candidateSlots(site: MonitoredSite, terms: OpenServiceMonth): number[] {
  const reserved = terms.memberSiteIds.indexOf(site.id);
  if (reserved >= 0) return [reserved];
  const unpromised = [];
  for (let slot = terms.memberSiteIds.length; slot < terms.siteLimit; slot += 1) {
    unpromised.push(slot);
  }
  return unpromised;
}

async function createGrant(
  deps: MonthlyWorkDeps,
  subscription: Subscription,
  site: MonitoredSite,
  target: MonthlyTarget,
  terms: OpenServiceMonth,
): Promise<boolean> {
  const { tiers } = deps;
  const slots = candidateSlots(site, terms);
  if (slots.length === 0) return false;
  const prefix = slotPrefix(subscription, target);
  const id = randomUUID();
  return deps.prisma.$transaction(async (tx) => {
    // The grant's money was added when the month opened; this only decides who
    // may spend it, and takes the slot in the same transaction as the grant.
    // Slots below the tier's own site limit carry its budgets, the rest the extra-site ones.
    const existing = await tx.monthlyScanGrant.count({
      where: { monitoredSiteId: site.id, periodKey: target.slice.key },
    });
    if (existing > 0) return false;
    let slot: number | null = null;
    for (const candidate of slots) {
      const claimed = await tx.monitoringJob.createMany({
        data: [
          {
            kind: GRANT_SLOT_JOB_KIND,
            dedupKey: `${prefix}${candidate}`,
            accountId: subscription.accountId,
            status: 'done',
            statusReason: 'marker',
            payloadJson: JSON.stringify({ siteId: site.id }),
            notBefore: deps.now,
          },
        ],
        skipDuplicates: true,
      });
      if (claimed.count === 1) {
        slot = candidate;
        break;
      }
    }
    if (slot === null) return false;
    await tx.monthlyScanGrant.create({
      data: {
        id,
        accountId: subscription.accountId,
        subscriptionId: subscription.id,
        monitoredSiteId: site.id,
        periodKey: target.slice.key,
        billingPeriodStart: subscription.currentPeriodStart,
        plan: tiers.tiers[terms.tier].scanPlan,
        budgetMicroUsd: BigInt(grantBudgetFor(tiers, terms.tier, slot)),
        aiRequestLimit: tiers.grantScan.aiRequestLimit,
        whiteLabel: terms.tier === 'Agency',
      },
    });
    await enqueueJob(tx, {
      kind: 'monthly-scan',
      dedupKey: `monthly-scan:${site.id}:${target.slice.key}`,
      accountId: subscription.accountId,
      monitoredSiteId: site.id,
      refId: id,
      payload: { periodKey: target.slice.key },
      notBefore: target.scheduledFor,
    });
    return true;
  });
}

/** `sites` are the account's active sites, oldest activation first. */
export async function scheduleMonthlyWork(
  deps: MonthlyWorkDeps,
  subscription: Subscription,
  sites: readonly MonitoredSite[],
): Promise<MonthlyWorkResult> {
  const period = billingPeriodOf(subscription);
  const current = currentServiceMonthSlice(period, deps.now);
  const previous = previousServiceMonthSlice(period, current);
  let monthlyRunsCreated = 0;
  let grantsCreated = 0;
  // The month is opened by the first tick that sees it, not by the first site
  // whose slot comes round: a change made before the slots must not be part of it.
  await openServiceMonth(deps.prisma, subscription, current, deps.tiers, deps.now);
  for (const site of sites) {
    const target = monthlyTarget(site, current, previous, deps.now);
    if (target === null) continue;
    const terms = await openServiceMonth(
      deps.prisma,
      subscription,
      target.slice,
      deps.tiers,
      deps.now,
    );
    const tier = deps.tiers.tiers[terms.tier];
    if (deps.kinds.has('visibility-run') && tier.monthlyRunBoundMicroUsd > 0) {
      if (await createMonthlyRun(deps, subscription, site, target)) monthlyRunsCreated += 1;
    }
    if (deps.kinds.has('monthly-scan')) {
      if (await createGrant(deps, subscription, site, target, terms)) grantsCreated += 1;
    }
  }
  return { monthlyRunsCreated, grantsCreated };
}
