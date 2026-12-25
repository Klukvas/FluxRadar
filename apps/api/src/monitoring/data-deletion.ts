// Erasing an account's monitoring data.
//
// Every monitoring table cascades from the account, so the database would do
// this by itself; the explicit pass exists so that an erased account is never
// left to depend on a cascade somebody later changes, and so the order is
// stated once. It runs inside the caller's transaction.

import type { Prisma } from '@prisma/client';

import { writeDeletionTombstones } from '../subscriptions/deletion-tombstones.ts';

export async function deleteMonitoringData(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<void> {
  const own = { where: { accountId } } as const;
  // Before the checkouts and subscriptions below go: what a late Creem event needs to be
  // recognised outlives the account (see subscriptions/deletion-tombstones.ts).
  await writeDeletionTombstones(tx, accountId);
  await tx.telegramNotification.deleteMany(own);
  await tx.telegramLink.deleteMany(own);
  await tx.actionDraft.deleteMany(own);
  await tx.actionItem.deleteMany(own);
  await tx.alert.deleteMany(own);
  await tx.visibilityAnswer.deleteMany(own);
  await tx.extractionCache.deleteMany(own);
  await tx.monitoringJob.deleteMany(own);
  await tx.monthlyScanGrant.deleteMany(own);
  // Sites take their questions, runs, results and health records with them.
  await tx.monitoredSite.deleteMany(own);
  await tx.siteActivation.deleteMany(own);
  await tx.monitoringBudget.deleteMany(own);
  await tx.monitoringConsent.deleteMany(own);
  await tx.monitoringSettings.deleteMany(own);
  await tx.subscriptionCheckout.deleteMany(own);
  await tx.subscription.deleteMany(own);
  await tx.visibilitySnapshot.deleteMany(own);
  await tx.visibilitySnapshotAccountClaim.deleteMany(own);
}
