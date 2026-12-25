// Where the public monitoring router sits in the real app: outside the monitoring flag,
// after the JSON body parser, and before the 404 handler. The router itself is a probe, so
// this holds for whatever the notifications package puts in it.

import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { createApp } from '../index.ts';
import { silentLogger } from '../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../test-utils/test-db.ts';
import { monitoringRuntimePlan } from './runtime-plan.ts';

vi.mock('./alerts/public-routes.ts', async () => {
  const { Router } = await import('express');
  return {
    monitoringPublicRouter: () => {
      const router = Router();
      router.post('/monitoring/public-probe', (req, res) => {
        res.status(200).json({ received: req.body as unknown });
      });
      return router;
    },
  };
});

describeDb('mountMonitoringPublicRoutes in createApp', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.cleanup();
  });

  function appWithMonitoringOff() {
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      optInAiProviders: [],
      monitoring: monitoringRuntimePlan({}),
    });
  }

  it('reaches the public router with monitoring off, with the JSON body already parsed', async () => {
    const response = await request(appWithMonitoringOff())
      .post('/monitoring/public-probe')
      .send({ token: 'abc', nested: { n: 1 } });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ received: { token: 'abc', nested: { n: 1 } } });
  });

  it('mounts it before the 404 handler, which still answers every other unknown path', async () => {
    const app = appWithMonitoringOff();
    expect((await request(app).post('/monitoring/public-probe').send({})).status).toBe(200);
    expect((await request(app).post('/monitoring/not-a-route').send({})).status).toBe(404);
    expect((await request(app).get('/monitoring/public-probe')).status).toBe(404);
  });
});
