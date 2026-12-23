// AI providers for monitoring work.
//
// A monthly grant scan is an ordinary scan, but the money behind it is the
// subscription's, not a purchase's: every provider call it makes is reserved
// against the grant's budget before it is sent. This is where that guard is put
// on. A scan with no grant gets its provider back untouched, so the paid and
// free scan paths are exactly what they were.

import type { PrismaClient } from '@prisma/client';
import {
  FailClosedSpendLedger,
  withSpendGuard,
  type AiProvider,
  type SpendEstimator,
  type SpendGuardEvent,
  type SpendLedger,
} from '@fluxradar/ai';

import { createSpendEstimator } from './costs/request-bound.ts';

export interface GrantSpendDeps {
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly onEvent?: (event: SpendGuardEvent) => void;
}

/** Until the budgets package supplies the database ledger, a grant scan cannot spend. */
export function defaultGrantSpendDeps(): GrantSpendDeps {
  return { ledger: new FailClosedSpendLedger(), estimator: createSpendEstimator() };
}

/** Prices nothing: it only lets a request reach a ledger that refuses it. */
const REFUSED_ESTIMATOR: SpendEstimator = {
  boundMicroUsd: () => 1,
  actualMicroUsd: () => 0,
};

/**
 * The provider a scan must use. A scan with no monitoring link gets its provider
 * back untouched, and nothing monitoring-related is read or built for it.
 *
 * A scan that carries the grant marker is never untouched: with its grant it is
 * guarded by the grant's budget, and without one (the row is gone) every paid
 * call is refused. "No grant" must not read as "no limit".
 */
export async function guardGrantScanProvider(
  prisma: PrismaClient,
  inner: AiProvider,
  scanId: string,
  spend?: GrantSpendDeps,
): Promise<AiProvider> {
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    select: {
      monitoringGrantKey: true,
      monthlyScanGrant: { select: { id: true, accountId: true, subscriptionId: true } },
    },
  });
  if (scan === null) return inner;
  const grant = scan.monthlyScanGrant;
  if (grant === null) {
    if (scan.monitoringGrantKey === null) return inner;
    return withSpendGuard({
      inner,
      ledger: new FailClosedSpendLedger(),
      estimator: REFUSED_ESTIMATOR,
      scope: { kind: 'grant-scans' },
    });
  }
  const deps = spend ?? defaultGrantSpendDeps();
  return withSpendGuard({
    inner,
    ledger: deps.ledger,
    estimator: deps.estimator,
    scope: {
      kind: 'grant-scans',
      grantId: grant.id,
      accountId: grant.accountId,
      ...(grant.subscriptionId === null ? {} : { subscriptionId: grant.subscriptionId }),
    },
    ...(deps.onEvent === undefined ? {} : { onEvent: deps.onEvent }),
  });
}
