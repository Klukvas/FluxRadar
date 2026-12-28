// Scan lifecycle HTTP API. The route layer owns tenant checks and user-facing
// envelopes; the worker owns state transitions and scan execution.

import { Router } from 'express';
import type { PrismaClient, Scan, ScanModule } from '@prisma/client';
import { computeStoredScanOverallScore } from '@fluxradar/scoring';
import {
  RULESET_VERSION,
  aiLanguageSchema,
  reportLanguageSchema,
  scanRequestInputSchema,
  scanScopeSchema,
} from '@fluxradar/contracts';
import { isModuleName, isPlan, parsePlan, readStoredPlan } from '@fluxradar/contracts';
import type { AiLanguage, ReportLanguage, ScanScopeInput } from '@fluxradar/contracts';
import { z } from 'zod';

import { accountIdFrom, requireAuth } from '../auth/middleware.ts';
import { cancelScan } from '../billing/cancel-scan.ts';
import { JOB_STATUSES } from '../billing/constants.ts';
import { isFreeCheckAllowedOrigin } from '../billing/free-check-allowlist.ts';
import { isUniqueViolation } from '../billing/prisma-errors.ts';
import {
  PAID_ACCESS_INCLUDE,
  assertPaidReportAccess,
  assertPaidWorkAllowed,
  isGrantScan,
  isPaidAccessActive,
  type PaidAccessScan,
} from '../billing/report-access.ts';
import { transitionScan } from '../billing/state-machine.ts';
import { conflict, notFound, paymentRequired } from '../http/errors.ts';
import { sendOk } from '../http/envelope.ts';
import { pageQuerySchema, pageRequestFrom } from '../http/pagination.ts';
import { requiredParam } from '../http/params.ts';
import { parseInput } from '../http/validate.ts';
import { modulePlanFor } from '../orchestrator/module-plan.ts';
import { findOwnProfile } from '../profiles/routes.ts';
import { storedExecutionConfig } from '../profiles/execution-config.ts';
import { RequestRateLimiter, scanActionRules } from '../auth/rate-limit.ts';
import {
  freeAiConsentSchema,
  recordFreeAiConsent,
  type FreeAiConsentInput,
} from './free-ai-consent.ts';
import { freeScanScope } from './free-scan-scope.ts';
import {
  LATE_FREE_PREVIEW_JOB_TYPE,
  metadataRecord,
  releasedAttemptsOf,
} from '../orchestrator/late-free-preview-job.ts';
import {
  claimLateFreePreview,
  lateFreePreviewBodySchema,
  lateFreePreviewRefusal,
} from './late-free-preview.ts';
import { assertReportSnapshotReady } from './report-readiness.ts';
import { overallScoreView } from './free-score-view.ts';
import { sortModules } from './module-order.ts';
import { GRANT_PAUSED_REASON } from '../monitoring/monthly/grant-capabilities.ts';
import { toModuleDto, toScanDto } from './scan-dto.ts';
import { loadGrantRequestLimit } from '../export/pdf/report-data.ts';
import { carriesBrand } from '../export/carries-brand.ts';
import { listScanHistory } from './scan-history.ts';
import { geoEvidenceFrom, geoObservationsFrom, geoVisibilitySummaryFrom } from './geo-report.ts';
import { captureExecutionConfig, lockOwnProfile } from '../profiles/execution-config.ts';
import type { EgressLocationMonitor } from '../integrations/crawl-egress-monitor.ts';
import {
  egressLaunchConfig,
  resolveLaunchEgressLocation,
  chosenOrSuggestedEgress,
  scopeWithEgressLocation,
  type LaunchEgress,
} from './launch-egress.ts';

export interface ScansRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly enqueueScan: (scanId: string) => void;
  readonly requestRateLimiter?: RequestRateLimiter;
  /** Origins exempt from both Free-check limits; empty keeps the one-time rule. */
  readonly freeCheckAllowedOrigins?: ReadonlySet<string>;
  /** Which egress locations exist here and which are up (D-228). */
  readonly egress: EgressLocationMonitor;
  /** This process runs no grant scans now (`WorkerDeps.holdGrantScans`). */
  readonly holdGrantScans?: boolean | undefined;
}

/**
 * Refuses a grant scan the worker would leave queued: a retry accepted now would sit as
 * Running until monitoring is back. Its own code: `MONITORING_GRANT_PAUSED` is the cost
 * safeguard's hold on one account, and the page says so.
 */
function assertGrantScanNotHeld(
  holdGrantScans: boolean | undefined,
  scan: Parameters<typeof isGrantScan>[0],
): void {
  if (holdGrantScans === true && isGrantScan(scan)) {
    throw conflict('MONITORING_GRANT_HELD', GRANT_PAUSED_REASON);
  }
}

export const freeCheckBodySchema = z
  .object({
    scope: scanScopeSchema.optional(),
    expectedProfileConfigVersion: z.number().int().min(1).optional(),
    /** The one-question GEO preview's consent: sent while its box is ticked (D-236). */
    aiConsent: freeAiConsentSchema.optional(),
    /** Compatibility with older clients; new clients send aiLanguage. */
    language: reportLanguageSchema.optional(),
    aiLanguage: aiLanguageSchema.optional(),
  })
  .optional();
const scanListQuerySchema = pageQuerySchema.extend({
  profileId: z.string().min(1).optional(),
  history: z.enum(['true', 'false']).optional(),
});
const profileScanListQuerySchema = pageQuerySchema;

const ACTIVE_SCAN_STATUSES = ['Pending', 'Queued', 'Running'] as const;
// Newest first, with the id as the tie-breaker: two scans created in the same
// millisecond must not swap places between one page and the next, which would
// show one of them twice and hide the other entirely.
const SCAN_HISTORY_ORDER = [{ createdAt: 'desc' }, { id: 'desc' }] as const;

export function scansRouter(deps: ScansRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const requestRateLimiter = deps.requestRateLimiter ?? new RequestRateLimiter();
  const freeCheckAllowedOrigins = deps.freeCheckAllowedOrigins ?? new Set<string>();

  router.post('/profiles/:profileId/free-check', auth, async (req, res) => {
    // Validate the optional shape even though Free always forces homepage-only
    // execution; rejecting malformed JSON keeps the boundary predictable. What
    // survives validation is recorded as the scan's scope by `freeScanScope`,
    // which keeps only the settings a Free check actually honours.
    const body = parseInput(freeCheckBodySchema, req.body);
    const accountId = accountIdFrom(res);
    requestRateLimiter.assertAllowedAll(
      scanActionRules('scan-create', accountId, req.ip ?? 'unknown'),
    );
    const profileId = requiredParam(req.params.profileId, 'profileId');
    const profile = await findOwnProfile(deps.prisma, accountId, profileId);
    // The country is the owner's when the launch screen sent one, else the
    // one the site's domain and the visitor's locales point to (D-228). Either
    // way it is checked like any launch, and refused while that location is
    // down rather than spending the one free check on our outage.
    const created = await createFreeScan(deps.prisma, {
      accountId,
      siteProfileId: profile.id,
      now: deps.now(),
      allowedOrigins: freeCheckAllowedOrigins,
      requestedScope: body?.scope,
      expectedProfileConfigVersion: body?.expectedProfileConfigVersion,
      aiConsent: body?.aiConsent,
      language: body?.language,
      aiLanguage: body?.aiLanguage,
      egress: await resolveLaunchEgressLocation(
        deps.egress,
        await chosenOrSuggestedEgress(
          deps.egress,
          body?.scope?.egressLocation,
          profile,
          req.get('accept-language'),
        ),
      ),
    });
    deps.enqueueScan(created.id);
    sendOk(res, toScanDto(created, []), { status: 201 });
  });

  // A single generic creation endpoint is kept for clients that only expose a
  // plan picker. Paid plans must go through a checkout — a signed Creem
  // order, or the internal allowlist's /billing/internal-checkout — so a paid scan
  // can never be created by a bare scan request.
  router.post('/profiles/:profileId/scans', auth, async (req, res) => {
    const input = parseInput(scanRequestInputSchema, req.body);
    const accountId = accountIdFrom(res);
    requestRateLimiter.assertAllowedAll(
      scanActionRules('scan-create', accountId, req.ip ?? 'unknown'),
    );
    const profileId = requiredParam(req.params.profileId, 'profileId');
    const profile = await findOwnProfile(deps.prisma, accountId, profileId);
    if (input.plan !== 'Free') {
      throw paymentRequired('paid scans must be purchased before creation');
    }
    const scan = await createFreeScan(deps.prisma, {
      accountId,
      siteProfileId: profile.id,
      now: deps.now(),
      allowedOrigins: freeCheckAllowedOrigins,
      requestedScope: input.scope,
      egress: await resolveLaunchEgressLocation(
        deps.egress,
        await chosenOrSuggestedEgress(
          deps.egress,
          input.scope?.egressLocation,
          profile,
          req.get('accept-language'),
        ),
      ),
    });
    deps.enqueueScan(scan.id);
    sendOk(res, toScanDto(scan, []), { status: 201 });
  });

  router.get('/scans', auth, async (req, res) => {
    const query = parseInput(scanListQuerySchema, req.query);
    const page = pageRequestFrom(query);
    const accountId = accountIdFrom(res);
    if (query.profileId !== undefined) {
      await findOwnProfile(deps.prisma, accountId, query.profileId);
    }
    const where = {
      accountId,
      ...(query.profileId !== undefined ? { siteProfileId: query.profileId } : {}),
    };
    const listed = await listScanHistory(deps.prisma, where, page, query.history === 'true');
    sendOk(
      res,
      listed.scans.map((scan) => toScanDto(scan, readableModules(scan))),
      { meta: listed.meta },
    );
  });

  // What the launch screen may offer. Server-issued rather than built into the
  // bundle: which countries exist is a fact of this deployment, and which of
  // them are answering is a fact of the last few minutes (D-228).
  router.get('/scans/launch-config', auth, async (_req, res) => {
    sendOk(res, { egress: await egressLaunchConfig(deps.egress) });
  });

  // This endpoint is deliberately separate from the history list: returning
  // one in-flight scan lets a workspace recover after a refresh without
  // unlocking or exposing historical results.
  router.get('/scans/active', auth, async (req, res) => {
    const scan = (await deps.prisma.scan.findFirst({
      where: { accountId: accountIdFrom(res), status: { in: [...ACTIVE_SCAN_STATUSES] } },
      include: {
        modules: true,
        job: { select: { status: true, type: true } },
        ...PAID_ACCESS_INCLUDE,
      },
      orderBy: [...SCAN_HISTORY_ORDER],
    })) as OwnScan | null;
    sendOk(res, scan === null ? null : toScanDto(scan, readableModules(scan)));
  });

  router.get('/profiles/:profileId/scans', auth, async (req, res) => {
    const query = parseInput(profileScanListQuerySchema, req.query);
    const page = pageRequestFrom(query);
    const accountId = accountIdFrom(res);
    const profileId = requiredParam(req.params.profileId, 'profileId');
    await findOwnProfile(deps.prisma, accountId, profileId);
    // Never the history view: this list is the profile's own results, so the
    // the history gate applies here exactly as it does with history=false.
    const listed = await listScanHistory(
      deps.prisma,
      { accountId, siteProfileId: profileId },
      page,
      false,
    );
    sendOk(
      res,
      listed.scans.map((scan) => toScanDto(scan, readableModules(scan))),
      { meta: listed.meta },
    );
  });

  router.get('/scans/:scanId', auth, async (req, res) => {
    const scanId = requiredParam(req.params.scanId, 'scanId');
    const scan = await findOwnReportScan(deps.prisma, accountIdFrom(res), scanId);
    sendOk(
      res,
      toScanDto(scan, scan.modules, {
        grantRequestLimit: await loadGrantRequestLimit(deps.prisma, scan),
      }),
    );
  });

  router.get('/scans/:scanId/dashboard', auth, async (req, res) => {
    const scanId = requiredParam(req.params.scanId, 'scanId');
    const scan = await findOwnReportScan(deps.prisma, accountIdFrom(res), scanId);
    assertReportSnapshotReady(scan, scan.job);
    const geoModule = scan.modules.find((module) => module.module === 'AI SEO / GEO');
    const geoResponses =
      geoModule === undefined
        ? []
        : await deps.prisma.aiResponseRecord.findMany({
            where: { scanId, module: 'AI SEO / GEO' },
            select: {
              aiRequestKey: true,
              provider: true,
              modelId: true,
              rawText: true,
              citationsJson: true,
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          });
    const moduleSummaries = scan.modules.flatMap((module) => {
      if (!isModuleName(module.module)) return [];
      return [
        {
          module: module.module,
          moduleStatus: module.runtimeStatus as
            'Completed' | 'Partial' | 'Unavailable' | 'Not applicable',
          coverage: module.coverage ?? 0,
          score: module.score,
          usableOutput: module.usableOutput,
        },
      ];
    });
    // Free scores its homepage SEO check like any rules module (D-236); its GEO
    // preview reaches the engine too, which leaves a plan's preview modules out.
    // Free is shown out of 40 (free-score.ts, D-237); stored scores are not touched.
    const overall = overallScoreView(
      scan.plan,
      computeStoredScanOverallScore(readStoredPlan(scan.plan), moduleSummaries),
    );
    // The claim validator and the DTO must judge against the same snapshot, so
    // it is parsed once here rather than twice below.
    const geoEvidence = geoEvidenceFrom(geoModule?.metadataJson);
    const [grantRequestLimit, whiteLabel] = await Promise.all([
      loadGrantRequestLimit(deps.prisma, scan),
      carriesBrand(deps.prisma, scan),
    ]);
    sendOk(res, {
      scan: toScanDto(scan, scan.modules, {
        grantRequestLimit,
        whiteLabel,
        monthlyScan: isGrantScan(scan),
      }),
      overall,
      modules: sortModules(scan.modules).map((module) => toModuleDto(module, scan.plan)),
      geoObservations: geoObservationsFrom(geoModule?.metadataJson, geoResponses, geoEvidence),
      geoEvidence,
      geoVisibilitySummary: geoVisibilitySummaryFrom(geoModule?.metadataJson),
    });
  });

  router.post('/scans/:scanId/process', auth, async (req, res) => {
    const scanId = requiredParam(req.params.scanId, 'scanId');
    const accountId = accountIdFrom(res);
    requestRateLimiter.assertAllowedAll(
      scanActionRules('scan-process', accountId, req.ip ?? 'unknown'),
    );
    const scan = await findOwnScan(deps.prisma, accountId, scanId);
    // Running the scan is what the purchase bought, so a refunded or suspended
    // one may not re-trigger it. The worker refuses the job as well; this is the
    // answer the caller gets instead of a 202 for work that will never run.
    assertPaidWorkAllowed(scan, deps.now());
    assertCurrentPlan(scan);
    if (scan.status === 'Completed' || scan.status === 'Cancelled') {
      throw conflict('SCAN_TERMINAL', 'scan is already terminal');
    }
    assertGrantScanNotHeld(deps.holdGrantScans, scan);
    deps.enqueueScan(scan.id);
    sendOk(res, { scanId: scan.id, status: scan.status }, { status: 202 });
  });

  router.post('/scans/:scanId/retry', auth, async (req, res) => {
    const scanId = requiredParam(req.params.scanId, 'scanId');
    const accountId = accountIdFrom(res);
    requestRateLimiter.assertAllowedAll(
      scanActionRules('scan-retry', accountId, req.ip ?? 'unknown'),
    );
    const scan = await findOwnScan(deps.prisma, accountId, scanId);
    if (scan.status !== 'Partial') {
      throw conflict('RETRY_NOT_ALLOWED', 'only Partial scans can use the module retry');
    }
    // D-194: a retry needs an ACTIVE paid entitlement — paid, not suspended and
    // not expired. The rule now lives beside the one the read paths apply, so
    // the two can no longer drift apart.
    assertPaidWorkAllowed(scan, deps.now());
    assertCurrentPlan(scan);
    assertGrantScanNotHeld(deps.holdGrantScans, scan);
    const input = z
      .object({ module: z.string().min(1).optional() })
      .optional()
      .parse(req.body);
    const plan = modulePlanFor(parsePlan(scan.plan));
    const retryModule = input?.module ?? retryableModule(scan.modules, plan);
    if (retryModule === null) {
      throw conflict('RETRY_NOT_ALLOWED', 'the scan has no retryable module');
    }
    const isPlanned =
      plan.runnable.some((module) => module === retryModule) ||
      plan.external.some((module) => module === retryModule) ||
      (plan.geo && retryModule === 'AI SEO / GEO') ||
      (plan.ux && retryModule === 'UX/Conversion');
    const moduleRow = scan.modules.find((module) => module.module === retryModule);
    if (
      !isPlanned ||
      moduleRow === undefined ||
      (moduleRow.runtimeStatus !== 'Partial' && moduleRow.runtimeStatus !== 'Unavailable')
    ) {
      throw conflict('RETRY_NOT_ALLOWED', 'only a Partial or Unavailable module can be retried');
    }
    // The scan's one Job row is also how a finished Free check queues its late AI
    // answer (late-free-preview.ts). While that job is open the retry must not
    // overwrite it, and the guard sits in the job update itself, in the
    // transaction that moves the scan, so the two cannot interleave. Any other
    // job is rewritten exactly as before.
    await deps.prisma.$transaction(async (tx) => {
      await transitionScan(tx, scan.id, 'Partial', 'Running', { now: deps.now() });
      const { count } = await tx.job.updateMany({
        where: {
          scanId: scan.id,
          OR: [{ type: { not: LATE_FREE_PREVIEW_JOB_TYPE } }, { status: JOB_STATUSES.done }],
        },
        data: { status: 'Pending', type: `module-retry:${retryModule}`, claimedAt: null },
      });
      if (count === 0 && (await tx.job.count({ where: { scanId: scan.id } })) > 0) {
        throw conflict('RETRY_NOT_ALLOWED', 'the AI answer is still being added to this check');
      }
    });
    deps.enqueueScan(scan.id);
    sendOk(res, { scanId: scan.id, status: 'Running', module: retryModule }, { status: 202 });
  });

  // "Add the AI answer" on a finished Free report whose AI box was left
  // unticked (D-236). The click carries the same Free consent record the launch
  // form would have sent; recording it is the claim on the one late run.
  router.post('/scans/:scanId/free-ai-preview', auth, async (req, res) => {
    const body = parseInput(lateFreePreviewBodySchema, req.body);
    const scanId = requiredParam(req.params.scanId, 'scanId');
    const accountId = accountIdFrom(res);
    requestRateLimiter.assertAllowedAll(
      scanActionRules('scan-free-ai-preview', accountId, req.ip ?? 'unknown'),
    );
    const scan = await findOwnScan(deps.prisma, accountId, scanId);
    // The origin the worker checks: the profile domain frozen at launch.
    const origin = storedExecutionConfig(scan.executionConfigJson)?.profile.domain ?? scan.domain;
    const geoRow = scan.modules.find((module) => module.module === 'AI SEO / GEO') ?? null;
    const refused = lateFreePreviewRefusal({
      plan: scan.plan,
      scanStatus: scan.status,
      jobStatus: scan.job?.status ?? null,
      geoRow,
      consentRecorded: (await deps.prisma.aiConsent.count({ where: { scanId } })) > 0,
      allowlistedOrigin: isFreeCheckAllowedOrigin(origin, freeCheckAllowedOrigins),
      releasedAttempts: releasedAttemptsOf(metadataRecord(geoRow?.metadataJson)),
    });
    if (refused !== null) throw refused;
    await claimLateFreePreview(deps.prisma, { accountId, scanId, consent: body.aiConsent });
    deps.enqueueScan(scanId);
    sendOk(res, { scanId, status: scan.status, module: 'AI SEO / GEO' }, { status: 202 });
  });

  // DELIBERATELY NOT GUARDED by paid access. Cancelling returns no report data,
  // and it is how a customer stops work that is still running — including work
  // running under a purchase that has just been refunded, where refusing would
  // leave them unable to stop a scan they no longer own. The refund path itself
  // is idempotent (billing/cancel-scan.ts).
  router.post('/scans/:scanId/cancel', auth, async (req, res) => {
    const scanId = requiredParam(req.params.scanId, 'scanId');
    const accountId = accountIdFrom(res);
    // Cancellation is a write that can also open a refund; it belongs under the
    // same ceiling as the other scan actions rather than being free to repeat.
    requestRateLimiter.assertAllowedAll(
      scanActionRules('scan-cancel', accountId, req.ip ?? 'unknown'),
    );
    const scan = await findOwnScan(deps.prisma, accountId, scanId);
    const cancelled = await cancelScan(deps.prisma, scan.id);
    const updated = await deps.prisma.scan.findUniqueOrThrow({ where: { id: scan.id } });
    sendOk(res, {
      scanId: updated.id,
      status: updated.status,
      cancelledFrom: cancelled.cancelledFrom,
      refundId: cancelled.refund?.id ?? null,
    });
  });

  return router;
}

export interface CreateFreeScanParams {
  readonly accountId: string;
  readonly siteProfileId: string;
  readonly now: Date;
  /** Origins exempt from both Free-check limits; absent keeps the one-time rule. */
  readonly allowedOrigins?: ReadonlySet<string>;
  readonly requestedScope?: ScanScopeInput | undefined;
  readonly expectedProfileConfigVersion?: number | undefined;
  /**
   * The GEO preview's consent, present while its launch box is ticked. Absent
   * means the preview asks nothing and reports ConsentMissing; the homepage
   * check and score still run, and the report can add the answer later.
   */
  readonly aiConsent?: FreeAiConsentInput | undefined;
  /** Legacy EN/UK client field; aiLanguage takes priority. */
  readonly language?: ReportLanguage | undefined;
  readonly aiLanguage?: AiLanguage | undefined;
  /** The egress location the route chose, checked at launch (`resolveLaunchEgressLocation`). */
  readonly egress: LaunchEgress;
}

/**
 * Creates the one Free scan an account is entitled to, or an unmetered one for
 * an origin this deployment allowlisted.
 *
 * The profile is read first because the allowlist is keyed by its domain, and
 * the limits are only spent when the domain is not exempt: an allowlisted origin
 * leaves freeCheckUsedAt untouched and writes no global claim, so it can be
 * re-checked from any account, as often as it needs to be. Everything stays in
 * one transaction, so a scan that fails to be created never spends a limit.
 *
 * `requestedScope` is what the caller asked for, not what is stored: Free runs a
 * fixed homepage check, so the row records the settings that check will actually
 * apply (see free-scan-scope.ts), plus the egress location checked at
 * launch, which the route chose (the owner's, or the suggested one).
 */
export async function createFreeScan(
  prisma: PrismaClient,
  params: CreateFreeScanParams,
): Promise<Scan> {
  const {
    accountId,
    siteProfileId,
    now,
    allowedOrigins = new Set<string>(),
    requestedScope,
    expectedProfileConfigVersion,
  } = params;
  const scope = scopeWithEgressLocation(freeScanScope(requestedScope), params.egress);
  return prisma.$transaction(async (tx) => {
    const profile = await lockOwnProfile(
      tx,
      accountId,
      siteProfileId,
      expectedProfileConfigVersion,
    );
    if (!isFreeCheckAllowedOrigin(profile.domain, allowedOrigins)) {
      const claimed = await tx.account.updateMany({
        where: { id: accountId, freeCheckUsedAt: null },
        data: { freeCheckUsedAt: now },
      });
      if (claimed.count !== 1) {
        throw conflict('FREE_CHECK_USED', 'the one-time free check has already been used');
      }
      try {
        await tx.freeCheckClaim.create({
          data: { origin: profile.domain, claimedAt: now },
        });
      } catch (error) {
        if (isUniqueViolation(error, 'origin')) {
          throw conflict('FREE_CHECK_DOMAIN_USED', 'this domain has already received a free check');
        }
        throw error;
      }
    }
    const scan = await tx.scan.create({
      data: {
        purchaseId: null,
        accountId,
        siteProfileId,
        plan: 'Free',
        domain: profile.domain,
        status: 'Pending',
        scopeJson: JSON.stringify(scope),
        profileConfigVersion: profile.scanConfigVersion,
        // Capture the submitted interface language. Older clients without it use
        // their legacy language or deterministic English, never the live profile.
        executionConfigJson: JSON.stringify(
          captureExecutionConfig(
            profile,
            'Free',
            scope,
            params.aiLanguage ?? params.language ?? 'en',
          ),
        ),
        rulesetVersion: RULESET_VERSION,
        createdAt: now,
      },
    });
    await tx.job.create({
      data: { scanId: scan.id, type: 'scan', status: 'Pending', createdAt: now },
    });
    if (params.aiConsent !== undefined) {
      await recordFreeAiConsent(tx, { accountId, scanId: scan.id, consent: params.aiConsent });
    }
    return scan;
  });
}

export type OwnScan = Scan &
  PaidAccessScan & {
    readonly modules: readonly ScanModule[];
    readonly job: { readonly status: string; readonly type?: string } | null;
  };

/**
 * One scan of this account, or a 404 — the tenant boundary, unchanged.
 *
 * It always loads the paid-access snapshot with it, so no caller has to remember
 * a second query and no read path can silently skip the guard for lack of the
 * data to apply it.
 */
export async function findOwnScan(
  prisma: PrismaClient,
  accountId: string,
  scanId: string,
): Promise<OwnScan> {
  const scan = await prisma.scan.findFirst({
    where: { id: scanId, accountId },
    include: {
      modules: true,
      job: { select: { status: true, type: true } },
      ...PAID_ACCESS_INCLUDE,
    },
  });
  if (scan === null) {
    throw notFound('scan not found');
  }
  return scan as OwnScan;
}

/**
 * The same scan, but only while the purchase behind it still entitles the
 * account to the report. EVERY read of paid report data goes through this —
 * details, dashboard, issues, evidence and export — so a refunded or charged-back
 * purchase revokes all of them together instead of one at a time.
 */
export async function findOwnReportScan(
  prisma: PrismaClient,
  accountId: string,
  scanId: string,
): Promise<OwnScan> {
  const scan = await findOwnScan(prisma, accountId, scanId);
  assertPaidReportAccess(scan);
  return scan;
}

/**
 * Refuses to run, resume or retry a scan of a retired plan.
 *
 * Its report stays readable (stored-plan.ts), but there is no tariff or module
 * plan left to execute it against.
 */
function assertCurrentPlan(scan: Scan): void {
  if (!isPlan(scan.plan)) {
    throw conflict('PLAN_RETIRED', 'this scan belongs to a plan that is no longer available');
  }
}

/** Modules are report data, so a scan whose payment came back lists none. */
export function readableModules(scan: OwnScan): readonly ScanModule[] {
  return isPaidAccessActive(scan) ? scan.modules : [];
}

function retryableModule(
  modules: readonly ScanModule[],
  plan: ReturnType<typeof modulePlanFor>,
): string | null {
  const orderedModules = [
    ...plan.runnable,
    ...plan.external,
    ...(plan.geo ? ['AI SEO / GEO' as const] : []),
    ...(plan.ux ? ['UX/Conversion' as const] : []),
  ];
  for (const planned of orderedModules) {
    const candidate = modules.find(
      (module) =>
        module.module === planned &&
        (module.runtimeStatus === 'Partial' || module.runtimeStatus === 'Unavailable'),
    );
    if (candidate !== undefined) return candidate.module;
  }
  return null;
}
