// The ceilings as an owner meets them: parallel HTTP requests against real
// counters, with the provider and the public homepage faked.

import { safeFetch } from '@fluxradar/safe-fetch';
import express from 'express';
import type { PrismaClient } from '@prisma/client';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { errorHandler } from '../http/error-handler.ts';
import { silentLogger } from '../http/logger.ts';
import { closeLoopbackServers, serveOnLoopback } from '../test-utils/loopback-server.ts';
import { createTestDb, describeDb, type TestDb } from '../test-utils/test-db.ts';
import { profilesRouter } from './routes.ts';
import type { SuggestContext } from './profile-suggestions-ai.ts';

vi.mock('@fluxradar/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fluxradar/safe-fetch')>()),
  safeFetch: vi.fn(),
}));

const SESSION_COOKIE = 'fluxradar_session=test-token-00000000000000000000000000000000';
const HOMEPAGE = '<html lang="en"><head><title>Clinic</title></head><body>Care</body></html>';
const NOW = new Date('2026-12-30T12:00:00.000Z');

function page(url: string, status: number, body: string) {
  return {
    finalUrl: url,
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body,
    redirectChain: [],
    timingMs: 1,
    truncated: false,
  };
}

describeDb('POST /profiles/suggestions under daily ceilings', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
    vi.mocked(safeFetch).mockImplementation(async (url) => page(url, 200, HOMEPAGE));
  });

  afterEach(async () => {
    await closeLoopbackServers();
    await db.cleanup();
  });

  function appFor(limits: { account: number; product: number }, suggest: SuggestContext) {
    // Sessions are faked; the counters are the real thing.
    const prisma = new Proxy(db.prisma, {
      get(target, property) {
        if (property === 'session') {
          return {
            findUnique: async () => ({
              accountId: 'owner',
              expiresAt: new Date('2099-01-01'),
            }),
          };
        }
        return Reflect.get(target, property) as unknown;
      },
    }) as PrismaClient;
    const app = express();
    app.use(
      express.json(),
      profilesRouter({
        prisma,
        now: () => NOW,
        suggestionLimits: { ...limits, ip: 40 },
        createSuggestionAi: () => ({ modelId: 'test-model', suggest }),
        probe: {
          fetcher: async (url) =>
            url.endsWith('/robots.txt') ? page(url, 404, '') : page(url, 200, HOMEPAGE),
        },
      }),
      errorHandler(silentLogger),
    );
    return serveOnLoopback(app);
  }

  function read(server: Server, domain: string) {
    return request(server)
      .post('/profiles/suggestions')
      .set('Cookie', SESSION_COOKIE)
      .send({ domain });
  }

  it('never asks the provider more often than the ceiling under parallel requests', async () => {
    const suggest = vi.fn<SuggestContext>().mockResolvedValue({ industry: 'Dentist' });
    const app = await appFor({ account: 3, product: 200 }, suggest);

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) => read(app, `https://site-${index}.test`)),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(200));
    const bodies = responses.map((response) => response.body.data as Record<string, unknown>);
    expect(bodies.filter((body) => body.contextLanguage === 'target')).toHaveLength(3);
    const limited = bodies.filter((body) => body.contextLimit === 'account');
    expect(limited).toHaveLength(7);
    expect(limited[0]).toMatchObject({ name: 'Clinic', contextLanguage: 'source' });
    expect(suggest).toHaveBeenCalledTimes(3);
  });

  it('answers a repeat from the cache without counting it', async () => {
    const suggest = vi.fn<SuggestContext>().mockResolvedValue({ industry: 'Dentist' });
    const app = await appFor({ account: 1, product: 1 }, suggest);

    const first = await read(app, 'https://clinic.test');
    const repeat = await read(app, 'https://clinic.test');

    expect(repeat.body.data).toEqual(first.body.data);
    expect(repeat.body.data.contextLanguage).toBe('target');
    expect(suggest).toHaveBeenCalledTimes(1);
    const rows = await db.prisma.aiDailyUsage.findMany();
    expect(rows.map((row) => row.count)).toEqual([1, 1]);
  });
});
