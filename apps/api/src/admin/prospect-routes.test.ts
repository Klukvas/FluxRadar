import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp, type CreateAppOptions } from '../index.ts';
import { silentLogger } from '../http/logger.ts';
import {
  ADMIN_EMAIL,
  ADMIN_TEST_NOW,
  ADMINS,
  seedAccount,
  unknownRouteAnswer,
} from '../test-utils/admin-fixtures.ts';
import { createTestDb, describeDb, type TestDb } from '../test-utils/test-db.ts';
import { TRUNCATED_TABLES } from '../test-utils/truncated-tables.ts';
import { prospectHomepage } from '../test-utils/prospect-homepage.ts';

const path = '/admin/prospect-scan';
describeDb('admin prospect scan', () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });
  afterEach(async () => {
    await db.cleanup();
  });
  const appFor = (options: Partial<CreateAppOptions> = {}) =>
    createApp({
      prisma: db.prisma,
      now: () => ADMIN_TEST_NOW,
      autoProcess: false,
      adminEmails: ADMINS,
      logger: silentLogger,
      freeCheckAllowedOrigins: new Set(),
      crawl: { fetcher: prospectHomepage },
      ...options,
    });
  const owner = (email = ADMIN_EMAIL, verified = true) =>
    seedAccount(db.prisma, { email, verified, createdAt: ADMIN_TEST_NOW });

  it('hides the route before reading input', async () => {
    const app = appFor();
    for (const cookie of [
      '',
      (await owner('someone@example.com')).cookie,
      (await owner(ADMIN_EMAIL, false)).cookie,
    ]) {
      const expected = await unknownRouteAnswer(app, cookie);
      for (const body of [undefined, { wrong: 1 }]) {
        const res = await request(app).post(path).set('Cookie', cookie).send(body);
        expect({ status: res.status, body: res.body }).toEqual(expected);
        expect(res.headers['cache-control']).not.toBe('private, no-store');
      }
    }
  });

  // Compare whole rows so a changed timestamp or flag also fails this check.
  async function snapshot() {
    return Promise.all(
      TRUNCATED_TABLES.filter((table) => table !== 'CrawlEgressLocationUsage').map((table) =>
        db.prisma.$queryRawUnsafe(
          'SELECT to_jsonb(t)::text AS row FROM "' + table + '" t ORDER BY row',
        ),
      ),
    );
  }

  it('returns evidence and leaves the same origin eligible for a normal Free check', async () => {
    const admin = await owner();
    const profile = await db.prisma.siteProfile.findUniqueOrThrow({
      where: { id: admin.siteProfileId },
    });
    const app = appFor();
    const before = await snapshot();
    const res = await request(app)
      .post(path)
      .set('Cookie', admin.cookie)
      .send({ url: profile.domain })
      .expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data.findings.length).toBeGreaterThan(0);
    expect(res.body.data.geo).toMatchObject({
      kind: 'asked',
      promptText: expect.any(String),
      modelId: expect.any(String),
      createdAt: expect.any(String),
    });
    expect(await snapshot()).toEqual(before);
    await request(app)
      .post('/profiles/' + profile.id + '/free-check')
      .set('Cookie', admin.cookie)
      .send({})
      .expect(201);
  });

  it('charges only valid attempts, including after a text/plain refusal', async () => {
    const admin = await owner();
    const app = appFor();
    const post = () => request(app).post(path).set('Cookie', admin.cookie);
    await post().type('text').send('{"url":"https://example.com"}').expect(400);
    for (const body of [
      { url: 'http://example.com' },
      { url: 'example.com' },
      { url: 'https://example.com', aiConsent: {} },
      ...Array(6).fill({}),
    ]) {
      await post().send(body).expect(400);
    }
    for (let i = 0; i < 10; i++) await post().send({ url: 'https://example.com' }).expect(200);
    await post().send({ url: 'https://example.com' }).expect(429);
  });

  it('reports an unreadable private origin without calling the provider', async () => {
    const admin = await owner();
    const createProvider = vi.fn(() => {
      throw Error('unexpected provider');
    });
    const app = appFor({ crawl: { egressProxy: null }, createProspectAiProvider: createProvider });
    for (const url of ['https://127.0.0.1', 'https://169.254.169.254', 'https://[::1]']) {
      const result = await request(app)
        .post(path)
        .set('Cookie', admin.cookie)
        .send({ url })
        .expect(200);
      expect(result.body.data.homepage.read).toBe(false);
    }
    expect(createProvider).not.toHaveBeenCalled();
  });

  it('holds one slot until the first scan finishes', async () => {
    const admin = await owner();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = appFor({
      crawl: {
        fetcher: async (url, options) => {
          entered();
          await gate;
          return prospectHomepage(url, options);
        },
      },
    });
    const run = () =>
      request(app).post(path).set('Cookie', admin.cookie).send({ url: 'https://bikes.example' });
    const first = run().then((res) => res.status);
    await started;
    try {
      for (let i = 0; i < 10; i++) {
        expect((await run().expect(409)).body.error.code).toBe('PROSPECT_SCAN_BUSY');
      }
    } finally {
      release();
    }
    expect(await first).toBe(200);
    await run().expect(200);
  });

  it('returns a deadline error and releases the slot even when a fetch never settles', async () => {
    const admin = await owner();
    const fetcher = vi.fn(prospectHomepage).mockImplementationOnce(() => new Promise(() => {}));
    const app = appFor({ crawl: { fetcher }, prospectScanTimeoutMs: 200 });
    const run = () =>
      request(app).post(path).set('Cookie', admin.cookie).send({ url: 'https://bikes.example' });
    expect((await run().expect(504)).body.error.code).toBe('PROSPECT_SCAN_TIMEOUT');
    expect(fetcher).toHaveBeenCalled();
    await run().expect(200);
  });

  it('survives a fetch that fails only after the deadline answered', async () => {
    const admin = await owner();
    let failed!: () => void;
    const lateFailure = new Promise<void>((resolve) => {
      failed = resolve;
    });
    const fetcher = vi.fn(prospectHomepage).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          setTimeout(() => {
            reject(new Error('late upstream failure'));
            failed();
          }, 300);
        }),
    );
    const app = appFor({ crawl: { fetcher }, prospectScanTimeoutMs: 100 });
    const run = () =>
      request(app).post(path).set('Cookie', admin.cookie).send({ url: 'https://bikes.example' });
    expect((await run().expect(504)).body.error.code).toBe('PROSPECT_SCAN_TIMEOUT');
    await lateFailure;
    await run().expect(200);
  });

  it('releases the slot when the operator disconnects during the crawl', async () => {
    const admin = await owner();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const fetcher = vi.fn(prospectHomepage).mockImplementationOnce(() => {
      entered();
      return new Promise(() => {});
    });
    const server = createServer(appFor({ crawl: { fetcher } })).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const controller = new AbortController();
    try {
      const { port } = server.address() as AddressInfo;
      const body = { url: 'https://bikes.example' };
      const first = fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      await started;
      controller.abort();
      await expect(first).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(async () => {
        await request(server).post(path).set('Cookie', admin.cookie).send(body).expect(200);
      });
    } finally {
      controller.abort();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
