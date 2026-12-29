import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';

const delivery = vi.hoisted(() => ({
  createAlertNotifier: vi.fn(() => ({ notifyNewAlerts: () => Promise.resolve() })),
  runNotificationSweeps: vi.fn(() => Promise.resolve({ email: 0, telegram: 0 })),
}));

vi.mock('../alerts/delivery.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../alerts/delivery.ts')>()),
  createAlertNotifier: delivery.createAlertNotifier,
  runNotificationSweeps: delivery.runNotificationSweeps,
}));

const { buildMonitoringRuntime } = await import('./timers.ts');

// The digest refreshes the action list of an account, and that refresh reads the grace period to
// tell a paying account from a lapsed one: the notification deps must carry the configured value,
// not the digest's own default of seven days.
describe('the notification deps of the runtime', () => {
  it('carry the configured grace days to the notifier and to the retry sweep', async () => {
    const plan = monitoringRuntimePlan({ MONITORING_ENABLED: 'true', MONITORING_GRACE_DAYS: '3' });
    if (plan.env === null) throw new Error('the test environment is not valid');
    const runtime = buildMonitoringRuntime({
      prisma: {} as PrismaClient,
      now: () => new Date('2027-01-10T12:00:00Z'),
      env: plan.env,
      logger: silentLogger,
      alerter: new RecordingOwnerAlerter(),
    });
    expect(runtime).not.toBeNull();

    await runtime?.sweeps.run();

    expect(delivery.createAlertNotifier).toHaveBeenCalledWith(
      expect.objectContaining({ graceDays: 3 }),
    );
    expect(delivery.runNotificationSweeps).toHaveBeenCalledWith(
      expect.objectContaining({ graceDays: 3 }),
    );
  });
});
