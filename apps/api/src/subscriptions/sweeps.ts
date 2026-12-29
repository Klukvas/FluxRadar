// The timers of the subscription lifecycle.
//
// Hourly: renewals that may have been missed, access that ended, scheduled
// downgrades that are due, abandoned checkouts, renewal reminders, refund requests
// that could not be sent. Daily: the reconciliation against Creem. Each pass is
// guarded against overlapping itself and logs its own failure; none of them can
// stop the process. Without Creem configured there is nothing to do and no timer.
//
// They run whenever Creem subscriptions are configured, independent of the monitoring
// flag: a customer who paid keeps being renewed, cancelled and refunded correctly even
// if monitoring itself is switched off, and the owner is told about it once.

import type { PrismaClient } from '@prisma/client';

import { describeError } from '../http/logger.ts';
import { runCancelRequests } from './cancel-requests.ts';
import { expireAbandonedCheckouts } from './checkout.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { createMonitoringOffReporter } from './monitoring-off-report.ts';
import { runReconciliation } from './reconciliation.ts';
import { runRefundRequests } from './refunds.ts';
import { sendRenewalReminders } from './renewal-reminder.ts';
import { runRenewalSweep } from './renewal-sweep.ts';
import { runSubscriptionRetention } from './retention.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { defaultSubscriptionRuntime } from './runtime-default.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';

export interface SubscriptionSweepsDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  /** Built from the environment when omitted. */
  readonly runtime?: SubscriptionRuntime | null;
  /**
   * The master monitoring flag. When it is explicitly off, paying subscriptions are reported
   * to the owner. Omitted means "on": nothing to report.
   */
  readonly monitoringEnabled?: boolean;
}

export interface SubscriptionSweeps {
  stop(): void;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** The first pass waits, so a process that restarts in a loop does not hammer Creem. */
const FIRST_HOURLY_DELAY_MS = 60 * 1000;
const FIRST_DAILY_DELAY_MS = 10 * 60 * 1000;

/** One hourly pass; each step is independent, so one failure does not skip the rest. */
export async function runHourlySubscriptionPass(
  runtime: SubscriptionRuntime,
  extraSteps: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [],
): Promise<void> {
  const steps: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    ['cancel requests', () => runCancelRequests(runtime, runSubscriptionEffects)],
    ['renewal sweep', () => runRenewalSweep(runtime)],
    ['downgrade sweep', () => runDowngradeSweep(runtime)],
    ['abandoned checkouts', () => expireAbandonedCheckouts(runtime)],
    ['refund requests', () => runRefundRequests(runtime)],
    ['renewal reminders', () => sendRenewalReminders(runtime)],
    ['retention', () => runSubscriptionRetention(runtime)],
    ...extraSteps,
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      runtime.logger.error(`subscription ${name} failed`, { error: describeError(error) }, error);
    }
  }
}

/** One set of timers per runtime: the process starts them from index.ts, and starting again is a no-op. */
const started = new WeakMap<SubscriptionRuntime, SubscriptionSweeps>();

export function startSubscriptionSweeps(deps: SubscriptionSweepsDeps): SubscriptionSweeps {
  const runtime =
    deps.runtime === undefined ? defaultSubscriptionRuntime(deps.prisma, deps.now) : deps.runtime;
  if (runtime === null) return { stop: () => undefined };
  const running = started.get(runtime);
  if (running !== undefined) return running;
  const timers = startTimers(runtime, deps);
  const sweeps: SubscriptionSweeps = {
    stop: () => {
      timers.stop();
      started.delete(runtime);
    },
  };
  started.set(runtime, sweeps);
  return sweeps;
}

function startTimers(
  runtime: SubscriptionRuntime,
  deps: SubscriptionSweepsDeps,
): SubscriptionSweeps {
  const extraSteps =
    deps.monitoringEnabled === false
      ? ([['monitoring switched off', createMonitoringOffReporter(runtime)]] as const)
      : [];

  const timers: NodeJS.Timeout[] = [];
  const every = (
    name: string,
    firstDelayMs: number,
    intervalMs: number,
    pass: () => Promise<unknown>,
  ): void => {
    let running = false;
    const tick = async (): Promise<void> => {
      if (running) return;
      running = true;
      try {
        await pass();
      } catch (error) {
        runtime.logger.error(`subscription ${name} failed`, { error: describeError(error) }, error);
      } finally {
        running = false;
      }
    };
    const first = setTimeout(() => void tick(), firstDelayMs);
    const repeat = setInterval(() => void tick(), intervalMs);
    first.unref();
    repeat.unref();
    timers.push(first, repeat);
  };

  every('hourly pass', FIRST_HOURLY_DELAY_MS, HOUR_MS, () =>
    runHourlySubscriptionPass(runtime, extraSteps),
  );
  every('reconciliation', FIRST_DAILY_DELAY_MS, DAY_MS, () => runReconciliation(runtime));
  return {
    stop: () => {
      for (const timer of timers) {
        clearTimeout(timer);
        clearInterval(timer);
      }
    },
  };
}
