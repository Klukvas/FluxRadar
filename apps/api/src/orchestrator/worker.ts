// In-process scan worker for the local v0.1 runtime. Jobs are claimed from
// PostgreSQL with the same compare-and-set primitive used by the production queue;
// the execution loop therefore remains useful in integration tests and can be
// replaced by a separate worker process without changing scan semantics.

import type { ScanRuntimeStatus } from '@fluxradar/contracts';
import { isPlan, parsePlan } from '@fluxradar/contracts';
import { Prisma, type PrismaClient, type Scan } from '@prisma/client';

import { InvalidTransitionError } from '../billing/errors.ts';
import { requestRefund } from '../billing/refund.ts';
import {
  PAID_ACCESS_INCLUDE,
  paidAccessDenial,
  type PaidAccessDenial,
} from '../billing/report-access.ts';
import { resolveScanOutcome } from '../billing/resolve-outcome.ts';
import { transitionScan } from '../billing/state-machine.ts';
import { persistAnalyticsModule } from './analytics-module.ts';
import { decideAfterFailedAttempt, watchScanCancellation } from './cancellation.ts';
import {
  clearScanCheckpoint,
  loadScanCheckpoint,
  saveScanCheckpoint,
  type ScanCheckpointState,
} from './checkpoint.ts';
import { clearCrawlEvidence } from './crawl-store.ts';
import { markResolvedAgainstPrevious } from './issue-sync.ts';
import type { RunCoverage } from './resolution-policy.ts';
import { loadScanCoverage, pruneCoverageProofs, type UnreadableCoverage } from './run-coverage.ts';
import { modulePlanFor } from './module-plan.ts';
import { ScanStopWatcher } from './stop-watcher.ts';
import type { WorkerDeps } from './deps.ts';
import {
  JOB_LEASE_MS,
  claimNextJob,
  finishJob,
  refreshJobLease,
  requeueAndClaimJob,
} from './claim.ts';
import { recordGrantRequestLimit } from '../monitoring/monthly/grant-request-limit-record.ts';
import { runScanAttempt } from './run-attempt.ts';
import { LATE_FREE_PREVIEW_JOB_TYPE } from './late-free-preview-job.ts';
import { runLateFreePreview } from './late-free-preview.ts';
import {
  finishLateJob,
  recordLatePreviewFailure,
  type LateOutcome,
} from './late-free-preview-state.ts';

// The current runtime has one in-process queue drain and HTTP enqueue path.
// Keeping active scan IDs shared between both paths closes the retry window in
// which a job is briefly Pending while its original process is still alive.
const activeScanIds = new Set<string>();

export interface ScanProcessResult {
  readonly scanId: string;
  /** Null only with outcome `Deleted`: the scan no longer exists. */
  readonly status: ScanRuntimeStatus | null;
  /**
   * `Deleted`: the scan was removed while its late Free AI answer was queued or
   * running (retention, or deletion of its profile); nothing was left to run.
   */
  readonly outcome: 'Completed' | 'Partial' | 'Failed' | 'Cancelled' | 'Queued' | 'Deleted';
  readonly refundId: string | null;
}

/**
 * Claims and executes one named scan. A platform retry is re-queued and then
 * claimed again in the same call so a local dev checkout eventually settles
 * without requiring a second HTTP request.
 */
export async function processScan(deps: WorkerDeps, scanId: string): Promise<ScanProcessResult> {
  if (activeScanIds.has(scanId)) {
    const activeScan = await deps.prisma.scan.findUnique({ where: { id: scanId } });
    if (activeScan === null) {
      throw new Error(`processScan: scan ${scanId} not found`);
    }
    return resultFromExisting(scanId, activeScan.status as ScanRuntimeStatus);
  }
  const job = await claimJobForScan(deps.prisma, scanId, new Date());
  if (job === null) {
    const scan = await deps.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      throw new Error(`processScan: scan ${scanId} not found`);
    }
    return resultFromExisting(scanId, scan.status as ScanRuntimeStatus);
  }
  return processClaimedJob(deps, job.jobId, job.scanId, job.type);
}

/** Claims the oldest pending job and executes it; null means the queue is idle. */
export async function processNextJob(deps: WorkerDeps): Promise<ScanProcessResult | null> {
  const job = await claimNextJob(deps.prisma, new Date(), activeScanIds);
  return job === null ? null : processClaimedJob(deps, job.jobId, job.scanId, job.type);
}

/** Drains all currently pending jobs. Useful for CLI/CI and integration tests. */
export async function processPendingJobs(deps: WorkerDeps): Promise<readonly ScanProcessResult[]> {
  const results: ScanProcessResult[] = [];
  for (;;) {
    const result = await processNextJob(deps);
    if (result === null) {
      return results;
    }
    results.push(result);
  }
}

interface ClaimedScanJob {
  readonly jobId: string;
  readonly scanId: string;
  readonly type: string;
}

async function claimJobForScan(
  prisma: PrismaClient,
  scanId: string,
  now: Date,
): Promise<ClaimedScanJob | null> {
  const job = await prisma.job.findUnique({ where: { scanId } });
  if (job === null) {
    throw new Error(`processScan: scan ${scanId} has no job`);
  }
  const { count } = await prisma.job.updateMany({
    where: { id: job.id, status: 'Pending' },
    data: {
      status: 'Claimed',
      claimedAt: now,
      leaseUntil: new Date(now.getTime() + JOB_LEASE_MS),
      attempts: { increment: 1 },
    },
  });
  return count === 1 ? { jobId: job.id, scanId: job.scanId, type: job.type } : null;
}

async function processClaimedJob(
  deps: WorkerDeps,
  jobId: string,
  scanId: string,
  jobType: string,
): Promise<ScanProcessResult> {
  const { prisma, logger } = deps;
  activeScanIds.add(scanId);
  let activeJobId = jobId;
  // Set for the one loop turn that follows an ExternalRetryGranted outcome:
  // that retry is a replacement of the result, not a continuation of it.
  let externalRetry = false;
  const leaseTimer = setInterval(
    () => {
      void refreshJobLease(prisma, activeJobId).catch((error: unknown) => {
        logger.warn('scan job lease refresh failed', {
          scanId,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        });
      });
    },
    Math.max(1_000, Math.floor(JOB_LEASE_MS / 3)),
  );
  leaseTimer.unref();
  try {
    if (jobType === LATE_FREE_PREVIEW_JOB_TYPE) {
      return await processLateFreePreview(deps, activeJobId, scanId);
    }
    for (;;) {
      const scan = await prisma.scan.findUnique({ where: { id: scanId } });
      if (scan === null) {
        throw new Error(`worker: scan ${scanId} not found`);
      }
      const blocked = await billingDenialOf(prisma, scan.id, deps.now?.() ?? new Date());
      if (blocked === 'grant-void') {
        // A voided grant has no purchase to reconcile: nothing will ever pay for this scan,
        // so it ends here instead of staying queued for ever.
        return await finishVoidGrantScan(prisma, scan, activeJobId, deps.now?.());
      }
      if (blocked !== null) {
        // A refund/dispute/void overlay must not consume the paid job. The scan is
        // left in its current state for the billing/admin reconciliation flow.
        await finishJob(prisma, activeJobId);
        return resultFromExisting(scanId, scan.status as ScanRuntimeStatus);
      }
      if (!isPlan(scan.plan)) {
        // A retired plan (stored-plan.ts) is read-only: it has no tariff or
        // module plan to run against, so the job is closed and the scan is left
        // exactly as it was rather than started, resumed or failed.
        logger.warn('scan of a retired plan is not run', { scanId, plan: scan.plan });
        await finishJob(prisma, activeJobId);
        return resultFromExisting(scanId, scan.status as ScanRuntimeStatus);
      }
      const status = scan.status as ScanRuntimeStatus;
      if (status === 'Pending') {
        // Losing this compare-and-set means a cancel took the scan between the
        // read above and here. The re-read below settles the job against
        // whatever won instead of throwing out of the loop with the job still
        // claimed.
        await tryTransitionScan(prisma, scanId, 'Pending', 'Queued', deps.now?.());
      }
      const afterQueue = await prisma.scan.findUnique({ where: { id: scanId } });
      if (afterQueue === null) {
        throw new Error(`worker: scan ${scanId} disappeared after queueing`);
      }
      if (afterQueue.status === 'Cancelled' || afterQueue.status === 'Completed') {
        await finishJob(prisma, activeJobId);
        return resultFromExisting(scanId, afterQueue.status as ScanRuntimeStatus);
      }
      if (afterQueue.status === 'Queued') {
        // A user cancel can land between the read above and this transition.
        // The CAS is the arbiter: losing it means the scan is no longer ours to
        // start, and the job is closed against whatever state actually won.
        if (!(await tryTransitionScan(prisma, scanId, 'Queued', 'Running', deps.now?.()))) {
          const current = await prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
          await finishJob(prisma, activeJobId);
          return resultFromExisting(scanId, current.status as ScanRuntimeStatus);
        }
      }

      // Two readers of the same fact, because they answer different questions.
      // The watcher owns the AbortSignal that reaches safe-fetch and the AI
      // adapters, so a cancel stops the request already on the wire; the stop
      // watcher is what the attempt consults at stage boundaries.
      const stopWatcher = new ScanStopWatcher(prisma, scanId, deps.stopPollMs);
      const cancellation = watchScanCancellation(prisma, scanId, {
        onPollError: (error: unknown) =>
          logger.warn('cancellation poll failed', { scanId, error: String(error) }),
      });
      try {
        // A cancel that landed between the CAS above and this line must be seen
        // before the first network request, not one poll interval later.
        await cancellation.ready;
        const now = deps.now?.() ?? new Date();
        const resumeFrom = await loadScanCheckpoint(prisma, scanId, now);
        // A checkpoint written by a process that stopped mid-run is read here:
        // after a restart the job is requeued and this is what stops the
        // finished stages being run again; an expired or missing one just
        // means a fresh crawl.
        const facts = await runScanAttempt(deps, scanId, {
          ...(moduleFromRetryJob(jobType) !== undefined
            ? { retryModule: moduleFromRetryJob(jobType) }
            : {}),
          signal: cancellation.signal,
          control: {
            resumeFrom,
            // The external retry the customer was granted after a Partial run
            // is the one attempt that replaces the previous result outright;
            // every other one continues what already settled.
            replacesPreviousResult: externalRetry,
            isStopRequested: () => stopWatcher.isStopRequested(),
            save: (state: ScanCheckpointState) =>
              saveScanCheckpoint(prisma, {
                scanId,
                accountId: scan.accountId,
                state,
                now: deps.now?.() ?? new Date(),
              }),
          },
        });
        if (facts.stopped) {
          // Only a cancellation stops an attempt now. An attempt that reports a
          // stop the scan row does not confirm is not a result to settle: it
          // falls through to the failure branch below like any other defect.
          if ((await stopWatcher.refresh()) || (await isCancelled(prisma, scanId))) {
            return await finishCancelledScan(prisma, scanId, activeJobId);
          }
          throw new Error(`worker: attempt for ${scanId} stopped without a cancellation`);
        }
        if (await isCancelled(prisma, scanId)) {
          // The attempt finished its last phase just as the cancel landed.
          // resolveScanOutcome only terminalizes Running scans; calling it here
          // is what used to throw and leave the job unfinished.
          return await finishCancelledScan(prisma, scanId, activeJobId);
        }
        // The limit this attempt ran with, written down before any report can work it out again.
        // A failed write must not turn a finished scan into a platform failure that crawls again;
        // the readers fall back to the limit computed today.
        try {
          await recordGrantRequestLimit(prisma, scan, {
            operatorAiRequestLimit: deps.grantSpend?.requestLimit ?? null,
            ranAssistantModule: runsAssistantModule(scan.plan, moduleFromRetryJob(jobType)),
          });
        } catch (error) {
          logger.warn('grant request limit not recorded', {
            scanId,
            error: error instanceof Error ? error.name : 'UnknownError',
            ...(error instanceof Prisma.PrismaClientKnownRequestError ? { code: error.code } : {}),
          });
        }
        const outcome = await resolveScanOutcome(prisma, scanId);
        if (outcome.kind === 'ExternalRetryGranted') {
          // The retry is represented as a real Partial→Running budget in the
          // state machine. runScanAttempt starts by replacing the old snapshot.
          externalRetry = true;
          continue;
        }
        externalRetry = false;

        await persistUnavailableModules(prisma, scanId);
        await persistAnalyticsModule(deps, scanId, facts.analyticsPages);
        // The run settled, so its checkpoint describes nothing that can be
        // resumed. Removing it here is also what keeps the table bounded by the
        // number of *unfinished* scans rather than by every scan ever run.
        await clearScanCheckpoint(prisma, scanId);
        await clearCrawlEvidence(prisma, scanId);
        if (outcome.kind === 'Completed') {
          const completed = await prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
          const onUnreadableCoverage = unreadableCoverageLogger(deps, scanId);
          await markResolvedAgainstPrevious(
            prisma,
            completed,
            await runCoverageOf(prisma, completed, onUnreadableCoverage),
            { onUnreadableCoverage },
          );
          await pruneOldCoverageProofs(deps, completed);
        }
        await finishJob(prisma, activeJobId);
        await markGrantCompleted(prisma, scan.monitoringGrantKey);
        // The refund record is the whole outcome here. Creem mails the buyer
        // when the refund it was issued from actually moves money, so a second
        // message from us only announced a payout we had not made yet.
        return {
          scanId,
          status: outcome.kind,
          outcome: outcome.kind,
          refundId: outcome.kind === 'Failed' ? (outcome.refund?.id ?? null) : null,
        };
      } catch (error) {
        const current = await prisma.scan.findUnique({ where: { id: scanId } });
        if (current === null) {
          throw new Error(`worker: scan ${scanId} disappeared after execution failure`, {
            cause: error,
          });
        }
        const decision = decideAfterFailedAttempt({
          error,
          currentStatus: current.status,
          platformRetryCount: current.platformRetryCount,
        });
        // A cancelled scan did exactly what the user asked for. Treating it as
        // a platform failure was the whole defect: it logged an error, tried
        // Running→Failed, then spent the free platform retry on Failed→Queued
        // from a state the machine does not allow, and the job never finished.
        if (decision.kind === 'cancelled') {
          logger.info('scan cancelled during execution', { scanId });
          return await finishCancelledScan(prisma, scanId, activeJobId);
        }
        logger.error(
          'scan execution failed',
          {
            scanId,
            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          },
          error,
        );
        if (current.status === 'Running') {
          await transitionScan(prisma, scanId, 'Running', 'Failed', {
            statusReason: 'PlatformFailure',
            now: deps.now?.(),
          });
        }
        const failed = await prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
        if (failed.platformRetryCount < 1) {
          // A platform retry re-crawls: the checkpoint and the stored pages go,
          // because the failure may be in what they describe and a fresh read
          // of the site is cheap. What does *not* go is the modules that
          // already settled — an AI stage that completed was paid for, and
          // running it again because an unrelated stage crashed would charge
          // the customer twice for one scan. The retry keeps the scan's own
          // `startedAt` for the same reason, so those findings stay inside the
          // lifetime the export contract requires them to be in.
          await clearScanCheckpoint(prisma, scanId);
          await clearCrawlEvidence(prisma, scanId);
          externalRetry = false;
          await transitionScan(prisma, scanId, 'Failed', 'Queued', { now: deps.now?.() });
          const claimed = await requeueAndClaimJob(
            prisma,
            activeJobId,
            scanId,
            jobType,
            deps.now?.() ?? new Date(),
          );
          if (claimed === null) {
            throw new Error(`platform retry for ${scanId} could not be claimed`, { cause: error });
          }
          activeJobId = claimed.jobId;
          jobType = claimed.type;
          continue;
        }
        await terminalizeIncompleteModules(prisma, scanId);
        await clearScanCheckpoint(prisma, scanId);
        await clearCrawlEvidence(prisma, scanId);
        const refund =
          failed.purchaseId === null
            ? null
            : (await requestRefund(prisma, failed.purchaseId, 'PLATFORM_FAILURE_AFTER_RETRY'))
                .record;
        await finishJob(prisma, activeJobId);
        return {
          scanId,
          status: 'Failed',
          outcome: 'Failed',
          refundId: refund?.id ?? null,
        };
      } finally {
        stopWatcher.close();
        cancellation.stop();
      }
    }
  } finally {
    clearInterval(leaseTimer);
    activeScanIds.delete(scanId);
  }
}

/**
 * The late Free AI preview a finished Free report asked for (D-236).
 *
 * It runs beside the scan, not through it: the scan stays terminal, so none of
 * the outcome, refund, coverage or retry machinery above is touched, and no
 * second "finished" result is produced. The attempt ends one of three ways
 * (late-free-preview-state.ts `LateOutcome`):
 *  - `released`: it failed before anything was sent, handed the claim back and
 *    closed its own job;
 *  - `held`: another attempt holds the provider step, so the GEO row and the
 *    job are left to it, untouched;
 *  - `settled`: its ending is on the GEO row (the winner records its own
 *    failure), and the job is closed here.
 */
async function processLateFreePreview(
  deps: WorkerDeps,
  jobId: string,
  scanId: string,
): Promise<ScanProcessResult> {
  const { prisma, logger } = deps;
  let outcome: LateOutcome;
  try {
    outcome = await runLateFreePreview(deps, scanId, jobId);
  } catch (error) {
    logger.error(
      'late free AI preview failed',
      {
        scanId,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      },
      error,
    );
    outcome = await recordLatePreviewFailure(prisma, {
      scanId,
      jobId,
      now: deps.now?.() ?? new Date(),
    });
  }
  // A released claim closed its own job; a held one is another attempt's.
  if (outcome === 'settled') await finishLateJob(prisma, jobId);
  const scan = await prisma.scan.findUnique({ where: { id: scanId }, select: { status: true } });
  if (scan === null) return { scanId, status: null, outcome: 'Deleted', refundId: null };
  return resultFromExisting(scanId, scan.status as ScanRuntimeStatus);
}

/** Атомарный переход; false — гонку выиграл кто-то другой (отмена). */
async function tryTransitionScan(
  prisma: PrismaClient,
  scanId: string,
  from: ScanRuntimeStatus,
  to: ScanRuntimeStatus,
  now: Date | undefined,
): Promise<boolean> {
  try {
    await transitionScan(prisma, scanId, from, to, { now });
    return true;
  } catch (error) {
    if (error instanceof InvalidTransitionError) {
      return false;
    }
    throw error;
  }
}

async function isCancelled(prisma: PrismaClient, scanId: string): Promise<boolean> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId }, select: { status: true } });
  return scan?.status === 'Cancelled';
}

/**
 * Чистое завершение отменённого прогона.
 *
 * Скан уже в терминальном Cancelled (перевод делает cancelScan), поэтому здесь
 * остаётся закрыть недоработанные модули и сам job. Ни refund, ни platform
 * retry: отмена после постановки в очередь по §18 — использованный прогон, а
 * не сбой платформы. Модули, успевшие отработать, сохраняют свои результаты.
 */
async function finishCancelledScan(
  prisma: PrismaClient,
  scanId: string,
  jobId: string,
): Promise<ScanProcessResult> {
  await terminalizeIncompleteModules(prisma, scanId, 'ScanCancelled');
  await finishJob(prisma, jobId);
  // Отмена терминальна: продолжать этот скан уже нечем, поэтому checkpoint и
  // накопленные страницы — мусор, который иначе дожидался бы TTL.
  await clearScanCheckpoint(prisma, scanId);
  await clearCrawlEvidence(prisma, scanId);
  return { scanId, status: 'Cancelled', outcome: 'Cancelled', refundId: null };
}

/**
 * Покрытие прогона для политики Resolved: что реально проверено (§14).
 *
 * Читается из строк модулей этого же скана, а не из памяти попытки: module retry
 * переигрывает одну секцию, и покрытие остальных должно остаться тем, что они
 * записали, когда работали.
 */
async function runCoverageOf(
  prisma: PrismaClient,
  scan: Scan,
  onUnreadableCoverage: UnreadableCoverage,
): Promise<RunCoverage> {
  const modules = await prisma.scanModule.findMany({
    where: { scanId: scan.id, runtimeStatus: 'Completed', usableOutput: true },
    select: { module: true },
  });
  return {
    coverageByRule: (await loadScanCoverage(prisma, scan.id, onUnreadableCoverage)).byRule,
    completedModules: new Set(modules.map((module) => module.module)),
    rulesetVersion: scan.rulesetVersion,
  };
}

/**
 * Доказательства покрытия старых сканов профиля после разбора Resolved.
 *
 * Политика читает ровно одно прошлое покрытие — предыдущего завершённого
 * Complete-скана, — поэтому всё, что старше двух последних завершённых, уже
 * никем не будет прочитано (run-coverage.ts). Только что записанное
 * доказательство самого скана уборка не трогает: он передаётся ей явно.
 * Уборка идёт после разбора и не роняет прогон: скан уже завершён, а неудачную
 * уборку повторит следующий.
 */
async function pruneOldCoverageProofs(deps: WorkerDeps, scan: Scan): Promise<void> {
  try {
    const removed = await pruneCoverageProofs(deps.prisma, scan);
    if (removed > 0) {
      deps.logger.info('coverage proofs pruned', { scanId: scan.id, removed });
    }
  } catch (error) {
    deps.logger.warn('coverage proof pruning failed', {
      scanId: scan.id,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  }
}

/**
 * Непригодное доказательство покрытия не роняет скан: находка просто остаётся
 * открытой (консервативная сторона ошибки). Но и молчать об этом нельзя — это
 * либо повреждённая метадата модуля, либо обход крупнее лимита доказательства.
 */
function unreadableCoverageLogger(deps: WorkerDeps, scanId: string): UnreadableCoverage {
  return ({ module, problem }) =>
    deps.logger.warn('scan module coverage proof is unusable', { scanId, module, problem });
}

/**
 * Закрывает модули, не дошедшие до собственной записи (отмена или сбой).
 *
 * §575: незавершённые проверки баллов не получают, а завершённая часть
 * сохраняется как `Partial`; модуль, не закрывший ни одной применимой проверки,
 * становится `Unavailable`. Поэтому строка, успевшая записать свои счётчики,
 * сохраняет их, а не обнуляется до «ничего не было». Модули, которые пишут
 * результат целиком (правила) либо сами сохраняют частичный результат до
 * прерывания (GEO, UX), сюда приходят с нулём завершённых проверок и
 * терминализируются как Unavailable.
 */
async function terminalizeIncompleteModules(
  prisma: PrismaClient,
  scanId: string,
  statusReason = 'PlatformFailureBeforeCompletion',
): Promise<void> {
  const incomplete = await prisma.scanModule.findMany({
    where: { scanId, runtimeStatus: { in: ['Pending', 'Running'] } },
    select: { module: true, applicableChecks: true, completedApplicableChecks: true },
  });
  for (const module of incomplete) {
    const completed = module.completedApplicableChecks ?? 0;
    // Export semantics require an applicable unavailable module to record at
    // least one attempted check. A module still Pending/Running by definition
    // had at least one check left — a module that had finished all of them
    // would have written its own terminal row — so applicable stays above
    // completed even when the stored denominator says otherwise.
    const applicable = Math.max(module.applicableChecks ?? 1, completed + 1);
    await prisma.scanModule.update({
      where: { scanId_module: { scanId, module: module.module } },
      data: {
        runtimeStatus: completed > 0 ? 'Partial' : 'Unavailable',
        statusReason,
        coverage: completed / applicable,
        score: null,
        applicableChecks: applicable,
        completedApplicableChecks: completed,
        usableOutput: false,
      },
    });
  }
}

function moduleFromRetryJob(jobType: string): string | undefined {
  const prefix = 'module-retry:';
  return jobType.startsWith(prefix) ? jobType.slice(prefix.length) : undefined;
}

/** Whether an attempt runs the assistant module: a module retry runs its one module only. */
function runsAssistantModule(plan: string, retryModule: string | undefined): boolean {
  return retryModule === undefined
    ? modulePlanFor(parsePlan(plan)).geo
    : retryModule === 'AI SEO / GEO';
}

/**
 * Whether a refund, a chargeback or an expired entitlement forbids running this
 * scan. The rule itself lives in billing/report-access.ts, next to the one the
 * read paths apply, so the worker and the API can no longer drift apart.
 */
async function billingDenialOf(
  prisma: PrismaClient,
  scanId: string,
  now: Date,
): Promise<PaidAccessDenial | null> {
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    include: PAID_ACCESS_INCLUDE,
  });
  if (scan === null) {
    return null;
  }
  const denial = paidAccessDenial(scan, { now });
  // A grant scan that is merely out of month, budget or subscription is NOT
  // blocked here: leaving it queued would strand it non-terminal forever. It runs
  // its attempt and the normal outcome path ends it Partial. The ledger does not
  // check the period or the subscription, so what the scan may spend is bounded by
  // the grant's own budget (and the account's row): once that is used up the spend
  // guard refuses every paid call. The same goes for one the cost safeguard holds.
  // Refunds, suspension and a voided grant still stop it.
  return denial === 'grant-inactive' || denial === 'grant-paused' ? null : denial;
}

/**
 * `scan-created` becomes `completed` when the scan's attempt is finalized. Only that move: a
 * grant that was voided meanwhile stays void. Readers judge the scan's own terminal status,
 * so this is bookkeeping for the grant's own state, never an access decision.
 */
async function markGrantCompleted(prisma: PrismaClient, grantId: string | null): Promise<void> {
  if (grantId === null) return;
  await prisma.monthlyScanGrant.updateMany({
    where: { id: grantId, status: 'scan-created' },
    data: { status: 'completed' },
  });
}

/** What a scan of a voided grant says when it is ended without a result. */
export const GRANT_VOID_STATUS_REASON = 'grant-void';

/**
 * Ends the scan of a voided grant: Cancelled, no refund (there is no purchase), no work.
 * A scan that is already terminal keeps its state; only its job is closed. The moves are
 * compare-and-sets, so a user's cancel that lands first wins and the result is the same.
 */
async function finishVoidGrantScan(
  prisma: PrismaClient,
  scan: Scan,
  jobId: string,
  now: Date | undefined,
): Promise<ScanProcessResult> {
  for (const from of ['Pending', 'Queued', 'Running'] as const) {
    if (await tryCancelForVoidGrant(prisma, scan.id, from, now)) {
      return await finishCancelledScan(prisma, scan.id, jobId);
    }
  }
  await finishJob(prisma, jobId);
  const current = await prisma.scan.findUniqueOrThrow({ where: { id: scan.id } });
  return resultFromExisting(scan.id, current.status as ScanRuntimeStatus);
}

async function tryCancelForVoidGrant(
  prisma: PrismaClient,
  scanId: string,
  from: 'Pending' | 'Queued' | 'Running',
  now: Date | undefined,
): Promise<boolean> {
  try {
    await transitionScan(prisma, scanId, from, 'Cancelled', {
      statusReason: GRANT_VOID_STATUS_REASON,
      ...(now === undefined ? {} : { now }),
    });
    return true;
  } catch (error) {
    if (error instanceof InvalidTransitionError) return false;
    throw error;
  }
}

async function persistUnavailableModules(prisma: PrismaClient, scanId: string): Promise<void> {
  const scan = await prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
  for (const stub of modulePlanFor(parsePlan(scan.plan)).stubs) {
    await prisma.scanModule.upsert({
      where: { scanId_module: { scanId, module: stub.module } },
      create: {
        scanId,
        module: stub.module,
        runtimeStatus: stub.runtimeStatus,
        statusReason: stub.statusReason,
        coverage: 0,
        applicableChecks: stub.applicableChecks,
        completedApplicableChecks: 0,
        score: null,
        usableOutput: false,
      },
      update: {
        runtimeStatus: stub.runtimeStatus,
        statusReason: stub.statusReason,
        coverage: 0,
        applicableChecks: stub.applicableChecks,
        completedApplicableChecks: 0,
        score: null,
        usableOutput: false,
      },
    });
  }
}

function resultFromExisting(scanId: string, status: ScanRuntimeStatus): ScanProcessResult {
  const outcome = status === 'Queued' || status === 'Pending' ? 'Queued' : status;
  return {
    scanId,
    status,
    outcome: outcome as ScanProcessResult['outcome'],
    refundId: null,
  };
}
