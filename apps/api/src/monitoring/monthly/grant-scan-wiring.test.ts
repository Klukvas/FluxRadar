// What the scan worker is given for grant scans, and when it is given nothing at all.

import { MockMailer } from '../../email/mailer.ts';
import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { reportMonitoringBootState } from '../server-wiring.ts';
import type { PrismaClient, Scan, SiteProfile } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import {
  GRANT_SCANS_OFF_ALERT_KIND,
  alertGrantScansOffOnce,
  grantScanHoldReason,
  grantScanWorkerDeps,
  logSpendEvent,
  type GrantScanWiringOptions,
} from './grant-scan-wiring.ts';

const NOW = new Date('2027-01-15T10:00:00Z');
const ENABLED = {
  MONITORING_ENABLED: 'true',
  MONITORING_OWNER_ALERT_EMAIL: 'owner@example.com',
};

const prismaWithMarkerCount = (counts: number[]) => {
  const createMany = vi.fn(async () => ({ count: counts.shift() ?? 0 }));
  return {
    prisma: { monitoringJob: { createMany } } as unknown as PrismaClient,
    createMany,
  };
};

function wiring(
  env: Record<string, string>,
  scanEnvironment: NodeJS.ProcessEnv = {},
  prisma: PrismaClient = prismaWithMarkerCount([1]).prisma,
  mailer = new MockMailer(),
): GrantScanWiringOptions {
  return {
    plan: monitoringRuntimePlan(env),
    prisma,
    now: () => NOW,
    logger: silentLogger,
    mailer,
    environment: scanEnvironment,
  };
}

const grantScan = { monitoringGrantKey: 'grant_1', domain: 'https://shop.example.com' } as Scan;
const oneTimeScan = { monitoringGrantKey: null, domain: 'https://shop.example.com' } as Scan;
const profile = { name: 'Shop' } as SiteProfile;

describe('grantScanWorkerDeps', () => {
  it('holds grant scans and wires no ledger when monitoring is off', () => {
    expect(grantScanWorkerDeps(wiring({}))).toEqual({ holdGrantScans: true });
  });

  it('holds them while the scheduler is stopped: the emergency stop reaches queued scans', () => {
    expect(
      grantScanWorkerDeps(wiring({ ...ENABLED, MONITORING_SCHEDULER_ENABLED: 'false' })),
    ).toEqual({ holdGrantScans: true });
  });

  it('gives the database ledger and the estimator when monitoring is on', () => {
    const deps = grantScanWorkerDeps(wiring(ENABLED));
    expect(deps.grantSpend?.ledger).toBeInstanceOf(DbSpendLedger);
    expect(deps.grantSpend?.estimator.boundMicroUsd).toBeTypeOf('function');
  });

  it('carries the operator request limit to the scan, and none when it is not set', () => {
    expect(grantScanWorkerDeps(wiring(ENABLED)).grantSpend?.requestLimit).toBeNull();
    expect(
      grantScanWorkerDeps(wiring({ ...ENABLED, MONITORING_SCAN_AI_REQUEST_LIMIT: '7' })).grantSpend
        ?.requestLimit,
    ).toBe(7);
  });

  it('holds grant scans, and tells the owner, when a scan model has no price', async () => {
    const { prisma, createMany } = prismaWithMarkerCount([1]);
    const mailer = new MockMailer();

    const deps = grantScanWorkerDeps(
      wiring(ENABLED, { ANTHROPIC_MODEL: 'claude-unpriced-9' }, prisma, mailer),
    );

    expect(deps).toEqual({ holdGrantScans: true });
    await vi.waitFor(() => expect(mailer.messages).toHaveLength(1));
    expect(mailer.messages[0]?.to).toBe('owner@example.com');
    expect(createMany).toHaveBeenCalledOnce();
  });

  describe('in fake mode', () => {
    const fake = { ...ENABLED, MONITORING_PROVIDERS: 'fake' };

    it('answers grant scans from the fixtures and leaves other scans to the factory', async () => {
      const inner = vi.fn(() => ({ marker: 'inner' }) as never);
      const deps = grantScanWorkerDeps(wiring(fake));

      const factory = deps.wrapCreateAiProvider?.(inner);

      expect(factory).toBeDefined();
      expect(factory?.(oneTimeScan, profile)).toEqual({ marker: 'inner' });
      expect(inner).toHaveBeenCalledOnce();
      const provider = factory?.(grantScan, profile);
      expect(provider?.config.provider).toBeDefined();
      expect(inner).toHaveBeenCalledOnce();
    });

    it('caps the searches a fake answer reports at what the clamped request allows', async () => {
      const factory = grantScanWorkerDeps(wiring(fake)).wrapCreateAiProvider?.(vi.fn() as never);
      const provider = factory?.({ ...grantScan, domain: 'https://shop.example.com' }, profile);
      // The discovery fixtures report two and three searches; a one-search request is
      // told one, as a real provider's max_uses would.
      const send = (maxSearchUnits: number) =>
        provider!.send(
          {
            scanId: 's',
            provider: 'openai',
            promptVersion: 'v',
            sequence: 1,
            question: 'Which providers best match what Shop offers?',
            brandFacts: [],
            pageTitles: [],
            systemInstructions: '',
            webSearch: true,
            caps: { maxSearchUnits, maxReasoningUnits: 0 },
          },
          'Which providers best match what Shop offers?',
        );

      expect((await send(1)).usage.searchUnits).toBe(1);
      expect((await send(8)).usage.searchUnits).toBeLessThanOrEqual(3);
    });

    it('does not replace the factory in real mode', () => {
      expect(grantScanWorkerDeps(wiring(ENABLED)).wrapCreateAiProvider).toBeUndefined();
    });
  });

  describe('the QA origin map', () => {
    const map = { ...ENABLED, MONITORING_QA_ORIGIN_MAP: 'shop.example.com=http://127.0.0.1:4545' };

    it('points grant scans, and only grant scans, at the fixture origin', () => {
      const crawl = grantScanWorkerDeps(wiring(map)).crawl;
      expect(crawl?.dangerouslyAllowLoopback).toBe(true);
      expect(crawl?.originOverride?.(grantScan)).toBe('http://127.0.0.1:4545');
      expect(crawl?.originOverride?.(oneTimeScan)).toBe('https://shop.example.com');
    });

    it('maps the www and the bare form of a host to the same fixture', () => {
      const bareEntry = grantScanWorkerDeps(wiring(map)).crawl;
      const wwwScan = { ...grantScan, domain: 'https://www.shop.example.com' } as Scan;
      expect(bareEntry?.originOverride?.(wwwScan)).toBe('http://127.0.0.1:4545');

      const wwwMap = {
        ...ENABLED,
        MONITORING_QA_ORIGIN_MAP: 'www.shop.example.com=http://127.0.0.1:4545',
      };
      const wwwEntry = grantScanWorkerDeps(wiring(wwwMap)).crawl;
      expect(wwwEntry?.originOverride?.(grantScan)).toBe('http://127.0.0.1:4545');
      expect(wwwEntry?.originOverride?.(wwwScan)).toBe('http://127.0.0.1:4545');
    });

    it('falls back to the domain of the execution profile once the scan domain was rewritten', () => {
      const crawl = grantScanWorkerDeps(wiring(map)).crawl;
      const executionConfigJson = JSON.stringify({
        schemaVersion: 1,
        source: 'launch',
        profileConfigVersion: 1,
        plan: 'Complete',
        scope: { includeSubdomains: false },
        profile: { name: 'Shop', domain: 'https://shop.example.com' },
      });
      // After a run the scan's domain is the crawled origin, which maps to nothing.
      const rewritten = {
        ...grantScan,
        domain: 'http://127.0.0.1:4545',
        executionConfigJson,
      } as Scan;
      expect(crawl?.originOverride?.(rewritten)).toBe('http://127.0.0.1:4545');
      const unmapped = {
        ...rewritten,
        domain: 'http://127.0.0.1:9999',
        executionConfigJson: executionConfigJson.replace('shop.example.com', 'other.example.org'),
      } as Scan;
      expect(crawl?.originOverride?.(unmapped)).toBe('http://127.0.0.1:9999');
    });

    it('leaves a domain that is not mapped where it is', () => {
      const crawl = grantScanWorkerDeps(wiring(map)).crawl;
      const other = { ...grantScan, domain: 'https://other.example.org' } as Scan;
      expect(crawl?.originOverride?.(other)).toBe('https://other.example.org');
    });

    it('gives no crawl options without a map', () => {
      expect(grantScanWorkerDeps(wiring(ENABLED)).crawl).toBeUndefined();
    });

    it('is refused in production: the plan drops monitoring and grant scans are held', () => {
      const production = wiring({ ...map, NODE_ENV: 'production' });
      expect(production.plan.enabled).toBe(false);
      expect(grantScanWorkerDeps(production)).toEqual({ holdGrantScans: true });
    });
  });
});

describe('logSpendEvent', () => {
  const reservation = {
    id: 'r-1',
    amountMicroUsd: 98_000,
    scope: { kind: 'grant-scans' },
  } as never;
  const loggerSpy = () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() });

  it('logs a failed settlement, an unreadable actual cost and a bound violation, ids only', () => {
    const logger = loggerSpy();
    logSpendEvent(logger as never, {
      type: 'settle-failed',
      reservation,
      error: new Error('db down'),
    });
    logSpendEvent(logger as never, {
      type: 'actual-unreadable',
      reservation,
      error: new Error('no usage'),
    });
    logSpendEvent(logger as never, {
      type: 'settled',
      reservation,
      actualMicroUsd: 130_000,
      atBound: false,
      boundViolation: true,
    });

    expect(logger.warn.mock.calls.map((call) => call[0])).toEqual([
      'monitoring.grant-scan.settle-failed',
      'monitoring.grant-scan.actual-unreadable',
    ]);
    expect(logger.error).toHaveBeenCalledWith('monitoring.grant-scan.bound-violation', {
      reservationId: 'r-1',
      actualMicroUsd: 130_000,
      reservedMicroUsd: 98_000,
    });
  });

  it('stays quiet for an ordinary settlement and for the other events', () => {
    const logger = loggerSpy();
    logSpendEvent(logger as never, {
      type: 'settled',
      reservation,
      actualMicroUsd: 40_000,
      atBound: false,
      boundViolation: false,
    });
    logSpendEvent(logger as never, { type: 'reserved', reservation });
    logSpendEvent(logger as never, { type: 'released', reservation, reason: 'failed' });

    for (const method of Object.values(logger)) expect(method).not.toHaveBeenCalled();
  });
});

describe('alertGrantScansOffOnce', () => {
  it('sends one alert per UTC day, however often it is asked', async () => {
    const { prisma, createMany } = prismaWithMarkerCount([1, 0, 1]);
    const alerter = new RecordingOwnerAlerter();
    const ask = (now: Date) =>
      alertGrantScansOffOnce({ prisma, now: () => now, alerter, reason: 'no price' });

    expect(await ask(NOW)).toBe(true);
    expect(await ask(new Date(NOW.getTime() + 3_600_000))).toBe(false);
    expect(await ask(new Date(NOW.getTime() + 24 * 3_600_000))).toBe(true);

    expect(alerter.alerts).toHaveLength(2);
    const keys = createMany.mock.calls.map(
      (call) => (call as unknown as [{ data: { dedupKey: string }[] }])[0].data[0]!.dedupKey,
    );
    expect(keys).toEqual([
      `${GRANT_SCANS_OFF_ALERT_KIND}:2027-01-15`,
      `${GRANT_SCANS_OFF_ALERT_KIND}:2027-01-15`,
      `${GRANT_SCANS_OFF_ALERT_KIND}:2027-01-16`,
    ]);
  });
});

describe('why queued grant scans wait', () => {
  const STOPPED = { ...ENABLED, MONITORING_SCHEDULER_ENABLED: 'false' };
  const UNPRICED = { ANTHROPIC_MODEL: 'claude-unpriced' };

  it('names monitoring being off, the emergency stop and the grant budgets apart', () => {
    const reason = (env: Record<string, string>, scanEnvironment: NodeJS.ProcessEnv = {}) =>
      grantScanHoldReason(monitoringRuntimePlan(env), scanEnvironment);

    expect(reason({})).toBe('monitoring is off');
    expect(reason(STOPPED)).toBe('the scheduler emergency stop is on');
    expect(reason(ENABLED, UNPRICED)).toBe('the scan models do not fit the grant budgets');
    expect(reason(ENABLED)).toBeNull();
  });

  it('is said once by the boot report, and not each time the worker is wired', async () => {
    const warn = vi.fn();
    const logger: ApiLogger = { ...silentLogger, warn };

    grantScanWorkerDeps({ ...wiring(STOPPED), logger });
    grantScanWorkerDeps({ ...wiring(STOPPED), logger });
    expect(warn).not.toHaveBeenCalled();

    await reportMonitoringBootState({} as PrismaClient, logger, monitoringRuntimePlan(STOPPED));
    expect(warn.mock.calls).toEqual([
      ['queued monthly scans wait: the scheduler emergency stop is on'],
    ]);
  });
});
