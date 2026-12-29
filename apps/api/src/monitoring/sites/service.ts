// Monitored sites: activate, pause, resume and remove the account's site profiles.
//
// Every query is scoped to the account (a foreign id answers 404, never 403:
// the existence of someone else's site is not revealed). Activation is checked
// against the site limit and the swap limit inside one transaction that first
// locks the account row (FOR UPDATE), so two concurrent activations of one
// account cannot both pass. Resuming a site that was already active in this
// service month is not a swap: the swap limit counts sites newly switched on.

import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  MonitoredSiteView,
  MonitoringMarketLanguage,
  MonitoringSitesResponse,
  SubscriptionBillingPeriod,
} from '@fluxradar/contracts';

import { conflict, forbidden, notFound, validationError } from '../../http/errors.ts';
import {
  allowsMonthlyWork,
  monitoringAccess,
  type MonitoringAccess,
  type AccessSubscription,
} from '../../subscriptions/access.ts';
import { monitoringTiers } from '../config.ts';
import { fitQuestionsToLimits } from '../questions/resume.ts';
import { serviceMonthIndex, serviceMonthStart } from '../service-month.ts';
import {
  activationRefusal,
  activationsAllowed,
  countActivations,
  countActiveSites,
  selectSitesToPause,
} from './limits.ts';

export interface SitesServiceDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
}

const DEFAULT_MARKET_LANGUAGE: MonitoringMarketLanguage = 'en';
/** Russian is never a default (it is an option the customer picks); Polish only on request for .pl. */
const DEFAULT_ELIGIBLE_LANGUAGES: readonly string[] = ['uk', 'en'];

/** A site that was just switched on, and how many of its questions had to be left off. */
export type SwitchedOnSite = MonitoredSiteView & { readonly questionsLeftOff: number };

type SubscriptionRow = AccessSubscription & {
  readonly id: string;
  readonly billingPeriod: string;
};

type SiteRow = Prisma.MonitoredSiteGetPayload<{ include: { siteProfile: true } }>;

function toView(row: SiteRow): MonitoredSiteView {
  return {
    id: row.id,
    siteProfileId: row.siteProfileId,
    name: row.siteProfile.name,
    domain: row.domain,
    status: row.status as MonitoredSiteView['status'],
    pausedReason: row.pausedReason as MonitoredSiteView['pausedReason'],
    marketLanguage: row.marketLanguage as MonitoringMarketLanguage,
    activatedAt: row.activatedAt.toISOString(),
    pausedAt: row.pausedAt === null ? null : row.pausedAt.toISOString(),
  };
}

/** The subscription that counts: the account's one live subscription, if any. */
async function liveSubscription(
  db: Prisma.TransactionClient | PrismaClient,
  accountId: string,
): Promise<SubscriptionRow | null> {
  return db.subscription.findFirst({
    where: { accountId, accountActiveKey: accountId },
    select: {
      id: true,
      status: true,
      tier: true,
      billingPeriod: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      pastDueSince: true,
      siteLimit: true,
      questionLimit: true,
    },
  });
}

function activationWindow(subscription: SubscriptionRow, now: Date) {
  return {
    subscriptionId: subscription.id,
    billingPeriodStart: subscription.currentPeriodStart,
    serviceMonth: serviceMonthIndex(
      subscription.billingPeriod as SubscriptionBillingPeriod,
      subscription.currentPeriodStart,
      now,
    ),
  };
}

/** `.pl` domains may be asked in Polish; nothing else may. Russian is never a default. */
export function resolveMarketLanguage(
  domain: string,
  requested: MonitoringMarketLanguage | undefined,
  profileLanguage: string | null,
): MonitoringMarketLanguage {
  if (requested === 'pl' && !domain.endsWith('.pl')) {
    throw validationError('Polish is offered only for .pl domains');
  }
  if (requested !== undefined) return requested;
  if (profileLanguage !== null && DEFAULT_ELIGIBLE_LANGUAGES.includes(profileLanguage)) {
    return profileLanguage as MonitoringMarketLanguage;
  }
  return DEFAULT_MARKET_LANGUAGE;
}

export function createSitesService(deps: SitesServiceDeps) {
  const { prisma } = deps;
  const accessOptions = { graceDays: deps.graceDays };

  function accessOf(subscription: SubscriptionRow | null, now: Date): MonitoringAccess {
    return monitoringAccess(subscription, now, accessOptions);
  }

  async function list(accountId: string): Promise<MonitoringSitesResponse> {
    const now = deps.now();
    const subscription = await liveSubscription(prisma, accountId);
    const access = accessOf(subscription, now);
    const rows = await prisma.monitoredSite.findMany({
      where: { accountId, status: { in: ['active', 'paused'] } },
      include: { siteProfile: true },
      orderBy: [{ activatedAt: 'asc' }, { id: 'asc' }],
    });
    const sites = rows.map(toView);
    if (subscription === null || access.state === 'none') {
      return {
        access: {
          state: 'none',
          reason: access.state === 'none' ? access.reason : null,
          accessEndsAt: null,
        },
        limits: null,
        sites,
      };
    }
    const tiers = monitoringTiers();
    const tierConfig = tiers.tiers[access.tier];
    return {
      access: {
        state: access.state,
        reason: null,
        accessEndsAt: access.accessEndsAt.toISOString(),
      },
      limits: {
        tier: access.tier,
        siteLimit: access.siteLimit,
        activeSites: rows.filter((row) => row.status === 'active').length,
        activationsUsed: await countActivations(prisma, activationWindow(subscription, now)),
        activationsAllowed: activationsAllowed(access.siteLimit, tiers.siteActivationAllowance),
        questionLimit: access.questionLimit,
        competitorLimit: tierConfig.competitorLimit,
      },
      sites,
    };
  }

  type ActivationTarget =
    | {
        readonly kind: 'profile';
        readonly siteProfileId: string;
        readonly marketLanguage?: MonitoringMarketLanguage;
      }
    | { readonly kind: 'site'; readonly siteId: string };

  /**
   * Switches a site on: a new one, or a paused or removed one coming back. One
   * transaction, with the account locked, decides everything.
   */
  async function switchOn(accountId: string, target: ActivationTarget): Promise<SwitchedOnSite> {
    const now = deps.now();
    return prisma.$transaction(async (tx) => {
      // Serialises concurrent activations of one account: the limits below are
      // counts, and a count is only a limit while nothing else can add to it.
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
      const { profile, existing } = await resolveTarget(tx, accountId, target);
      const subscription = await liveSubscription(tx, accountId);
      const access = accessOf(subscription, now);
      if (subscription === null || access.state === 'none') {
        throw forbidden(
          'MONITORING_NOT_AVAILABLE',
          'an active monitoring subscription is required',
        );
      }
      if (!allowsMonthlyWork(access)) {
        // A site switched on during grace would get its monthly scan and
        // rotation the moment payment lands; it waits for the payment instead.
        throw conflict(
          'MONITORING_IN_GRACE',
          'the last payment did not go through; sites can be switched on again once it is paid',
        );
      }
      if (existing !== null && existing.status === 'active') {
        if (target.kind === 'site') return { ...toView(existing), questionsLeftOff: 0 };
        throw conflict('SITE_ALREADY_MONITORED', 'this site is already monitored');
      }
      const window = activationWindow(subscription, now);
      const isRepeat = existing !== null && (await wasActiveInWindow(tx, existing, window));
      const refusal = activationRefusal({
        siteLimit: access.siteLimit,
        activeSites: await countActiveSites(tx, accountId),
        activationsUsed: await countActivations(tx, window),
        activationsAllowed: activationsAllowed(
          access.siteLimit,
          monitoringTiers().siteActivationAllowance,
        ),
        // The same site coming back within its own service month is not a swap.
        countsAsSwap: !isRepeat,
      });
      if (refusal === 'site-limit') {
        throw conflict('SITE_LIMIT_REACHED', 'the site limit of this plan is reached');
      }
      if (refusal === 'swap-limit') {
        throw conflict('SITE_SWAP_LIMIT_REACHED', 'too many sites were switched this period');
      }
      const tierConfig = monitoringTiers().tiers[access.tier];
      const requested = target.kind === 'profile' ? target.marketLanguage : undefined;
      const marketLanguage =
        existing !== null && requested === undefined
          ? (existing.marketLanguage as MonitoringMarketLanguage)
          : resolveMarketLanguage(profile.domain, requested, profile.language);
      const site = await tx.monitoredSite.upsert({
        where: { accountId_siteProfileId: { accountId, siteProfileId: profile.id } },
        create: {
          accountId,
          subscriptionId: subscription.id,
          siteProfileId: profile.id,
          domain: profile.domain,
          status: 'active',
          marketLanguage,
          activatedAt: now,
        },
        update: {
          subscriptionId: subscription.id,
          domain: profile.domain,
          status: 'active',
          pausedReason: null,
          pausedAt: null,
          removedAt: null,
          marketLanguage,
          // A returning site keeps its place in the "oldest activation stays" order.
          ...(isRepeat ? {} : { activatedAt: now }),
        },
        include: { siteProfile: true },
      });
      if (!isRepeat) {
        await tx.siteActivation.create({
          data: { accountId, monitoredSiteId: site.id, activatedAt: now, ...window },
        });
      }
      // Switching a site on never fails for its questions: whatever does not fit
      // the account's limits stays in the set, paused, and the customer is told.
      const questionsLeftOff =
        existing === null
          ? 0
          : await fitQuestionsToLimits(tx, accountId, site.id, {
              questionLimit: access.questionLimit,
              priorityLimit: tierConfig.weeklyQuestions,
            });
      return { ...toView(site), questionsLeftOff };
    });
  }

  async function resolveTarget(
    tx: Prisma.TransactionClient,
    accountId: string,
    target: ActivationTarget,
  ): Promise<{
    profile: { id: string; domain: string; language: string | null };
    existing: SiteRow | null;
  }> {
    if (target.kind === 'site') {
      const row = await tx.monitoredSite.findFirst({
        where: { id: target.siteId, accountId },
        include: { siteProfile: true },
      });
      if (row === null || row.status === 'removed') throw notFound('monitored site not found');
      return { profile: row.siteProfile, existing: row };
    }
    const profile = await tx.siteProfile.findFirst({
      where: { id: target.siteProfileId, accountId },
    });
    if (profile === null) throw notFound('site profile not found');
    const existing = await tx.monitoredSite.findUnique({
      where: { accountId_siteProfileId: { accountId, siteProfileId: profile.id } },
      include: { siteProfile: true },
    });
    return { profile, existing };
  }

  /**
   * Whether the site was active at some point in the service month `window` names:
   * it was activated in it, or it was switched off in it (so it was on before).
   */
  async function wasActiveInWindow(
    tx: Prisma.TransactionClient,
    site: SiteRow,
    window: ReturnType<typeof activationWindow>,
  ): Promise<boolean> {
    const windowStart = serviceMonthStart(window.billingPeriodStart, window.serviceMonth);
    if (site.pausedAt !== null && site.pausedAt.getTime() >= windowStart.getTime()) return true;
    return (await tx.siteActivation.count({ where: { monitoredSiteId: site.id, ...window } })) > 0;
  }

  const activate = (
    accountId: string,
    input: { siteProfileId: string; marketLanguage?: MonitoringMarketLanguage },
  ): Promise<SwitchedOnSite> =>
    switchOn(accountId, {
      kind: 'profile',
      siteProfileId: input.siteProfileId,
      ...(input.marketLanguage === undefined ? {} : { marketLanguage: input.marketLanguage }),
    });

  const resume = (accountId: string, siteId: string): Promise<SwitchedOnSite> =>
    switchOn(accountId, { kind: 'site', siteId });

  async function findOwnSite(accountId: string, siteId: string): Promise<SiteRow> {
    const row = await prisma.monitoredSite.findFirst({
      where: { id: siteId, accountId },
      include: { siteProfile: true },
    });
    if (row === null || row.status === 'removed') throw notFound('monitored site not found');
    return row;
  }

  async function pause(accountId: string, siteId: string): Promise<MonitoredSiteView> {
    const row = await findOwnSite(accountId, siteId);
    if (row.status === 'paused') return toView(row);
    const updated = await prisma.monitoredSite.update({
      where: { id: row.id },
      data: { status: 'paused', pausedReason: 'user', pausedAt: deps.now() },
      include: { siteProfile: true },
    });
    return toView(updated);
  }

  async function remove(accountId: string, siteId: string): Promise<void> {
    const row = await findOwnSite(accountId, siteId);
    await prisma.monitoredSite.update({
      where: { id: row.id },
      data: { status: 'removed', removedAt: deps.now(), pausedAt: row.pausedAt ?? deps.now() },
    });
  }

  /**
   * Pauses the surplus when a lower limit takes effect (a downgrade, a refund).
   * `keepIds` is the customer's own choice; the rest keep the oldest activations.
   */
  async function pauseSurplus(
    accountId: string,
    limit: number,
    reason: 'downgrade' | 'unpaid' | 'ended' | 'refunded',
    keepIds: readonly string[] = [],
  ): Promise<readonly string[]> {
    const active = await prisma.monitoredSite.findMany({
      where: { accountId, status: 'active' },
      select: { id: true, activatedAt: true },
    });
    const toPause = selectSitesToPause(active, limit, keepIds);
    if (toPause.length === 0) return [];
    await prisma.monitoredSite.updateMany({
      where: { accountId, id: { in: [...toPause] } },
      data: { status: 'paused', pausedReason: reason, pausedAt: deps.now() },
    });
    return toPause;
  }

  return { list, activate, resume, pause, remove, pauseSurplus };
}

export type SitesService = ReturnType<typeof createSitesService>;
