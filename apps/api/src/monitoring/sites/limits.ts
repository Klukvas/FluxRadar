// How many sites an account may monitor, and how often it may swap them.
//
// Two limits, both read from the subscription row and the tier table:
//  * the SITE LIMIT: sites that are `active` at once;
//  * the SWAP LIMIT: activations per billing period (per service month for an
//    annual period, which is what keeps an agency that rotates clients usable
//    while stopping one site slot being used to scan an unbounded list of sites).
//
// A paused or removed site holds no slot, and its questions are not counted
// toward the question limit.

import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export type ActivationRefusal = 'site-limit' | 'swap-limit';

export interface ActivationLimits {
  readonly siteLimit: number;
  readonly activeSites: number;
  readonly activationsUsed: number;
  /** `siteLimit` plus the configured allowance. */
  readonly activationsAllowed: number;
  /** False for a site coming back within the service month it was already active in. */
  readonly countsAsSwap?: boolean;
}

export function activationsAllowed(siteLimit: number, siteActivationAllowance: number): number {
  return siteLimit + siteActivationAllowance;
}

/** The decision for one more activation; the site limit is checked first. */
export function activationRefusal(limits: ActivationLimits): ActivationRefusal | null {
  if (limits.activeSites >= limits.siteLimit) return 'site-limit';
  if (limits.countsAsSwap !== false && limits.activationsUsed >= limits.activationsAllowed) {
    return 'swap-limit';
  }
  return null;
}

export interface PausableSite {
  readonly id: string;
  readonly activatedAt: Date;
}

/**
 * Which active sites to pause when the limit drops below how many are active.
 * The customer's own choice (`keepIds`) is honoured first; the rest keep the
 * oldest activations. Returns the ids to pause.
 */
export function selectSitesToPause(
  activeSites: readonly PausableSite[],
  limit: number,
  keepIds: readonly string[] = [],
): readonly string[] {
  if (activeSites.length <= limit) return [];
  const keep = new Set(keepIds);
  const ranked = [...activeSites].sort((a, b) => {
    const aKept = keep.has(a.id) ? 0 : 1;
    const bKept = keep.has(b.id) ? 0 : 1;
    if (aKept !== bKept) return aKept - bKept;
    return a.activatedAt.getTime() - b.activatedAt.getTime() || a.id.localeCompare(b.id);
  });
  return ranked.slice(limit).map((site) => site.id);
}

export async function countActiveSites(db: Db, accountId: string): Promise<number> {
  return db.monitoredSite.count({ where: { accountId, status: 'active' } });
}

export async function countActivations(
  db: Db,
  window: {
    readonly subscriptionId: string;
    readonly billingPeriodStart: Date;
    readonly serviceMonth: number;
  },
): Promise<number> {
  return db.siteActivation.count({ where: window });
}

/**
 * Questions that count toward the limit: active questions of active sites. A
 * paused site keeps its questions and its history, but they cost nothing.
 */
export async function countCountedQuestions(db: Db, accountId: string): Promise<number> {
  return db.monitoredQuestion.count({
    where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
  });
}
