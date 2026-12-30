// Runs the late Free AI preview (D-236): the one question, and the check of its
// answer, that a finished Free report adds when its owner presses "Add the AI
// answer". The claim (scans/late-free-preview.ts) has already written the
// consent record and queued the GEO row; this file does the rest.
//
// Only the GEO row and its AI ledger are written. The scan's status, its SEO
// row, score, issues and crawl summary stay exactly as the finished check left
// them, and nothing here runs the scan state machine — so no outcome is
// resolved again and nothing reads this as a new scan.
//
// The two-request cap holds because the row is the gate. The attempt reads the
// homepage again while the row is still Pending (no request can have left),
// then moves it Pending → Running in one compare-and-set immediately before the
// provider step. Any later attempt — a lease recovery after a crash, a
// duplicate job — finds Running and asks nothing (`lateRunDecision`). A failure
// while the row is still Pending hands the claim back instead, because nothing
// was sent (late-free-preview-state.ts `releaseLatePreview`). So does a spent
// daily ceiling (free-geo-budget.ts), whose slot is taken by that same
// compare-and-set.

import type { Plan } from '@fluxradar/contracts';
import { AiQuotaTracker } from '@fluxradar/ai';
import { assessAiCrawlerReadiness, createSiteContext } from '@fluxradar/rules';
import type { Scan, SiteProfile } from '@prisma/client';

import { readFreeCheckAllowlist } from '../billing/free-check-allowlist.ts';
import { competitorsFromJson } from '../profiles/competitors.ts';
import { executionProfile, storedExecutionConfig } from '../profiles/execution-config.ts';
import type { WorkerDeps } from './deps.ts';
import { decideFreeGeo, freePreviewFacts, runFreeGeoPreview } from './free-geo.ts';
import {
  freeGeoPreviewSlot,
  isFreeGeoPreviewCapReached,
  logFreeGeoRefusal,
} from './free-geo-budget.ts';
import { buildScanEvidence } from './geo-evidence.ts';
import { readFreeHomepage, type HomepageRead } from './homepage-read.ts';
import { freePreviewSkippedRow } from './geo-module-row.ts';
import { LATE_PREVIEW_MODULE, lateRunDecision } from './late-free-preview-job.ts';
import {
  type LateOutcome,
  lateGeoRow,
  outcomeWhenNotPending,
  refuseRepeatedAttempt,
  releaseLatePreview,
  settleStartedFailure,
  startProviderStep,
} from './late-free-preview-state.ts';
import { setModule } from './module-persistence.ts';
import { scanScopeOf } from './run-context.ts';
import { loadConsent, persistGeoModule } from './run-attempt.ts';

const FREE: Plan = 'Free';

type LateScan = Scan & {
  readonly siteProfile: SiteProfile;
  readonly aiConsent: { providersJson: string; noticeVersion: string } | null;
};

function latePreviewFacts(deps: WorkerDeps, scan: LateScan) {
  return freePreviewFacts({
    consent: loadConsent(scan),
    profileDomain: executionProfile(scan, scan.siteProfile).domain,
    allowedOrigins: deps.freeCheckAllowedOrigins ?? readFreeCheckAllowlist().origins,
    // The row was Pending a moment ago: no attempt has sent anything.
    alreadyRequested: false,
  });
}

async function askAndPersist(deps: WorkerDeps, scan: LateScan, read: HomepageRead): Promise<void> {
  const profile = executionProfile(scan, scan.siteProfile);
  const ctx = createSiteContext({ origin: read.origin, crawl: read.crawl, plan: FREE });
  const siteHostname = new URL(ctx.domain).hostname;
  const readiness = assessAiCrawlerReadiness(read.crawl);
  const config = storedExecutionConfig(scan.executionConfigJson);
  const preview = await runFreeGeoPreview({
    scanId: scan.id,
    brand: profile.name,
    siteOrigin: ctx.domain,
    siteHostname,
    language: config?.aiLanguage ?? config?.language ?? 'en',
    explicitLanguage: config?.aiLanguage !== undefined,
    facts: latePreviewFacts(deps, scan),
    buildEvidence: () => buildScanEvidence(ctx, profile, siteHostname),
    provider: deps.createAiProvider(scan, profile),
    quota: AiQuotaTracker.forPlan(FREE),
  });
  if (preview.kind === 'skipped') {
    await setModule(
      deps.prisma,
      scan.id,
      LATE_PREVIEW_MODULE,
      freePreviewSkippedRow(preview.reason, readiness),
    );
    return;
  }
  await persistGeoModule(
    deps.prisma,
    scan.id,
    preview.geo,
    preview.generation,
    readiness,
    preview.geo.evaluatedEvidence,
    siteHostname,
    profile.name,
    competitorsFromJson(profile.competitorsJson) ?? [],
    'free-preview',
  );
}

/** Hands the claim back without spending an attempt: a later day may ask. */
async function releaseForDailyLimit(
  deps: WorkerDeps,
  scanId: string,
  jobId: string,
): Promise<LateOutcome> {
  logFreeGeoRefusal(deps, scanId);
  const released = await releaseLatePreview(deps.prisma, {
    scanId,
    jobId,
    reason: 'FreePreviewDailyLimit',
    now: deps.now?.() ?? new Date(),
    spendsAttempt: false,
  });
  return released ? 'released' : outcomeWhenNotPending(deps.prisma, scanId);
}

/**
 * Claims the provider step, with its slot of the daily ceiling, and asks. A
 * preview that will ask nothing takes no slot.
 */
async function startAndAsk(
  deps: WorkerDeps,
  scan: LateScan,
  read: HomepageRead,
  claim: { readonly jobId: string; readonly queuedMetadataJson: string | null },
): Promise<LateOutcome> {
  const willAsk = decideFreeGeo(latePreviewFacts(deps, scan)).kind === 'ask';
  // Loses when the scan was deleted during the read, or another attempt
  // already took the step: either way, this one sends nothing and leaves the
  // row and the job to whoever holds them.
  const step = await startProviderStep(
    deps.prisma,
    scan.id,
    claim.queuedMetadataJson,
    willAsk ? freeGeoPreviewSlot(deps) : undefined,
  );
  if (step === 'limited') return releaseForDailyLimit(deps, scan.id, claim.jobId);
  if (step === 'lost') return outcomeWhenNotPending(deps.prisma, scan.id);
  return askAsWinner(deps, scan, read);
}

/**
 * One late attempt:
 *  - `released` it handed the claim back (and closed its job);
 *  - `held`     another attempt holds the provider step: row and job are left
 *               to it;
 *  - `settled`  otherwise. An attempt that won the provider step settles its
 *               own failure here (`askAsWinner`), so it never throws.
 * Throws only on a platform failure before the provider step, which the worker
 * turns into a release or `held` (`recordLatePreviewFailure`).
 */
export async function runLateFreePreview(
  deps: WorkerDeps,
  scanId: string,
  jobId: string,
): Promise<LateOutcome> {
  const { prisma } = deps;
  const row = await lateGeoRow(prisma, scanId);
  const decision = lateRunDecision(row);
  if (row === null || decision === 'nothing') return 'settled';
  if (decision === 'refuse') {
    // A crash after the provider step began: record it without reading the
    // site, and never ask again.
    await refuseRepeatedAttempt(prisma, scanId, row);
    return 'settled';
  }
  const scan = (await prisma.scan.findUnique({
    where: { id: scanId },
    include: { siteProfile: true, aiConsent: true },
  })) as LateScan | null;
  // Deleted by retention or with its profile while queued: nothing to ask about.
  if (scan === null) return 'settled';
  if (await isFreeGeoPreviewCapReached(deps)) return releaseForDailyLimit(deps, scanId, jobId);
  const origin =
    deps.crawl?.originOverride?.(scan) ?? executionProfile(scan, scan.siteProfile).domain;
  const read = await readFreeHomepage(deps, origin, scanScopeOf(scan));
  if (!read.isRead) {
    const released = await releaseLatePreview(prisma, {
      scanId,
      jobId,
      reason: read.unreadReason,
      now: deps.now?.() ?? new Date(),
    });
    return released ? 'released' : outcomeWhenNotPending(prisma, scanId);
  }
  return startAndAsk(deps, scan, read, { jobId, queuedMetadataJson: row.metadataJson });
}

/**
 * The provider step, by the one attempt that won it. Its failures are this
 * attempt's to record, so they are recorded here, where it is known that the
 * Running row is this attempt's own and not another's live work.
 */
async function askAsWinner(
  deps: WorkerDeps,
  scan: LateScan,
  read: HomepageRead,
): Promise<LateOutcome> {
  try {
    await askAndPersist(deps, scan, read);
  } catch (error) {
    deps.logger.error(
      'late free AI preview failed after its provider step began',
      {
        scanId: scan.id,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      },
      error,
    );
    await settleStartedFailure(deps.prisma, scan.id);
  }
  return 'settled';
}
