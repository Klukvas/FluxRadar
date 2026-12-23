// Runs the time-driven work of monitoring at a chosen moment, so a QA run can see
// what a week, a month or a year later does without waiting for it.
//
//   node --env-file-if-exists=../../.env scripts/monitoring-qa-clock.ts --now 2027-06-01T12:00:00Z
//
// Without `--weeks` it runs the retention sweep once at `--now`. With it, the
// scheduler ticks and the worker drains the queue under an injected clock that
// starts at `--now` and moves `--step-hours` (default 6) at a time for the given
// number of weeks, then prints one line per week:
//
//   ... scripts/monitoring-qa-clock.ts --now 2027-01-11T09:00:00Z --weeks 5 [--step-hours 6]
//
// Providers follow MONITORING_PROVIDERS (QA uses `fake`); the budgets and the
// daily cap are the real ones, so a week that hits a cap shows it. Refuses any
// database that is not on this machine, and `--weeks` refuses to run unless
// MONITORING_PROVIDERS is `fake`: a clock that moves weeks in seconds would
// otherwise pay real providers for every run it creates.

import { PrismaClient } from '@prisma/client';

import { runRetentionSweep } from '../src/data-retention.ts';
import { readMonitoringEnv } from '../src/monitoring/config.ts';
import { fixedClock } from '../src/monitoring/clock.ts';
import { buildMonitoringRuntime } from '../src/monitoring/scheduler/timers.ts';
import { readFlag, requireLocalDatabaseUrl } from './qa-local-database.ts';

const HOUR_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;

function readDate(args: readonly string[], name: string): Date {
  const raw = readFlag(args, name);
  if (raw === null) throw new Error(`--${name} <ISO date> is required`);
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new Error(`--${name} must be an ISO date`);
  return date;
}

function readCount(args: readonly string[], name: string, fallback: number | null): number | null {
  const raw = readFlag(args, name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`--${name} must be a positive integer`);
  return value;
}

function requireFakeProviders(environment: NodeJS.ProcessEnv): void {
  const providers = environment.MONITORING_PROVIDERS;
  if (providers !== 'fake') {
    throw new Error(
      `--weeks runs the scheduler and worker on a moving clock and needs MONITORING_PROVIDERS=fake (it is ${
        providers === undefined ? 'not set' : `'${providers}'`
      })`,
    );
  }
}

interface WeekSummary {
  readonly week: number;
  readonly from: string;
  readonly ticks: number;
  readonly weeklyRunsCreated: number;
  readonly monthlyRunsCreated: number;
  readonly grantsCreated: number;
  readonly healthJobsCreated: number;
  readonly digestJobsCreated: number;
  readonly jobsProcessed: number;
}

async function runWeeks(
  prisma: PrismaClient,
  start: Date,
  weeks: number,
  stepHours: number,
): Promise<WeekSummary[]> {
  requireFakeProviders(process.env);
  const clock = fixedClock(start);
  const env = readMonitoringEnv(process.env);
  if (env.state === 'invalid') {
    throw new Error(`the MONITORING_* environment is invalid: ${env.problems.join('; ')}`);
  }
  const { scheduler, worker } = buildMonitoringRuntime({ prisma, now: clock.now, env: env.env });
  const summaries: WeekSummary[] = [];
  for (let week = 0; week < weeks; week += 1) {
    const from = clock.now();
    const total = {
      ticks: 0,
      weeklyRunsCreated: 0,
      monthlyRunsCreated: 0,
      grantsCreated: 0,
      healthJobsCreated: 0,
      digestJobsCreated: 0,
      jobsProcessed: 0,
    };
    for (let elapsed = 0; elapsed < WEEK_MS; elapsed += stepHours * HOUR_MS) {
      const tick = await scheduler.tick();
      total.ticks += 1;
      if (tick !== null) {
        total.weeklyRunsCreated += tick.weeklyRunsCreated;
        total.monthlyRunsCreated += tick.monthlyRunsCreated;
        total.grantsCreated += tick.grantsCreated;
        total.healthJobsCreated += tick.healthJobsCreated;
        total.digestJobsCreated += tick.digestJobsCreated;
      }
      total.jobsProcessed += await worker.drain();
      clock.advanceMs(stepHours * HOUR_MS);
    }
    summaries.push({ week: week + 1, from: from.toISOString(), ...total });
  }
  await worker.stop();
  return summaries;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const databaseUrl = requireLocalDatabaseUrl();
  const now = readDate(args, 'now');
  const weeks = readCount(args, 'weeks', null);
  const stepHours = readCount(args, 'step-hours', 6) ?? 6;

  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    if (weeks === null) {
      const result = await runRetentionSweep(prisma, now, null);
      process.stdout.write(`${JSON.stringify({ now: now.toISOString(), retention: result })}\n`);
      return;
    }
    for (const summary of await runWeeks(prisma, now, weeks, stepHours)) {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
