// Runs the time-driven work of monitoring at a chosen moment, so a QA run can see
// what a week, a month or a year later does without waiting for it.
//
//   node --env-file-if-exists=../../.env scripts/monitoring-qa-clock.ts --now 2027-06-01T12:00:00Z
//
// Without `--weeks` it runs the retention sweep once at `--now`. With it, the
// scheduler ticks and the worker drains the queue under an injected clock that
// starts at `--now` and moves `--step-hours` (default 6) at a time for the given
// number of weeks. That is a backfill with data: every visibility run the weeks
// create is really run, by the fake engines, so the weeks leave answers, results,
// costs and budgets behind (seed the database first with monitoring-qa-seed.ts).
// One line per week is printed:
//
//   ... scripts/monitoring-qa-clock.ts --now 2027-01-11T09:00:00Z --weeks 5 \
//       [--step-hours 6] [--fake-script steady|flip|model-switch|failures|over-bound] \
//       [--fake-switch-week 2027-W03] [--dump-mail <directory>] [--drain-scans]
//
// `--fake-script` picks what the fake engines do (default `steady`): `flip` turns a
// third of the answers around from its week on, `failures` fails some calls,
// `model-switch` changes a model id, `over-bound` reports usage above the bound.
// `flip` and `model-switch` take effect from `--fake-switch-week` (an ISO week key);
// by default that is the week after the one `--now` falls in, so the first week of the
// backfill is the "before" and the change shows from the second.
//
// `--dump-mail <directory>` keeps every email the weeks send in a mock mailbox and writes each
// one as files in that directory (`<n>.meta.json` with the recipient, subject and headers,
// `<n>.txt`, `<n>.html`), so a QA run can read what a customer would have received.
// Every step also runs the notification retry sweeps, as the server's tick does.
//
// `--drain-scans` also runs the queued monthly grant scans after each step, so the scans the
// scheduler creates are really run (by the fake provider, against the fixture origins in
// MONITORING_QA_ORIGIN_MAP) instead of waiting in the queue. Only grant scans: any other
// scan in the database is somebody's real work and is left alone. It is for this QA process only:
// the grant scans it runs crawl loopback origins, which no server process may do.
//
// Providers follow MONITORING_PROVIDERS (QA uses `fake`); the budgets and the
// daily cap are the real ones, so a week that hits a cap shows it. Refuses any
// database that is not on this machine, and `--weeks` refuses to run unless
// MONITORING_PROVIDERS is `fake`: a clock that moves weeks in seconds would
// otherwise pay real providers for every run it creates.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PrismaClient } from '@prisma/client';

import { silentLogger } from '../src/http/logger.ts';
import { processScan } from '../src/orchestrator/worker.ts';
import { withGrantScanWorkerDeps } from '../src/monitoring/server-wiring.ts';
import { monitoringRuntimePlan } from '../src/monitoring/runtime-plan.ts';

import { runRetentionSweep } from '../src/data-retention.ts';
import { MockMailer } from '../src/email/mailer.ts';
import { monitoringTiers, readMonitoringEnv } from '../src/monitoring/config.ts';
import { fixedClock } from '../src/monitoring/clock.ts';
import { pendingGrantScanJobWhere } from '../src/monitoring/monthly/grant-scan-selection.ts';
import {
  FAKE_SCRIPT_NAMES,
  fakeScript,
  isFakeScriptName,
  type FakeEngineScript,
} from '../src/monitoring/runs/fake-engines.ts';
import { providerRateLimiter } from '../src/monitoring/queue/provider-limiter.ts';
import { isoWeekKey } from '../src/monitoring/scheduler/periods.ts';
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

function readFakeScript(args: readonly string[], start: Date): FakeEngineScript {
  const name = readFlag(args, 'fake-script') ?? 'steady';
  if (!isFakeScriptName(name)) {
    throw new Error(`--fake-script must be one of ${FAKE_SCRIPT_NAMES.join(', ')} (got '${name}')`);
  }
  const switchWeek =
    readFlag(args, 'fake-switch-week') ?? isoWeekKey(new Date(start.getTime() + WEEK_MS));
  if (!/^\d{4}-W\d{2}$/.test(switchWeek)) {
    throw new Error(
      `--fake-switch-week must be an ISO week key such as 2027-W03 (got '${switchWeek}')`,
    );
  }
  return fakeScript(name, undefined, switchWeek);
}

/**
 * The seed stamps each subscription's period from its own `--now` (the real time when
 * it has none). A clock started outside that period would find the subscriptions
 * already over (or not begun) and the backfill would run nothing the seed set up, so
 * it stops and says which period to start in.
 */
async function requireStartInsideSeededPeriods(prisma: PrismaClient, start: Date): Promise<void> {
  const outside = await prisma.subscription.findMany({
    where: {
      status: 'active',
      OR: [{ currentPeriodStart: { gt: start } }, { currentPeriodEnd: { lte: start } }],
    },
    select: { id: true, tier: true, currentPeriodStart: true, currentPeriodEnd: true },
    orderBy: { currentPeriodStart: 'asc' },
  });
  if (outside.length === 0) return;
  const periods = outside
    .map(
      (subscription) =>
        `${subscription.tier} ${subscription.currentPeriodStart.toISOString()} .. ` +
        subscription.currentPeriodEnd.toISOString(),
    )
    .join('; ');
  throw new Error(
    `--now ${start.toISOString()} is outside the period of ${String(outside.length)} seeded ` +
      `subscription(s): ${periods}. Start the clock inside the period, or seed again with ` +
      'monitoring-qa-seed.ts --now <the same moment>.',
  );
}

/** Writes the messages a mock mailbox has taken since `written` of them were dumped; returns the new count. */
function dumpNewMail(mailer: MockMailer, directory: string, written: number): number {
  mailer.messages.slice(written).forEach((message, offset) => {
    const name = String(written + offset + 1).padStart(4, '0');
    const meta = {
      to: message.to,
      subject: message.subject,
      headers: 'headers' in message ? message.headers : {},
    };
    writeFileSync(join(directory, `${name}.meta.json`), `${JSON.stringify(meta, null, 2)}\n`);
    writeFileSync(join(directory, `${name}.txt`), message.text);
    writeFileSync(join(directory, `${name}.html`), message.html);
  });
  return mailer.messages.length;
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
  /** Scans the queue ran with `--drain-scans` (the monthly grant scans among them). */
  readonly scansProcessed: number;
  /** Answers asked in the week, and how many of them are usable. */
  readonly answers: number;
  readonly answersOk: number;
  /** What those answers cost, in micro-USD. */
  readonly costMicroUsd: number;
  /** Extra requests (re-asks and paid retries) spent by the runs that ended in the week. */
  readonly extraRequestsUsed: number;
  /** The week's results by how they were settled (single, confirmed, reverted, unconfirmed, no-answer). */
  readonly confirmations: Readonly<Record<string, number>>;
  /** The model each engine answered with in the week's weekly results. */
  readonly modelIds: Readonly<Record<string, readonly string[]>>;
  /** Runs that ended in the week, by status. */
  readonly runStatuses: Readonly<Record<string, number>>;
}

async function readWeekData(prisma: PrismaClient, from: Date, to: Date) {
  const window = { gte: from, lt: to };
  const [answers, answersOk, cost, ended, extra, models, confirmations] = await Promise.all([
    prisma.visibilityAnswer.count({ where: { askedAt: window } }),
    prisma.visibilityAnswer.count({ where: { askedAt: window, status: 'ok' } }),
    prisma.visibilityAnswer.aggregate({ where: { askedAt: window }, _sum: { costMicroUsd: true } }),
    prisma.visibilityRun.groupBy({
      by: ['status'],
      where: { finishedAt: window },
      _count: { _all: true },
    }),
    prisma.visibilityRun.aggregate({
      where: { finishedAt: window },
      _sum: { extraRequestsUsed: true },
    }),
    // Rows are stamped by the database's own clock, so the week is read through the run's
    // finish time, which the injected clock sets.
    prisma.visibilityResult.groupBy({
      by: ['engine', 'modelId'],
      // Weekly only: the monthly rotation is a different cadence and reports on its own.
      where: { run: { finishedAt: window, cadence: 'weekly' } },
      orderBy: [{ engine: 'asc' }, { modelId: 'asc' }],
    }),
    prisma.visibilityResult.groupBy({
      by: ['confirmation'],
      where: { run: { finishedAt: window } },
      _count: { _all: true },
    }),
  ]);
  const modelIds: Record<string, string[]> = {};
  for (const row of models) (modelIds[row.engine] ??= []).push(row.modelId);
  return {
    extraRequestsUsed: extra._sum.extraRequestsUsed ?? 0,
    confirmations: Object.fromEntries(
      confirmations.map((row) => [row.confirmation, row._count._all]),
    ),
    modelIds,
    answers,
    answersOk,
    costMicroUsd: cost._sum.costMicroUsd ?? 0,
    runStatuses: Object.fromEntries(ended.map((row) => [row.status, row._count._all])),
  };
}

/** Runs the queued scans with the grant-scan wiring of the QA process; zero when it is off. */
function scanDrainer(
  prisma: PrismaClient,
  now: () => Date,
  mailer: MockMailer,
  enabled: boolean,
): () => Promise<number> {
  if (!enabled) return () => Promise.resolve(0);
  const deps = withGrantScanWorkerDeps(
    {
      prisma,
      logger: silentLogger,
      now,
      // Grant scans get the fake provider from the wiring; any other scan in this database
      // is somebody's real work and must not be run by a QA clock.
      createAiProvider: () => {
        throw new Error('the QA clock runs grant scans only');
      },
    },
    { plan: monitoringRuntimePlan(process.env), prisma, now, logger: silentLogger, mailer },
  );
  return async () => {
    // Only the queued jobs of grant scans: the queue drain would claim anyone's scan, and a
    // QA clock must never run one that is not its own. Each scan is named, once.
    const ran = new Set<string>();
    for (;;) {
      const next = await prisma.job.findFirst({
        where: pendingGrantScanJobWhere(ran),
        orderBy: { createdAt: 'asc' },
        select: { scanId: true },
      });
      if (next === null) return ran.size;
      ran.add(next.scanId);
      await processScan(deps, next.scanId);
    }
  };
}

async function runWeeks(
  prisma: PrismaClient,
  start: Date,
  weeks: number,
  stepHours: number,
  script: FakeEngineScript,
  dumpMailDirectory: string | null,
  drainScans: boolean,
): Promise<WeekSummary[]> {
  requireFakeProviders(process.env);
  await requireStartInsideSeededPeriods(prisma, start);
  const clock = fixedClock(start);
  const env = readMonitoringEnv(process.env);
  if (env.state === 'invalid') {
    throw new Error(`the MONITORING_* environment is invalid: ${env.problems.join('; ')}`);
  }
  // The limiter waits on a clock of its own: its waits must neither take wall time nor
  // push the QA clock, whose weeks would drift by the time the limiter slept.
  const limiterClock = fixedClock(start);
  const limiter = providerRateLimiter(monitoringTiers(), limiterClock.now, (ms) => {
    limiterClock.advanceMs(ms);
    return Promise.resolve();
  });
  const mailbox = new MockMailer();
  if (dumpMailDirectory !== null) mkdirSync(dumpMailDirectory, { recursive: true });
  let mailDumped = 0;
  const runtime = buildMonitoringRuntime({
    prisma,
    now: clock.now,
    env: env.env,
    fakeScript: script,
    limiter,
    ...(dumpMailDirectory === null ? {} : { mailer: mailbox }),
  });
  if (runtime === null) {
    throw new Error('the monitoring runtime did not start: see the bounds alert in the log above');
  }
  const { scheduler, worker, sweeps } = runtime;
  const drainQueuedScans = scanDrainer(prisma, clock.now, mailbox, drainScans);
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
      scansProcessed: 0,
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
      total.scansProcessed += await drainQueuedScans();
      await sweeps.run();
      if (dumpMailDirectory !== null) {
        mailDumped = dumpNewMail(mailbox, dumpMailDirectory, mailDumped);
      }
      clock.advanceMs(stepHours * HOUR_MS);
    }
    summaries.push({
      week: week + 1,
      from: from.toISOString(),
      ...total,
      ...(await readWeekData(prisma, from, clock.now())),
    });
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
    for (const summary of await runWeeks(
      prisma,
      now,
      weeks,
      stepHours,
      readFakeScript(args, now),
      readFlag(args, 'dump-mail'),
      args.includes('--drain-scans'),
    )) {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Holds the process open until `work` settles. The safe-fetch rate limiter unrefs its wait
 * timer, so in a health crawl it can be the only timer left: Node would then exit with code 0
 * halfway through the weeks, without a word.
 */
async function keptAlive(work: Promise<void>): Promise<void> {
  const keepAlive = setInterval(() => {}, HOUR_MS);
  try {
    await work;
  } finally {
    clearInterval(keepAlive);
  }
}

keptAlive(main()).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
