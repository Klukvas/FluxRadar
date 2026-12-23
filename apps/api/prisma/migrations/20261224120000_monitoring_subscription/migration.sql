-- AI visibility monitoring subscription (package 2a): expand-only.
--
-- New tables and indexes, plus one nullable column on "Scan"
-- (monitoringGrantKey, the marker of a monitoring grant scan). No existing
-- column is changed, renamed or dropped. Every foreign key to an existing table
-- (Account, SiteProfile, Scan) cascades, or sets NULL where the row must outlive
-- its parent, so the previous release - which has never heard of these tables -
-- can still delete an account, a profile or a scan with new rows present.
--
-- The CHECK constraints at the end are not in schema.prisma (Prisma cannot
-- express them): money columns of the spend ledgers may never go negative, so a
-- settlement bug cannot turn a budget into a credit.
--
-- Rollback leftovers (what a rolled-back release does not know):
--   * Grant scans (a Scan with no Purchase, linked from MonthlyScanGrant) look
--     like internal free scans to the previous release: they stay readable and
--     retryable, so the paid-access gate for them reopens until the next deploy.
--   * The previous release's retention purges Basic scans after 30 days,
--     including Basic grant scans (this release keeps them 365 days).
--   * The previous release's guest purge can delete a guest account that holds a
--     Subscription row (this release keeps accounts with a subscription), and
--     its profile deletion cascades to MonitoredSite rows (this release refuses
--     to delete a monitored profile).
--   * The previous release's account deletion erases the Subscription row
--     (cascade) without cancelling it at the payment provider, so the card keeps
--     being charged; this release refuses to delete an account that holds a live
--     subscription.
--   * The previous release's Action Plan treats grant scans as free scans (no
--     purchase to check), so it can be generated for them; it is bounded only by
--     that release's own per-plan caps, not by the grant budget.
--   * Subscription webhooks received while rolled back are stored as `ignored`;
--     reconciliation recovers them after the next deploy.
--   * Monitoring rows stay in place and are ignored until the next deploy.

-- AlterTable
ALTER TABLE "Scan" ADD COLUMN "monitoringGrantKey" TEXT;

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerSubscriptionId" TEXT NOT NULL,
    "providerCustomerId" TEXT NOT NULL,
    "customerEmailHash" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "billingPeriod" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "canceledAt" TIMESTAMP(3),
    "pastDueSince" TIMESTAMP(3),
    "pendingTier" TEXT,
    "pendingKeepJson" TEXT,
    "pendingChangeAt" TIMESTAMP(3),
    "pendingChangeSentAt" TIMESTAMP(3),
    "extraSiteUnits" INTEGER NOT NULL DEFAULT 0,
    "pendingExtraSiteUnits" INTEGER,
    "addonProviderSubscriptionId" TEXT,
    "addonStatus" TEXT,
    "siteLimit" INTEGER NOT NULL,
    "questionLimit" INTEGER NOT NULL,
    "snapshotUpdatedAt" TIMESTAMP(3),
    "liveMode" BOOLEAN NOT NULL DEFAULT true,
    "firstPaidAt" TIMESTAMP(3),
    "accountActiveKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionCheckout" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "billingPeriod" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "units" INTEGER NOT NULL DEFAULT 1,
    "productId" TEXT NOT NULL,
    "liveMode" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'created',
    "statusReason" TEXT,
    "clientKey" TEXT,
    "requestHash" TEXT,
    "checkoutUrl" TEXT,
    "providerSessionId" TEXT,
    "consentProvidersJson" TEXT NOT NULL,
    "consentNoticeVersion" TEXT NOT NULL,
    "renewalTermsVersion" TEXT NOT NULL,
    "expressStartConsentAt" TIMESTAMP(3) NOT NULL,
    "subscriptionId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionPayment" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerTransactionId" TEXT NOT NULL,
    "providerOrderId" TEXT,
    "kind" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "fxCurrency" TEXT,
    "fxAmountPaid" INTEGER,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "refundedCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionRefundRequest" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "paymentIdsJson" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "providerRefundIdsJson" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionRefundRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringConsent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "providersJson" TEXT NOT NULL,
    "noticeVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringSettings" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "notificationLanguage" TEXT NOT NULL DEFAULT 'en',
    "digestEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailAlertsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "telegramAlertsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "unsubscribeToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoredSite" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "siteProfileId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "pausedReason" TEXT,
    "marketLanguage" TEXT NOT NULL,
    "activatedAt" TIMESTAMP(3) NOT NULL,
    "pausedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoredSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteActivation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "billingPeriodStart" TIMESTAMP(3) NOT NULL,
    "serviceMonth" INTEGER NOT NULL,
    "activatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteActivation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoredQuestion" (
    "id" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "normalizedHash" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "templateKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "isPriority" BOOLEAN NOT NULL DEFAULT false,
    "priorityRank" INTEGER NOT NULL DEFAULT 0,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoredQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringJob" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "accountId" TEXT,
    "monitoredSiteId" TEXT,
    "refId" TEXT,
    "payloadJson" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "statusReason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisibilityRun" (
    "id" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "cadence" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "billingPeriodStart" TIMESTAMP(3) NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "statusReason" TEXT,
    "plannedAnswers" INTEGER NOT NULL DEFAULT 0,
    "completedAnswers" INTEGER NOT NULL DEFAULT 0,
    "extraRequestsUsed" INTEGER NOT NULL DEFAULT 0,
    "extraRequestsCap" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "modelIdsJson" TEXT NOT NULL DEFAULT '{}',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VisibilityRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisibilityAnswer" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "webSearch" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL,
    "rawText" TEXT,
    "answerHash" TEXT NOT NULL,
    "citationsJson" TEXT,
    "citationCount" INTEGER NOT NULL DEFAULT 0,
    "brandMentioned" BOOLEAN,
    "position" INTEGER,
    "positionKind" TEXT,
    "competitorsJson" TEXT,
    "competitorCount" INTEGER NOT NULL DEFAULT 0,
    "sourceDomainsJson" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "reasoningTokens" INTEGER NOT NULL DEFAULT 0,
    "searchUnits" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisibilityAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisibilityResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "cadence" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "mentioned" BOOLEAN,
    "position" INTEGER,
    "confirmation" TEXT NOT NULL,
    "chosenAnswerId" TEXT,
    "modelId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisibilityResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExtractionCache" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "answerHash" TEXT NOT NULL,
    "extractorVersion" TEXT NOT NULL,
    "resultJson" TEXT,
    "modelId" TEXT NOT NULL,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExtractionCache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringBudget" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "billingPeriodStart" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "capMicroUsd" BIGINT NOT NULL,
    "committedMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "boundViolationAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonitoringBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceBudgetDay" (
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "capMicroUsd" BIGINT NOT NULL,
    "committedMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "ownerAlertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceBudgetDay_pkey" PRIMARY KEY ("day","kind")
);

-- CreateTable
CREATE TABLE "MonthlyScanGrant" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "monitoredSiteId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "billingPeriodStart" TIMESTAMP(3) NOT NULL,
    "plan" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'granted',
    "scanId" TEXT,
    "budgetMicroUsd" BIGINT NOT NULL,
    "committedMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "aiRequestLimit" INTEGER NOT NULL,
    "whiteLabel" BOOLEAN NOT NULL DEFAULT false,
    "voidReason" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyScanGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthRun" (
    "id" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "pagesChecked" INTEGER NOT NULL DEFAULT 0,
    "summaryJson" TEXT NOT NULL DEFAULT '{}',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HealthRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthFinding" (
    "id" TEXT NOT NULL,
    "healthRunId" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ruleId" TEXT,
    "url" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HealthFinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "monitoredSiteId" TEXT,
    "kind" TEXT NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL DEFAULT '{}',
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramLink" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "linkCodeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "chatId" TEXT,
    "telegramUsername" TEXT,
    "linkedAt" TIMESTAMP(3),
    "unlinkedAt" TIMESTAMP(3),
    "unlinkedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramNotification" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "telegramLinkId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionItem" (
    "id" TEXT NOT NULL,
    "monitoredSiteId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "titleKey" TEXT NOT NULL,
    "paramsJson" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'open',
    "doneAt" TIMESTAMP(3),
    "baselineJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionDraft" (
    "id" TEXT NOT NULL,
    "actionItemId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "contentText" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActionDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisibilitySnapshot" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "questionsJson" TEXT,
    "resultsJson" TEXT,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "ipHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisibilitySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisibilitySnapshotAccountClaim" (
    "accountId" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisibilitySnapshotAccountClaim_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "VisibilitySnapshotClaim" (
    "domain" TEXT NOT NULL,
    "snapshotId" TEXT,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisibilitySnapshotClaim_pkey" PRIMARY KEY ("domain")
);

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_providerSubscriptionId_key" ON "Subscription"("providerSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_addonProviderSubscriptionId_key" ON "Subscription"("addonProviderSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_accountActiveKey_key" ON "Subscription"("accountActiveKey");

-- CreateIndex
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");

-- CreateIndex
CREATE INDEX "Subscription_pendingChangeAt_idx" ON "Subscription"("pendingChangeAt");

-- CreateIndex
CREATE INDEX "Subscription_providerCustomerId_idx" ON "Subscription"("providerCustomerId");

-- CreateIndex
CREATE INDEX "Subscription_accountId_idx" ON "Subscription"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionCheckout_reference_key" ON "SubscriptionCheckout"("reference");

-- CreateIndex
CREATE INDEX "SubscriptionCheckout_accountId_status_idx" ON "SubscriptionCheckout"("accountId", "status");

-- CreateIndex
CREATE INDEX "SubscriptionCheckout_subscriptionId_idx" ON "SubscriptionCheckout"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionCheckout_accountId_clientKey_key" ON "SubscriptionCheckout"("accountId", "clientKey");

-- CreateIndex
CREATE INDEX "SubscriptionPayment_subscriptionId_paidAt_idx" ON "SubscriptionPayment"("subscriptionId", "paidAt");

-- CreateIndex
CREATE INDEX "SubscriptionPayment_providerOrderId_idx" ON "SubscriptionPayment"("providerOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPayment_provider_providerTransactionId_key" ON "SubscriptionPayment"("provider", "providerTransactionId");

-- CreateIndex
CREATE INDEX "SubscriptionRefundRequest_status_idx" ON "SubscriptionRefundRequest"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionRefundRequest_subscriptionId_kind_key" ON "SubscriptionRefundRequest"("subscriptionId", "kind");

-- CreateIndex
CREATE INDEX "MonitoringConsent_accountId_acceptedAt_idx" ON "MonitoringConsent"("accountId", "acceptedAt");

-- CreateIndex
CREATE INDEX "MonitoringConsent_subscriptionId_idx" ON "MonitoringConsent"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringSettings_accountId_key" ON "MonitoringSettings"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringSettings_unsubscribeToken_key" ON "MonitoringSettings"("unsubscribeToken");

-- CreateIndex
CREATE INDEX "MonitoredSite_accountId_status_idx" ON "MonitoredSite"("accountId", "status");

-- CreateIndex
CREATE INDEX "MonitoredSite_status_idx" ON "MonitoredSite"("status");

-- CreateIndex
CREATE INDEX "MonitoredSite_subscriptionId_idx" ON "MonitoredSite"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoredSite_accountId_siteProfileId_key" ON "MonitoredSite"("accountId", "siteProfileId");

-- CreateIndex
CREATE INDEX "SiteActivation_subscriptionId_billingPeriodStart_serviceMon_idx" ON "SiteActivation"("subscriptionId", "billingPeriodStart", "serviceMonth");

-- CreateIndex
CREATE INDEX "SiteActivation_accountId_idx" ON "SiteActivation"("accountId");

-- CreateIndex
CREATE INDEX "SiteActivation_monitoredSiteId_idx" ON "SiteActivation"("monitoredSiteId");

-- CreateIndex
CREATE INDEX "MonitoredQuestion_accountId_status_idx" ON "MonitoredQuestion"("accountId", "status");

-- CreateIndex
CREATE INDEX "MonitoredQuestion_monitoredSiteId_status_priorityRank_idx" ON "MonitoredQuestion"("monitoredSiteId", "status", "priorityRank");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoredQuestion_monitoredSiteId_normalizedHash_key" ON "MonitoredQuestion"("monitoredSiteId", "normalizedHash");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringJob_dedupKey_key" ON "MonitoringJob"("dedupKey");

-- CreateIndex
CREATE INDEX "MonitoringJob_status_notBefore_createdAt_idx" ON "MonitoringJob"("status", "notBefore", "createdAt");

-- CreateIndex
CREATE INDEX "MonitoringJob_status_leaseUntil_idx" ON "MonitoringJob"("status", "leaseUntil");

-- CreateIndex
CREATE INDEX "MonitoringJob_status_finishedAt_idx" ON "MonitoringJob"("status", "finishedAt");

-- CreateIndex
CREATE INDEX "MonitoringJob_accountId_idx" ON "MonitoringJob"("accountId");

-- CreateIndex
CREATE INDEX "MonitoringJob_monitoredSiteId_idx" ON "MonitoringJob"("monitoredSiteId");

-- CreateIndex
CREATE INDEX "VisibilityRun_accountId_billingPeriodStart_cadence_idx" ON "VisibilityRun"("accountId", "billingPeriodStart", "cadence");

-- CreateIndex
CREATE INDEX "VisibilityRun_status_scheduledFor_idx" ON "VisibilityRun"("status", "scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "VisibilityRun_monitoredSiteId_cadence_periodKey_key" ON "VisibilityRun"("monitoredSiteId", "cadence", "periodKey");

-- CreateIndex
CREATE INDEX "VisibilityAnswer_questionId_engine_askedAt_idx" ON "VisibilityAnswer"("questionId", "engine", "askedAt");

-- CreateIndex
CREATE INDEX "VisibilityAnswer_accountId_askedAt_idx" ON "VisibilityAnswer"("accountId", "askedAt");

-- CreateIndex
CREATE INDEX "VisibilityAnswer_askedAt_idx" ON "VisibilityAnswer"("askedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VisibilityAnswer_runId_questionId_engine_attempt_key" ON "VisibilityAnswer"("runId", "questionId", "engine", "attempt");

-- CreateIndex
CREATE INDEX "VisibilityResult_monitoredSiteId_engine_periodKey_idx" ON "VisibilityResult"("monitoredSiteId", "engine", "periodKey");

-- CreateIndex
CREATE INDEX "VisibilityResult_questionId_engine_periodKey_idx" ON "VisibilityResult"("questionId", "engine", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "VisibilityResult_runId_questionId_engine_key" ON "VisibilityResult"("runId", "questionId", "engine");

-- CreateIndex
CREATE INDEX "ExtractionCache_createdAt_idx" ON "ExtractionCache"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExtractionCache_accountId_answerHash_key" ON "ExtractionCache"("accountId", "answerHash");

-- CreateIndex
CREATE INDEX "MonitoringBudget_accountId_idx" ON "MonitoringBudget"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringBudget_subscriptionId_billingPeriodStart_kind_key" ON "MonitoringBudget"("subscriptionId", "billingPeriodStart", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyScanGrant_scanId_key" ON "MonthlyScanGrant"("scanId");

-- CreateIndex
CREATE INDEX "MonthlyScanGrant_accountId_idx" ON "MonthlyScanGrant"("accountId");

-- CreateIndex
CREATE INDEX "MonthlyScanGrant_subscriptionId_idx" ON "MonthlyScanGrant"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyScanGrant_monitoredSiteId_periodKey_key" ON "MonthlyScanGrant"("monitoredSiteId", "periodKey");

-- CreateIndex
CREATE INDEX "HealthRun_createdAt_idx" ON "HealthRun"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "HealthRun_monitoredSiteId_periodKey_key" ON "HealthRun"("monitoredSiteId", "periodKey");

-- CreateIndex
CREATE INDEX "HealthFinding_monitoredSiteId_fingerprint_idx" ON "HealthFinding"("monitoredSiteId", "fingerprint");

-- CreateIndex
CREATE INDEX "HealthFinding_healthRunId_idx" ON "HealthFinding"("healthRunId");

-- CreateIndex
CREATE UNIQUE INDEX "Alert_dedupKey_key" ON "Alert"("dedupKey");

-- CreateIndex
CREATE INDEX "Alert_accountId_createdAt_idx" ON "Alert"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "Alert_monitoredSiteId_kind_resolvedAt_idx" ON "Alert"("monitoredSiteId", "kind", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramLink_accountId_key" ON "TelegramLink"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramLink_linkCodeHash_key" ON "TelegramLink"("linkCodeHash");

-- CreateIndex
CREATE INDEX "TelegramLink_chatId_idx" ON "TelegramLink"("chatId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramNotification_eventKey_key" ON "TelegramNotification"("eventKey");

-- CreateIndex
CREATE INDEX "TelegramNotification_status_nextAttemptAt_idx" ON "TelegramNotification"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "TelegramNotification_accountId_idx" ON "TelegramNotification"("accountId");

-- CreateIndex
CREATE INDEX "TelegramNotification_telegramLinkId_idx" ON "TelegramNotification"("telegramLinkId");

-- CreateIndex
CREATE INDEX "ActionItem_accountId_status_idx" ON "ActionItem"("accountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ActionItem_monitoredSiteId_kind_sourceRef_key" ON "ActionItem"("monitoredSiteId", "kind", "sourceRef");

-- CreateIndex
CREATE INDEX "ActionDraft_actionItemId_createdAt_idx" ON "ActionDraft"("actionItemId", "createdAt");

-- CreateIndex
CREATE INDEX "ActionDraft_accountId_idx" ON "ActionDraft"("accountId");

-- CreateIndex
CREATE INDEX "VisibilitySnapshot_expiresAt_idx" ON "VisibilitySnapshot"("expiresAt");

-- CreateIndex
CREATE INDEX "VisibilitySnapshot_domain_idx" ON "VisibilitySnapshot"("domain");

-- CreateIndex
CREATE INDEX "VisibilitySnapshot_accountId_idx" ON "VisibilitySnapshot"("accountId");

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCheckout" ADD CONSTRAINT "SubscriptionCheckout_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCheckout" ADD CONSTRAINT "SubscriptionCheckout_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionRefundRequest" ADD CONSTRAINT "SubscriptionRefundRequest_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringConsent" ADD CONSTRAINT "MonitoringConsent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringConsent" ADD CONSTRAINT "MonitoringConsent_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringSettings" ADD CONSTRAINT "MonitoringSettings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoredSite" ADD CONSTRAINT "MonitoredSite_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoredSite" ADD CONSTRAINT "MonitoredSite_siteProfileId_fkey" FOREIGN KEY ("siteProfileId") REFERENCES "SiteProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoredSite" ADD CONSTRAINT "MonitoredSite_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteActivation" ADD CONSTRAINT "SiteActivation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteActivation" ADD CONSTRAINT "SiteActivation_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteActivation" ADD CONSTRAINT "SiteActivation_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoredQuestion" ADD CONSTRAINT "MonitoredQuestion_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoredQuestion" ADD CONSTRAINT "MonitoredQuestion_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringJob" ADD CONSTRAINT "MonitoringJob_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringJob" ADD CONSTRAINT "MonitoringJob_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityRun" ADD CONSTRAINT "VisibilityRun_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityRun" ADD CONSTRAINT "VisibilityRun_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityAnswer" ADD CONSTRAINT "VisibilityAnswer_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VisibilityRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityAnswer" ADD CONSTRAINT "VisibilityAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "MonitoredQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityAnswer" ADD CONSTRAINT "VisibilityAnswer_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityResult" ADD CONSTRAINT "VisibilityResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VisibilityRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityResult" ADD CONSTRAINT "VisibilityResult_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "MonitoredQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilityResult" ADD CONSTRAINT "VisibilityResult_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtractionCache" ADD CONSTRAINT "ExtractionCache_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringBudget" ADD CONSTRAINT "MonitoringBudget_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitoringBudget" ADD CONSTRAINT "MonitoringBudget_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyScanGrant" ADD CONSTRAINT "MonthlyScanGrant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyScanGrant" ADD CONSTRAINT "MonthlyScanGrant_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyScanGrant" ADD CONSTRAINT "MonthlyScanGrant_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyScanGrant" ADD CONSTRAINT "MonthlyScanGrant_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthRun" ADD CONSTRAINT "HealthRun_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthFinding" ADD CONSTRAINT "HealthFinding_healthRunId_fkey" FOREIGN KEY ("healthRunId") REFERENCES "HealthRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthFinding" ADD CONSTRAINT "HealthFinding_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramLink" ADD CONSTRAINT "TelegramLink_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramNotification" ADD CONSTRAINT "TelegramNotification_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramNotification" ADD CONSTRAINT "TelegramNotification_telegramLinkId_fkey" FOREIGN KEY ("telegramLinkId") REFERENCES "TelegramLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionItem" ADD CONSTRAINT "ActionItem_monitoredSiteId_fkey" FOREIGN KEY ("monitoredSiteId") REFERENCES "MonitoredSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionItem" ADD CONSTRAINT "ActionItem_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionDraft" ADD CONSTRAINT "ActionDraft_actionItemId_fkey" FOREIGN KEY ("actionItemId") REFERENCES "ActionItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionDraft" ADD CONSTRAINT "ActionDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilitySnapshot" ADD CONSTRAINT "VisibilitySnapshot_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisibilitySnapshotAccountClaim" ADD CONSTRAINT "VisibilitySnapshotAccountClaim_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Spend ledgers never go negative.
ALTER TABLE "MonitoringBudget" ADD CONSTRAINT "MonitoringBudget_amounts_nonnegative" CHECK ("capMicroUsd" >= 0 AND "committedMicroUsd" >= 0);

ALTER TABLE "ServiceBudgetDay" ADD CONSTRAINT "ServiceBudgetDay_amounts_nonnegative" CHECK ("capMicroUsd" >= 0 AND "committedMicroUsd" >= 0);

ALTER TABLE "MonthlyScanGrant" ADD CONSTRAINT "MonthlyScanGrant_amounts_nonnegative" CHECK ("budgetMicroUsd" >= 0 AND "committedMicroUsd" >= 0);
