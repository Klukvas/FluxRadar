// The product-wide daily ceiling on Free-check AI previews.
//
// A Free check costs its owner nothing, and every new account with a new origin
// gets one, so the bound that holds is one for the whole product. One slot pays
// for one preview (its question and the check of the answer). The launch run
// reserves it in front of the question (free-geo.ts), the late run inside the
// transaction that starts its provider step (late-free-preview-state.ts).

import type { Prisma, PrismaClient } from '@prisma/client';

import {
  isProductLimitReached,
  reserveAiCall,
  reserveProductCall,
  utcDay,
} from '../ai-budget/daily-usage.ts';
import { readDailyLimit } from '../ai-budget/limit-env.ts';
import type { WorkerDeps } from './deps.ts';

export const FREE_GEO_PREVIEW_DAILY_LIMIT_ENV = 'FREE_GEO_PREVIEW_PRODUCT_DAILY_LIMIT';
export const DEFAULT_FREE_GEO_PREVIEW_DAILY_LIMIT = 100;

/** Previews the whole product may ask per UTC day; 0 turns the AI part off. */
export function readFreeGeoPreviewDailyLimit(env: NodeJS.ProcessEnv = process.env): number {
  return readDailyLimit(
    env,
    FREE_GEO_PREVIEW_DAILY_LIMIT_ENV,
    DEFAULT_FREE_GEO_PREVIEW_DAILY_LIMIT,
  );
}

type BudgetDeps = Pick<WorkerDeps, 'prisma' | 'logger' | 'now' | 'freeGeoPreviewDailyLimit'>;

function todaysSlot(deps: BudgetDeps) {
  return {
    feature: 'free-geo-preview',
    now: deps.now?.() ?? new Date(),
    limit: deps.freeGeoPreviewDailyLimit ?? DEFAULT_FREE_GEO_PREVIEW_DAILY_LIMIT,
  } as const;
}

// Keyed by the database the counter lives in, so one process warns once.
const warnedDayByDatabase = new WeakMap<PrismaClient, string>();

/** An `info` line per refused preview, and one warning per UTC day. */
export function logFreeGeoRefusal(deps: BudgetDeps, scanId: string): void {
  const day = utcDay(deps.now?.() ?? new Date());
  deps.logger.info('free AI preview limited', { scanId, day });
  if (warnedDayByDatabase.get(deps.prisma) === day) return;
  warnedDayByDatabase.set(deps.prisma, day);
  deps.logger.warn('free AI preview product ceiling reached', { day });
}

/** Takes the slot for a launch run's preview. False: the ceiling is spent. */
export async function reserveFreeGeoPreview(deps: BudgetDeps, scanId: string): Promise<boolean> {
  const { feature, now, limit } = todaysSlot(deps);
  const reservation = await reserveAiCall(deps.prisma, {
    feature,
    accountId: null,
    now,
    limits: { account: null, product: limit },
  });
  if (reservation.kind === 'reserved') return true;
  logFreeGeoRefusal(deps, scanId);
  return false;
}

/** The late run's reservation, for the transaction that starts its provider step. */
export function freeGeoPreviewSlot(
  deps: BudgetDeps,
): (tx: Prisma.TransactionClient) => Promise<boolean> {
  return (tx) => reserveProductCall(tx, todaysSlot(deps));
}

/** Lets a late run stop before it reads the homepage for an answer it cannot ask. */
export function isFreeGeoPreviewCapReached(deps: BudgetDeps): Promise<boolean> {
  return isProductLimitReached(deps.prisma, todaysSlot(deps));
}
