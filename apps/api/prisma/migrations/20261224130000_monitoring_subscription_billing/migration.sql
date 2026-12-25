-- Monitoring subscription billing: columns the Creem lifecycle needs on "Subscription".
--
-- Expand-only: nullable or defaulted columns on a table that package 2a created in
-- 20261224120000_monitoring_subscription, and one new table. Nothing existing is
-- changed, so the previous release (which does not know them) is unaffected.
--
--  * monthlyItemsTier / monthlyItemsExtraSiteUnits / monthlyItemsFrom: after a
--    mid-period upgrade or added add-on units, weekly answers and site/question
--    limits switch at once, but the per-service-month items (monthly-run budget,
--    grant scans, generation) follow the old tier until the next service month
--    (plan decision D-C17). Null means they already follow the current tier.
--  * addonCurrentPeriodEnd / addonSnapshotUpdatedAt: the Agency extra-site add-on
--    is a separate Creem subscription with its own period and its own ordering.
--  * endReason: why a subscription ended locally when it did not simply run out
--    (a duplicate, a refund, a dispute, a subscription Creem cannot return).
--  * pendingChangeAlertedAt / planChangeStartedAt / addonEndForDowngrade: the
--    downgrade window alert, the one-plan-change-at-a-time claim, and whether a
--    stored downgrade is what scheduled the add-on's end.
--  * "SubscriptionCancelRequest": a durable, retried cancellation at Creem
--    (decision D-C29). It has no foreign key to "Account" or "Subscription" on
--    purpose: a checkout paid after its account was deleted still has to be
--    cancelled and refunded. It holds Creem ids only, never a customer detail.
--  * addonPastDueSince: when the add-on went past due, so its units are dropped once the
--    grace window has run out.
--  * "DeletedCheckoutReference": SHA-256 of each checkout reference of an erased account
--    (decision D-C30), kept 30 days, so a payment that lands after the deletion is told
--    apart from a subscription this deployment never issued. No foreign key on purpose
--    and no personal data.
--
-- Rollback: the previous release ignores the table; the columns and the new
-- table are inert (nothing in the old release reads or writes them).

ALTER TABLE "Subscription"
  ADD COLUMN "monthlyItemsTier" TEXT,
  ADD COLUMN "monthlyItemsExtraSiteUnits" INTEGER,
  ADD COLUMN "monthlyItemsFrom" TIMESTAMP(3),
  ADD COLUMN "addonCurrentPeriodEnd" TIMESTAMP(3),
  ADD COLUMN "addonSnapshotUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "endReason" TEXT,
  ADD COLUMN "pendingChangeAlertedAt" TIMESTAMP(3),
  ADD COLUMN "planChangeStartedAt" TIMESTAMP(3),
  ADD COLUMN "addonEndForDowngrade" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "addonPastDueSince" TIMESTAMP(3);

CREATE TABLE "SubscriptionCancelRequest" (
  "id" TEXT NOT NULL,
  "providerSubscriptionId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "refundTransactionIdsJson" TEXT NOT NULL DEFAULT '[]',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "alertedAt" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "SubscriptionCancelRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionCancelRequest_providerSubscriptionId_key"
  ON "SubscriptionCancelRequest"("providerSubscriptionId");
CREATE INDEX "SubscriptionCancelRequest_status_createdAt_idx"
  ON "SubscriptionCancelRequest"("status", "createdAt");

CREATE TABLE "DeletedCheckoutReference" (
  "id" TEXT NOT NULL,
  "referenceHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DeletedCheckoutReference_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeletedCheckoutReference_referenceHash_key"
  ON "DeletedCheckoutReference"("referenceHash");
CREATE INDEX "DeletedCheckoutReference_createdAt_idx"
  ON "DeletedCheckoutReference"("createdAt");
