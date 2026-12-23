-- Monitoring subscription billing: columns the Creem lifecycle needs on "Subscription".
--
-- Expand-only: five nullable columns on a table that package 2a created in
-- 20261224120000_monitoring_subscription. Nothing existing is changed, so the
-- previous release (which does not know the table) is unaffected.
--
--  * monthlyItemsTier / monthlyItemsExtraSiteUnits / monthlyItemsFrom: after a
--    mid-period upgrade or added add-on units, weekly answers and site/question
--    limits switch at once, but the per-service-month items (monthly-run budget,
--    grant scans, generation) follow the old tier until the next service month
--    (plan decision D-C17). Null means they already follow the current tier.
--  * addonCurrentPeriodEnd / addonSnapshotUpdatedAt: the Agency extra-site add-on
--    is a separate Creem subscription with its own period and its own ordering.
--
-- Rollback: the previous release ignores the table; the columns are inert.

ALTER TABLE "Subscription"
  ADD COLUMN "monthlyItemsTier" TEXT,
  ADD COLUMN "monthlyItemsExtraSiteUnits" INTEGER,
  ADD COLUMN "monthlyItemsFrom" TIMESTAMP(3),
  ADD COLUMN "addonCurrentPeriodEnd" TIMESTAMP(3),
  ADD COLUMN "addonSnapshotUpdatedAt" TIMESTAMP(3);
