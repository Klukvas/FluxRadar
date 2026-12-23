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

export async function guardGrantScanProvider(
  prisma: PrismaClient,
  inner: AiProvider,
  scanId: string,
  spend: GrantSpendDeps = defaultGrantSpendDeps(),
): Promise<AiProvider> {
  const grant = await prisma.monthlyScanGrant.findFirst({
    where: { scanId },
    select: { id: true, accountId: true, subscriptionId: true },
  });
  if (grant === null) return inner;
  return withSpendGuard({
    inner,
    ledger: spend.ledger,
    estimator: spend.estimator,
    scope: {
      kind: 'grant-scans',
      grantId: grant.id,
      accountId: grant.accountId,
      ...(grant.subscriptionId === null ? {} : { subscriptionId: grant.subscriptionId }),
    },
    ...(spend.onEvent === undefined ? {} : { onEvent: spend.onEvent }),
  });
}
