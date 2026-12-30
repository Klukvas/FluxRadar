-- Additive: one new table holding the daily counters for paid AI calls. No
-- existing table changes and there is nothing to backfill. The release before
-- this one does not know the table, so a rollback leaves it in place and unused.

-- CreateTable
CREATE TABLE "AiDailyUsage" (
    "feature" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiDailyUsage_pkey" PRIMARY KEY ("feature","subject","day")
);

-- CreateIndex
CREATE INDEX "AiDailyUsage_day_idx" ON "AiDailyUsage"("day");

