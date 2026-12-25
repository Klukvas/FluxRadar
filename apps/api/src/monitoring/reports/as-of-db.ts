// A read-only view of the database as it stood at a month's end, for the dashboard service
// (D-C65 (a)): the monthly report's numbers come from `createDashboardService` with its clock at
// the month's end, and from nothing else.
//
// The clock alone is not enough. The dashboard also reads a few things that are only stored as
// they are now, and each of them would let a later change move a past month's numbers:
//   * runs: a later month's monthly run, or a weekly run scheduled after the month's end;
//   * consent: a consent given or narrowed after the month's end;
//   * the subscription: a later tier change, or an ended subscription, changes which engines are
//     "in the plan" and whether the site counts as being run;
//   * the site: a pause after the month's end.
// So those four reads are answered as of the month: runs scheduled by its end, the newest consent
// accepted by its end, the subscription with the tier the month was opened with, and the site as
// active when its pause came later. Everything else reads through unchanged.
//
// On those four models only the reads pinned here are allowed; any other read throws. A future
// dashboard read of runs, consent, the subscription or the site would otherwise slip past the pin
// unseen, so it fails the report's pin test until it is pinned here too.
//
// Raw SQL is not pinned: `$queryRaw` (the dashboard's three result reads) passes straight through,
// because its text cannot be rewritten safely. Each of them is keyed by run ids taken from the
// pinned runs, so it can only read rows of runs this view already allowed. A new raw read must be
// reviewed by hand against this list; the report's pin test cannot see it.
//
// Writing is refused outright: a report never changes what it reports on (`$executeRaw` and
// `$transaction` included).

import type { Prisma, PrismaClient } from '@prisma/client';
import type { SubscriptionBillingPeriod, SubscriptionTier } from '@fluxradar/contracts';

export interface AsOfMonth {
  /** The month's last included instant. */
  readonly end: Date;
  readonly start: Date;
  /** The next service month's start: the frozen subscription's period ends there. */
  readonly nextStart: Date;
  readonly subscriptionId: string;
  readonly billingPeriod: SubscriptionBillingPeriod;
  readonly tier: SubscriptionTier;
}

const WRITE_METHOD =
  /^(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)$/;
const WRITE_CLIENT_METHOD = /^\$(executeRaw|executeRawUnsafe|transaction|runCommandRaw)$/;

function refuse(name: string): never {
  throw new Error(`the monthly report reads the database only; ${name} was refused`);
}

type Where = Record<string, unknown> | undefined;

function andWhere(where: Where, extra: Record<string, unknown>): Record<string, unknown> {
  return where === undefined ? extra : { AND: [where, extra] };
}

function withWhere<Args extends { where?: unknown }>(
  args: Args | undefined,
  extra: Record<string, unknown>,
): Args {
  return { ...(args ?? ({} as Args)), where: andWhere(args?.where as Where, extra) };
}

type PinnedReads = Readonly<Record<string, (args: never) => Promise<unknown>>>;

/** A model delegate whose write methods throw; every read passes through. */
function readOnlyDelegate(delegate: object, name: string): object {
  return new Proxy(delegate, {
    get(target, property) {
      if (typeof property !== 'string') return Reflect.get(target, property) as unknown;
      if (WRITE_METHOD.test(property)) return () => refuse(`${name}.${property}`);
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/** A pinned model's delegate: only the reads given here answer; every other method throws. */
function pinnedDelegate(delegate: object, name: string, pinned: PinnedReads): object {
  return new Proxy(delegate, {
    get(target, property) {
      if (typeof property !== 'string') return Reflect.get(target, property) as unknown;
      if (WRITE_METHOD.test(property)) return () => refuse(`${name}.${property}`);
      const read = pinned[property];
      if (read !== undefined) return read;
      const value: unknown = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      return () => {
        throw new Error(
          `${name}.${property} is not pinned to the month's end; pin it in as-of-db.ts`,
        );
      };
    },
  });
}

/** The frozen subscription row, in the shape `liveSubscription` selects. */
function subscriptionAsOf(month: AsOfMonth) {
  return {
    id: month.subscriptionId,
    status: 'active',
    tier: month.tier,
    billingPeriod: month.billingPeriod,
    currentPeriodStart: month.start,
    currentPeriodEnd: month.nextStart,
    pastDueSince: null,
    // Limits are usage, which a report never shows.
    siteLimit: 0,
    questionLimit: 0,
  };
}

/**
 * A site paused after the month's end was active in it.
 *
 * The site keeps only its latest `pausedAt`, not a pause history, so this knows nothing about
 * earlier pauses: a site paused at the month's end, resumed and paused again later reads as
 * active, and a site paused at the month's end and active now reads as active too. Only a pause
 * that is still in place and began after the month's end is undone.
 */
function siteAsOf<Site extends { status: string; pausedAt: Date | null } | null>(
  site: Site,
  end: Date,
): Site {
  if (site === null || site.status !== 'paused') return site;
  if (site.pausedAt === null || site.pausedAt.getTime() <= end.getTime()) return site;
  return { ...site, status: 'active', pausedReason: null, pausedAt: null };
}

export function asOfMonthReader(prisma: PrismaClient, month: AsOfMonth): PrismaClient {
  const byEnd = { scheduledFor: { lte: month.end } };
  const models: Readonly<Record<string, object>> = {
    visibilityRun: pinnedDelegate(prisma.visibilityRun, 'visibilityRun', {
      findMany: (args: Prisma.VisibilityRunFindManyArgs) =>
        prisma.visibilityRun.findMany(withWhere(args, byEnd)),
      findFirst: (args: Prisma.VisibilityRunFindFirstArgs) =>
        prisma.visibilityRun.findFirst(withWhere(args, byEnd)),
    }),
    monitoringConsent: pinnedDelegate(prisma.monitoringConsent, 'monitoringConsent', {
      findFirst: (args: Prisma.MonitoringConsentFindFirstArgs) =>
        prisma.monitoringConsent.findFirst(withWhere(args, { acceptedAt: { lte: month.end } })),
    }),
    subscription: pinnedDelegate(prisma.subscription, 'subscription', {
      findFirst: () => Promise.resolve(subscriptionAsOf(month)),
    }),
    monitoredSite: pinnedDelegate(prisma.monitoredSite, 'monitoredSite', {
      findFirst: async (args: Prisma.MonitoredSiteFindFirstArgs) =>
        siteAsOf(await prisma.monitoredSite.findFirst(args), month.end),
      // Only the dashboard's usage counts sites, and a report drops usage before it renders.
      count: () => Promise.resolve(0),
    }),
  };
  return new Proxy(prisma, {
    get(target, property) {
      if (typeof property !== 'string') return Reflect.get(target, property) as unknown;
      if (WRITE_CLIENT_METHOD.test(property)) return () => refuse(property);
      const model = models[property];
      if (model !== undefined) return model;
      const value: unknown = Reflect.get(target, property);
      if (typeof value === 'function') {
        return (value as (...a: unknown[]) => unknown).bind(target);
      }
      if (typeof value === 'object' && value !== null && !property.startsWith('$')) {
        return readOnlyDelegate(value, property);
      }
      return value;
    },
  });
}
