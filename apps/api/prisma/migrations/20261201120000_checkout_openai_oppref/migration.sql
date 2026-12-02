-- Additive: one nullable column on CheckoutSession. No rows to backfill —
-- existing sessions simply carry no OpenAI Ads click id, which is exactly what
-- a checkout without one looks like. The release before this one never reads
-- or writes the column, so a rollback leaves it in place and harmless; the
-- retention sweep of this release clears whatever value outlives its purpose.
ALTER TABLE "CheckoutSession" ADD COLUMN "openaiOppref" TEXT;
