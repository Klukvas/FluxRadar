// The timers of the subscription lifecycle.
//
// Hourly: renewals that may have been missed, access that ended, scheduled
// downgrades that are due, abandoned checkouts, renewal reminders, refund requests
// that could not be sent. Daily: the reconciliation against Creem. Each pass is
// guarded against overlapping itself and logs its own failure; none of them can
// stop the process. Without Creem configured there is nothing to do and no timer.

import type { PrismaClient } from '@prisma/client';

import { describeError } from '../http/logger.ts';
import { expireAbandonedCheckouts } from './checkout.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { runReconciliation } from './reconciliation.ts';
import { runRefundRequests } from './refunds.ts';
import { sendRenewalReminders } from './renewal-reminder.ts';
import { runRenewalSweep } from './renewal-sweep.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { defaultSubscriptionRuntime } from './runtime-default.ts';

export interface SubscriptionSweepsDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  /** Built from the environment when omitted. */
  readonly runtime?: SubscriptionRuntime | null;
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
export async function runHourlySubscriptionPass(runtime: SubscriptionRuntime): Promise<void> {
  const steps: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    ['renewal sweep', () => runRenewalSweep(runtime)],
    ['downgrade sweep', () => runDowngradeSweep(runtime)],
    ['abandoned checkouts', () => expireAbandonedCheckouts(runtime)],
    ['refund requests', () => runRefundRequests(runtime)],
    ['renewal reminders', () => sendRenewalReminders(runtime)],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      runtime.logger.error(`subscription ${name} failed`, { error: describeError(error) }, error);
    }
  }
}

export function startSubscriptionSweeps(deps: SubscriptionSweepsDeps): SubscriptionSweeps {
  const runtime =
    deps.runtime === undefined ? defaultSubscriptionRuntime(deps.prisma, deps.now) : deps.runtime;
  if (runtime === null) return { stop: () => undefined };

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

  every('hourly pass', FIRST_HOURLY_DELAY_MS, HOUR_MS, () => runHourlySubscriptionPass(runtime));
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
