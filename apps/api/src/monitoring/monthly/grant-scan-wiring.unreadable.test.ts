// The monitoring tier file is unreadable: the server must still boot, and grant scans must be
// off (fail closed) with the reason logged and the owner told, never an exception out of the
// wiring (the regression prices-resilience.db.test.ts caught).

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { MockMailer } from '../../email/mailer.ts';
import type { ApiLogger } from '../../http/logger.ts';
import type { WorkerDeps } from '../../orchestrator/deps.ts';
import { withGrantScanWorkerDeps } from '../server-wiring.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { createMonthlyScanHandler } from './monthly-scan-job.ts';
import { currentGrantScanBoundCheck, grantScanWorkerDeps } from './grant-scan-wiring.ts';

vi.mock('../config.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config.ts')>()),
  monitoringTiers: () => {
    throw new Error('tiers.json is unreadable');
  },
}));

const NOW = new Date('2027-01-15T10:00:00Z');
const ENABLED = {
  MONITORING_ENABLED: 'true',
  MONITORING_OWNER_ALERT_EMAIL: 'owner@example.com',
};

function recordingLogger(): { readonly logger: ApiLogger; readonly errors: string[] } {
  const errors: string[] = [];
  const logger: ApiLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: (message: string, fields?: Record<string, unknown>) => {
      errors.push(`${message} ${JSON.stringify(fields ?? {})}`);
    },
  } as ApiLogger;
  return { logger, errors };
}

const markerPrisma = (): { prisma: PrismaClient; createMany: ReturnType<typeof vi.fn> } => {
  const createMany = vi.fn(async () => ({ count: 1 }));
  return { prisma: { monitoringJob: { createMany } } as unknown as PrismaClient, createMany };
};

describe('grant scans with an unreadable tier file', () => {
  it('answers the bound check with a reason instead of throwing', () => {
    const check = currentGrantScanBoundCheck();
    expect(check.ok).toBe(false);
    expect(check.ok ? '' : check.reason).toContain('cannot be read');
    expect(check.ok ? '' : check.reason).toContain('tiers.json is unreadable');
  });

  it('gives the worker no ledger, logs the reason and tells the owner once', async () => {
    const { prisma, createMany } = markerPrisma();
    const { logger, errors } = recordingLogger();
    const mailer = new MockMailer();

    const deps = grantScanWorkerDeps({
      plan: monitoringRuntimePlan(ENABLED),
      prisma,
      now: () => NOW,
      logger,
      mailer,
    });

    expect(deps).toEqual({ holdGrantScans: true });
    expect(errors.join('\n')).toContain('cannot be read');
    await vi.waitFor(() => expect(mailer.messages).toHaveLength(1));
    expect(mailer.messages[0]?.to).toBe('owner@example.com');
    expect(createMany).toHaveBeenCalledOnce();
  });

  it('leaves the base worker dependencies as they were, so a grant scan cannot spend', () => {
    const { prisma } = markerPrisma();
    const { logger } = recordingLogger();
    const base = { prisma, createAiProvider: vi.fn() } as unknown as WorkerDeps;

    const built = withGrantScanWorkerDeps(base, {
      plan: monitoringRuntimePlan(ENABLED),
      prisma,
      now: () => NOW,
      logger,
      mailer: new MockMailer(),
    });

    expect(built.grantSpend).toBeUndefined();
    expect(built.createAiProvider).toBe(base.createAiProvider);
  });

  it('skips a monthly-scan job as "grant-scans-off" before it reads anything else', async () => {
    const { prisma, createMany } = markerPrisma();
    const alerts: unknown[] = [];
    const handler = createMonthlyScanHandler();

    const outcome = await handler(
      { refId: 'grant-1' } as never,
      {
        prisma,
        now: () => NOW,
        alerter: { alert: async (alert: unknown) => void alerts.push(alert) },
      } as never,
    );

    expect(outcome).toEqual({ outcome: 'skipped', reason: 'grant-scans-off' });
    expect(createMany).toHaveBeenCalledOnce();
    expect(alerts).toHaveLength(1);
  });
});
