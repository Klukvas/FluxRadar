// Monitored sites: activate, pause, resume and remove the account's site profiles.
//
// Every query is scoped to the account (a foreign id answers 404, never 403:
// the existence of someone else's site is not revealed). Activation is checked
// against the site limit and the swap limit inside one transaction that first
// locks the subscription row, so two concurrent activations cannot both pass.

import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  MonitoredSiteView,
  MonitoringMarketLanguage,
  MonitoringSitesResponse,
  SubscriptionBillingPeriod,
} from '@fluxradar/contracts';

import { conflict, forbidden, notFound, validationError } from '../../http/errors.ts';
import {
  monitoringAccess,
  type MonitoringAccess,
  type AccessSubscription,
} from '../../subscriptions/access.ts';
import { monitoringTiers } from '../config.ts';
import { serviceMonthIndex } from '../service-month.ts';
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
const SUPPORTED_UI_LANGUAGES: readonly string[] = ['uk', 'en', 'ru'];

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
function resolveMarketLanguage(
  domain: string,
  requested: MonitoringMarketLanguage | undefined,
  profileLanguage: string | null,
): MonitoringMarketLanguage {
  if (requested === 'pl' && !domain.endsWith('.pl')) {
    throw validationError('Polish is offered only for .pl domains');
  }
  if (requested !== undefined) return requested;
  if (profileLanguage !== null && SUPPORTED_UI_LANGUAGES.includes(profileLanguage)) {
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

  async function activate(
    accountId: string,
    input: { siteProfileId: string; marketLanguage?: MonitoringMarketLanguage },
  ): Promise<MonitoredSiteView> {
    const now = deps.now();
    return prisma.$transaction(async (tx) => {
      const profile = await tx.siteProfile.findFirst({
        where: { id: input.siteProfileId, accountId },
      });
      if (profile === null) throw notFound('site profile not found');
      // Serialises concurrent activations of one account: the limits below are
      // counts, and a count is only a limit while nothing else can add to it.
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
      const subscription = await liveSubscription(tx, accountId);
      const access = accessOf(subscription, now);
      if (subscription === null || access.state === 'none') {
        throw forbidden(
          'MONITORING_NOT_AVAILABLE',
          'an active monitoring subscription is required',
        );
      }
      const existing = await tx.monitoredSite.findUnique({
        where: { accountId_siteProfileId: { accountId, siteProfileId: profile.id } },
      });
      if (existing !== null && existing.status === 'active') {
        throw conflict('SITE_ALREADY_MONITORED', 'this site is already monitored');
      }
      const window = activationWindow(subscription, now);
      const refusal = activationRefusal({
        siteLimit: access.siteLimit,
        activeSites: await countActiveSites(tx, accountId),
        activationsUsed: await countActivations(tx, window),
        activationsAllowed: activationsAllowed(
          access.siteLimit,
          monitoringTiers().siteActivationAllowance,
        ),
      });
      if (refusal === 'site-limit') {
        throw conflict('SITE_LIMIT_REACHED', 'the site limit of this plan is reached');
      }
      if (refusal === 'swap-limit') {
        throw conflict('SITE_SWAP_LIMIT_REACHED', 'too many sites were switched this period');
      }
      const marketLanguage =
        existing !== null && input.marketLanguage === undefined
          ? (existing.marketLanguage as MonitoringMarketLanguage)
          : resolveMarketLanguage(profile.domain, input.marketLanguage, profile.language);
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
          activatedAt: now,
        },
        include: { siteProfile: true },
      });
      await tx.siteActivation.create({
        data: { accountId, monitoredSiteId: site.id, activatedAt: now, ...window },
      });
      return toView(site);
    });
  }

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

  return { list, activate, pause, remove, pauseSurplus };
}

export type SitesService = ReturnType<typeof createSitesService>;
