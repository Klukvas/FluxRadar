import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

const { startSubscriptionSweeps, startMonitoringTimers } = vi.hoisted(() => ({
  startSubscriptionSweeps: vi.fn(() => ({ stop: () => undefined })),
  startMonitoringTimers: vi.fn(() => ({ stop: () => undefined })),
}));

vi.mock('../subscriptions/sweeps.ts', () => ({ startSubscriptionSweeps }));
vi.mock('./scheduler/timers.ts', () => ({ startMonitoringTimers }));

const { monitoringRuntimePlan } = await import('./runtime-plan.ts');
const { createSharedProviderLimiter, startMonitoring } = await import('./timers.ts');

const deps = { prisma: {} as PrismaClient, now: () => new Date('2027-01-10T12:00:00Z') };

describe('startMonitoring', () => {
  it('never starts the subscription sweeps: index.ts starts them once', () => {
    const plan = monitoringRuntimePlan({ MONITORING_ENABLED: 'true' });
    expect(plan.scheduler).toBe(true);

    startMonitoring(plan, deps).stop();

    expect(startMonitoringTimers).toHaveBeenCalledTimes(1);
    expect(startSubscriptionSweeps).not.toHaveBeenCalled();
  });

  it('starts nothing at all when the scheduler is off', () => {
    startMonitoringTimers.mockClear();
    const plan = monitoringRuntimePlan({
      MONITORING_ENABLED: 'true',
      MONITORING_SCHEDULER_ENABLED: 'false',
    });

    startMonitoring(plan, deps).stop();

    expect(startMonitoringTimers).not.toHaveBeenCalled();
    expect(startSubscriptionSweeps).not.toHaveBeenCalled();
  });
});

describe('the provider limiter shared by the API and the worker', () => {
  it('is one instance, handed to the worker as it was created for the API', () => {
    startMonitoringTimers.mockClear();
    const plan = monitoringRuntimePlan({ MONITORING_ENABLED: 'true' });
    const limiter = createSharedProviderLimiter(plan, deps.now);
    expect(limiter).toBeDefined();

    startMonitoring(plan, { ...deps, providerLimiter: limiter! }).stop();

    expect(startMonitoringTimers).toHaveBeenCalledTimes(1);
    const [timersDeps] = startMonitoringTimers.mock.calls[0] as unknown as [{ limiter?: unknown }];
    expect(timersDeps.limiter).toBe(limiter);
  });

  it('exists only while monitoring is on', () => {
    expect(createSharedProviderLimiter(monitoringRuntimePlan({}), deps.now)).toBeUndefined();
  });
});
