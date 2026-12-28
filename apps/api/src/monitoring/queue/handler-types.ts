// What a job handler is handed and what it may answer. The worker loop owns the
// claim, the lease and the heartbeat; a handler owns only its own work.

import type { PrismaClient } from '@prisma/client';
import type { AiProvider, SpendLedger } from '@fluxradar/ai';

import type { Mailer } from '../../email/mailer.ts';
import type { ApiLogger } from '../../http/logger.ts';
import type { AlertNotifier } from '../alerts/delivery.ts';
import type { OwnerAlerter } from '../costs/owner-alert.ts';
import type { HealthCrawlOptions } from '../health/health-options.ts';
import type { ClaimedJob } from './job-store.ts';
import type { VisibilityEngines } from '../runs/engines.ts';
import type { ProviderRateLimiter } from './provider-limiter.ts';

export interface JobContext {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  /** Aborted when the process stops or the job's lease was lost to another worker. */
  readonly signal: AbortSignal;
  readonly logger: ApiLogger;
  readonly ledger: SpendLedger;
  readonly limiter: ProviderRateLimiter;
  readonly alerter: OwnerAlerter;
  /** Days a past-due subscription keeps its access: what a handler re-checks entitlement with. */
  readonly graceDays: number;
  /** The engines a visibility run asks: every call through them is guarded and reserved. */
  readonly engines: VisibilityEngines;
  /** Writes a free snapshot's questions; unguarded, so its caller reserves the money. */
  readonly snapshotGeneration?: AiProvider;
  /** False: queued snapshots end without a paid call. Absent counts as on. */
  readonly snapshotEnabled?: boolean;
  /**
   * The last four are optional so a handler test builds a context without them. Absent means:
   * a mailer that sends nothing, a notifier that does nothing, default crawl options and the
   * development frontend origin.
   */
  readonly mailer?: Mailer;
  readonly notifier?: AlertNotifier;
  readonly health?: HealthCrawlOptions;
  readonly frontendOrigin?: string;
}

export type HandlerOutcome =
  | { readonly outcome: 'done' }
  | { readonly outcome: 'skipped'; readonly reason: string }
  /** Wait for `notBefore` and run again within the same period; never a skip. */
  | { readonly outcome: 'deferred'; readonly notBefore: Date; readonly reason: string };

/**
 * A handler that returns nothing is done. One that throws is retried (three
 * attempts); a `SpendLimitReachedError` for the service cap defers the job to
 * the next UTC day instead of counting as a failure.
 */
export type MonitoringJobHandler = (
  job: ClaimedJob,
  context: JobContext,
) => Promise<HandlerOutcome | void>;
