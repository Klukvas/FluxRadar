// GET /billing/prices: the exchange rates and the snapshot switch of the monitoring block.

import { subscriptionOffersSchema } from '@fluxradar/contracts';
import type { PrismaClient } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { silentLogger } from '../http/logger.ts';
import { monitoringRuntimePlan } from '../monitoring/runtime-plan.ts';
import { installLoopbackListen } from '../test-utils/loopback-listen.ts';
import { creemRouter } from './creem-routes.ts';
import { NBU_URL } from './fx-cache.ts';

installLoopbackListen();

const rates = (async (url: string) =>
  new Response(
    JSON.stringify(
      url === NBU_URL
        ? [{ rate: 42.15, exchangedate: '18.01.2027' }]
        : { rates: [{ mid: 3.62, effectiveDate: '2027-01-18' }] },
    ),
  )) as unknown as typeof fetch;

function setup(env: Record<string, string>, transport: typeof fetch = rates) {
  const calls: string[] = [];
  const app = express();
  app.use(
    creemRouter({
      prisma: {} as PrismaClient,
      creem: { state: 'not_configured' },
      now: () => new Date('2027-01-20T10:00:00Z'),
      logger: silentLogger,
      egress: {} as never,
      optInAiProviders: [],
      monitoring: monitoringRuntimePlan(env),
      fxFetch: ((url: string, init: RequestInit) => {
        calls.push(url);
        return transport(url, init);
      }) as typeof fetch,
    }),
  );
  const prices = async () => (await request(app).get('/billing/prices')).body.data;
  return { calls, prices };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const ON = { MONITORING_ENABLED: 'true' };

describe('GET /billing/prices and the exchange rates', () => {
  it('makes no outbound request while monitoring is off', async () => {
    const kit = setup({});

    expect((await kit.prices()).subscriptions).toBeNull();
    await settle();

    expect(kit.calls).toEqual([]);
  });

  it('fetches on the first read only, and then sends the rates', async () => {
    const kit = setup(ON);
    await settle();
    expect(kit.calls).toEqual([]);

    expect((await kit.prices()).subscriptions.fx).toBeNull();
    await settle();
    const offers = subscriptionOffersSchema.parse((await kit.prices()).subscriptions);

    expect(offers.fx).toEqual({
      uah: { perUsd: 42.15, rateDate: '2027-01-18', source: 'NBU' },
      pln: { perUsd: 3.62, rateDate: '2027-01-18', source: 'NBP' },
    });
  });

  it('keeps the prices when the banks cannot be reached', async () => {
    const kit = setup(ON, () => Promise.reject(new Error('offline')));
    const before = await kit.prices();
    await settle();

    const after = await kit.prices();

    expect(after.subscriptions.fx).toEqual({ uah: null, pln: null });
    expect(after.plans).toEqual(before.plans);
    expect(after.subscriptions.tiers).toHaveLength(3);
  });

  it.each([
    [{ MONITORING_SNAPSHOT_ENABLED: 'true' }, true],
    [{}, false],
  ] as const)('says whether the free snapshot is offered (%o)', async (env, expected) => {
    const kit = setup({ ...ON, ...env });

    expect((await kit.prices()).subscriptions.snapshotAvailable).toBe(expected);
  });
});
