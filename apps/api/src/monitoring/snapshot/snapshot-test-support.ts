// Shared by the free snapshot's database tests: a verified account with a profile,
// the service on an injected clock, and the queue worker with a recorded ledger.

import { randomUUID } from 'node:crypto';

import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  type AiProvider,
  type SpendLedger,
  type SpendScope,
} from '@fluxradar/ai';
import type { MonitoringEngine, SnapshotRequest } from '@fluxradar/contracts';
import { afterEach, beforeEach } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { createMonitoringProvider, createVisibilityEngines } from '../ai-factory.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers, type MonitoringEnv } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import type { JobContext } from '../queue/handler-types.ts';
import { claimNextJob } from '../queue/job-store.ts';
import { handlerRegistry } from '../queue/handlers.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { createMonitoringWorker } from '../queue/worker-loop.ts';
import type { EngineAskInput, VisibilityEngines } from '../runs/engines.ts';
import { fakeScript, type FakeEngineScript } from '../runs/fake-engines.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { createSnapshotService, type SnapshotServiceDeps } from './service.ts';

export const SNAPSHOT_TEST_NOW = '2027-01-20T10:00:00Z';
export const clock = fixedClock(SNAPSHOT_TEST_NOW);
/** Filled before each test; one object so the helpers below see it. */
export const db: TestDb = {} as TestDb;

export function useSnapshotDb(): void {
  beforeEach(async () => {
    Object.assign(db, await createTestDb());
    clock.set(SNAPSHOT_TEST_NOW);
  });
  afterEach(async () => {
    await db.cleanup();
  });
}

export function snapshotEnv(overrides: Record<string, string> = {}): MonitoringEnv {
  const { env } = monitoringRuntimePlan({
    MONITORING_ENABLED: 'true',
    MONITORING_SNAPSHOT_ENABLED: 'true',
    MONITORING_PROVIDERS: 'fake',
    ...overrides,
  });
  if (env === null) throw new Error('the test environment was refused');
  return env;
}

export interface Candidate {
  readonly accountId: string;
  readonly profileId: string;
  readonly domain: string;
}

export async function candidate(
  options: { domain?: string; verified?: boolean; profile?: Record<string, string | null> } = {},
): Promise<Candidate> {
  // Its own registrable domain each time, so the per-domain cap never decides a test by accident.
  const domain = options.domain ?? `https://clinic-${randomUUID().slice(0, 12)}.org`;
  const account = await db.prisma.account.create({
    data: {
      email: `user-${randomUUID()}@example.com`,
      passwordHash: 'test-hash',
      emailVerifiedAt: options.verified === false ? null : clock.now(),
    },
  });
  const profile = await addProfileTo(account.id, domain, options.profile);
  return { accountId: account.id, profileId: profile, domain };
}

export async function addProfileTo(
  accountId: string,
  domain: string,
  fields: Record<string, string | null> = {},
): Promise<string> {
  const profile = await db.prisma.siteProfile.create({
    data: {
      accountId,
      name: 'Smile Clinic',
      domain,
      industry: 'dentistry',
      region: 'Kyiv',
      offerings: 'implants and cleaning',
      language: 'uk',
      ...fields,
    },
  });
  return profile.id;
}

export function requestFor(siteProfileId: string): SnapshotRequest {
  return {
    siteProfileId,
    consent: {
      providers: ['openai', 'perplexity'],
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
    },
  };
}

export function service(
  options: Partial<SnapshotServiceDeps> & { env?: MonitoringEnv } = {},
): ReturnType<typeof createSnapshotService> {
  return createSnapshotService({
    prisma: db.prisma,
    now: clock.now,
    env: snapshotEnv(),
    schedulerOn: true,
    ipSecret: 'test-only-ip-secret',
    ...options,
  });
}

let addresses = 0;

/** A new IPv4 address each time, so the address limit never decides a test by accident. */
export function freshIp(): string {
  addresses += 1;
  return `198.51.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
}

export const post = (who: Candidate, ip = freshIp(), use = service()) =>
  use.create(who.accountId, ip, requestFor(who.profileId));

// ---------------------------------------------------------------------------
// The worker
// ---------------------------------------------------------------------------

export interface Recorded {
  readonly context: JobContext;
  readonly asked: { engine: MonitoringEngine; input: EngineAskInput }[];
  readonly scopes: SpendScope[];
  /** The prompts the generation provider was sent. */
  readonly generations: string[];
}

export interface RecordedOptions {
  readonly script?: FakeEngineScript;
  /** Replaces the fake engines; the test decides what each ask answers. */
  readonly engines?: VisibilityEngines;
  readonly generation?: AiProvider;
  readonly serviceCapMicroUsd?: number;
  readonly snapshotCapMicroUsd?: number;
  readonly signal?: AbortSignal;
}

/** Waiting for a rate-limit token moves the test clock instead of the wall clock. */
const advancingSleep = (ms: number): Promise<void> => {
  clock.advanceMs(ms);
  return Promise.resolve();
};

export function recorded(options: RecordedOptions = {}): Recorded {
  const env = snapshotEnv();
  const tiers = monitoringTiers();
  const limiter = providerRateLimiter(tiers, clock.now, advancingSleep);
  const scopes: SpendScope[] = [];
  const asked: Recorded['asked'] = [];
  const generations: string[] = [];
  const database = new DbSpendLedger({
    prisma: db.prisma,
    now: clock.now,
    dailyCapMicroUsd: options.serviceCapMicroUsd ?? env.dailyCapMicroUsd,
    snapshotDailyCapMicroUsd: options.snapshotCapMicroUsd ?? env.snapshotDailyCapMicroUsd,
    alerter: new RecordingOwnerAlerter(),
    graceDays: env.graceDays,
    tiers,
  });
  const ledger: SpendLedger = {
    reserve: (request) => {
      scopes.push(request.scope);
      return database.reserve(request);
    },
    settle: (reservation, actual) => database.settle(reservation, actual),
    release: (reservation) => database.release(reservation),
  };
  const engines =
    options.engines ??
    createVisibilityEngines({
      prisma: db.prisma,
      mode: 'fake',
      models: env.models,
      limiter,
      ledger,
      logger: silentLogger,
      fakeScript: options.script ?? fakeScript('steady'),
    });
  const writer =
    options.generation ?? createMonitoringProvider({ mode: 'fake', models: env.models, limiter });
  const context: JobContext = {
    prisma: db.prisma,
    now: clock.now,
    signal: options.signal ?? new AbortController().signal,
    logger: silentLogger,
    ledger,
    limiter,
    alerter: new RecordingOwnerAlerter(),
    graceDays: env.graceDays,
    engines: {
      ask: (engine, input) => {
        asked.push({ engine, input });
        return engines.ask(engine, input);
      },
      extract: (input) => engines.extract(input),
    },
    snapshotGeneration: {
      config: writer.config,
      send: (request, promptText, signal) => {
        generations.push(promptText);
        return writer.send(request, promptText, signal);
      },
    },
  };
  return { context, asked, scopes, generations };
}

/** One pass of the real worker over every due job. */
export function drain(context: JobContext): Promise<number> {
  return createMonitoringWorker({
    handlers: handlerRegistry(),
    context,
    concurrency: 1,
    logger: silentLogger,
    graceDays: context.graceDays,
  }).drain();
}

/** A verified account with one snapshot waiting for its job. */
export async function queued() {
  const who = await candidate();
  const view = await post(who);
  return { who, id: view.id };
}

/** The snapshot job as a worker holds it; `attempts` overrides how many it has had. */
export async function claimed(attempts?: number) {
  const job = await claimNextJob(db.prisma, clock.now(), ['visibility-snapshot']);
  if (job === null) throw new Error('no snapshot job is due');
  return attempts === undefined ? job : { ...job, attempts };
}

export const storedSnapshot = (id: string) =>
  db.prisma.visibilitySnapshot.findUniqueOrThrow({ where: { id } });
export const storedJob = (snapshotId: string) =>
  db.prisma.monitoringJob.findUniqueOrThrow({ where: { dedupKey: `snapshot:${snapshotId}` } });
export const claimCounts = async () => ({
  account: await db.prisma.visibilitySnapshotAccountClaim.count(),
  domain: await db.prisma.visibilitySnapshotClaim.count(),
});
