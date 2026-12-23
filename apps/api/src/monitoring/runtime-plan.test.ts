import { describe, expect, it, vi } from 'vitest';

import { monitoringRuntimePlan } from './runtime-plan.ts';
import { subscriptionOffers } from './offers.ts';

describe('monitoringRuntimePlan', () => {
  it('is everything off when no MONITORING_* variable is set', () => {
    const plan = monitoringRuntimePlan({});
    expect(plan).toMatchObject({
      enabled: false,
      scheduler: false,
      snapshot: false,
      providers: 'real',
      problems: [],
    });
    expect(subscriptionOffers(plan)).toBeNull();
  });

  it('stays off, with the reasons, when the environment is invalid', () => {
    const plan = monitoringRuntimePlan({ MONITORING_ENABLED: 'maybe' });
    expect(plan.enabled).toBe(false);
    expect(plan.scheduler).toBe(false);
    expect(plan.problems).toEqual([expect.stringContaining('MONITORING_ENABLED')]);
  });

  it('enables the surface and the scheduler together by default', () => {
    expect(monitoringRuntimePlan({ MONITORING_ENABLED: 'true' })).toMatchObject({
      enabled: true,
      scheduler: true,
      snapshot: false,
    });
  });

  it('lets the scheduler be stopped while the surface stays on', () => {
    const plan = monitoringRuntimePlan({
      MONITORING_ENABLED: 'true',
      MONITORING_SCHEDULER_ENABLED: 'false',
    });
    expect(plan.enabled).toBe(true);
    expect(plan.scheduler).toBe(false);
  });

  it('never runs the scheduler or the snapshot with the feature off', () => {
    const plan = monitoringRuntimePlan({
      MONITORING_SCHEDULER_ENABLED: 'true',
      MONITORING_SNAPSHOT_ENABLED: 'true',
    });
    expect(plan).toMatchObject({ enabled: false, scheduler: false, snapshot: false });
  });

  it('refuses fake providers in production', () => {
    const plan = monitoringRuntimePlan({
      NODE_ENV: 'production',
      MONITORING_ENABLED: 'true',
      MONITORING_PROVIDERS: 'fake',
    });
    expect(plan.enabled).toBe(false);
    expect(plan.problems).not.toHaveLength(0);
  });

  it('refuses fake providers in production without MONITORING_ENABLED too', () => {
    const plan = monitoringRuntimePlan({ NODE_ENV: 'production', MONITORING_PROVIDERS: 'fake' });
    expect(plan.problems).toEqual([expect.stringContaining('fake')]);
  });

  it('stays off, naming the file, when the enabled feature cannot read its config', async () => {
    vi.resetModules();
    vi.doMock('./config.ts', async (importOriginal) => ({
      ...(await importOriginal<typeof import('./config.ts')>()),
      monitoringConfigFileProblems: () => ['config/monitoring/tiers.json is unusable: SyntaxError'],
    }));
    const { monitoringRuntimePlan: planWithBrokenFiles } = await import('./runtime-plan.ts');
    const plan = planWithBrokenFiles({ MONITORING_ENABLED: 'true' });
    expect(plan.enabled).toBe(false);
    expect(plan.scheduler).toBe(false);
    expect(plan.problems).toEqual(['config/monitoring/tiers.json is unusable: SyntaxError']);
    vi.doUnmock('./config.ts');
    vi.resetModules();
  });
});

describe('subscriptionOffers', () => {
  it('offers every tier at the configured prices, hiding periods with no Creem product', () => {
    const offers = subscriptionOffers(
      monitoringRuntimePlan({
        MONITORING_ENABLED: 'true',
        MONITORING_CREEM_PRODUCT_PRO_MONTHLY: 'prod_pro_m',
      }),
    );
    expect(offers?.tiers.map((tier) => tier.tier)).toEqual(['Monitor', 'Pro', 'Agency']);
    const pro = offers?.tiers.find((tier) => tier.tier === 'Pro');
    expect(pro).toMatchObject({
      priceMonthlyCents: 7900,
      availableMonthly: true,
      availableAnnual: false,
    });
    expect(JSON.stringify(offers)).not.toContain('prod_pro_m');
    expect(offers?.extraSite).toMatchObject({ priceMonthlyCents: 1500, availableMonthly: false });
  });
});
