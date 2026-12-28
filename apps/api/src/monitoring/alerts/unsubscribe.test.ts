// The one-click unsubscribe through the whole app, with monitoring OFF (D-C61 (a)) and ON: the POST
// works in both, the GET only redirects, and nothing but a known token changes a row.

import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../index.ts';
import { silentLogger } from '../../http/logger.ts';
import { buildMonitoringApp } from '../../test-utils/monitoring-app.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { UNSUBSCRIBE_LIMIT } from './public-routes.ts';

const TOKEN = 'k'.repeat(43);

describe('one-click unsubscribe', () => {
  let db: TestDb;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    accountId = (await seedAccountWithProfile(db.prisma)).accountId;
    await db.prisma.monitoringSettings.create({ data: { accountId, unsubscribeToken: TOKEN } });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const monitoringOff = () =>
    createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      optInAiProviders: [],
      monitoring: monitoringRuntimePlan({}),
    });
  const monitoringOn = () => buildMonitoringApp(db.prisma);
  const settings = () => db.prisma.monitoringSettings.findUniqueOrThrow({ where: { accountId } });

  for (const [label, build] of [
    ['off', monitoringOff],
    ['on', monitoringOn],
  ] as const) {
    describe(`with monitoring ${label}`, () => {
      it('answers the mail client RFC 8058 form POST with 200 and turns off what the link names', async () => {
        const response = await request(build())
          .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=digest`)
          .type('form')
          .send({ 'List-Unsubscribe': 'One-Click' });
        expect(response.status).toBe(200);
        expect(response.redirects).toHaveLength(0);
        expect(await settings()).toMatchObject({ digestEnabled: false, emailAlertsEnabled: true });
      });

      it('takes a multipart/form-data POST too, with token and kind from the query', async () => {
        const response = await request(build())
          .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=digest`)
          .field('List-Unsubscribe', 'One-Click');
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ data: { unsubscribed: true, kind: 'digest' } });
        expect(await settings()).toMatchObject({ digestEnabled: false, emailAlertsEnabled: true });
      });

      it('takes the web page JSON body: alerts, then all', async () => {
        const app = build();
        expect(
          (
            await request(app)
              .post('/monitoring/unsubscribe')
              .send({ token: TOKEN, kind: 'alerts' })
          ).status,
        ).toBe(200);
        expect(await settings()).toMatchObject({ digestEnabled: true, emailAlertsEnabled: false });
        await db.prisma.monitoringSettings.update({
          where: { accountId },
          data: { emailAlertsEnabled: true },
        });
        expect(
          (await request(app).post('/monitoring/unsubscribe').send({ token: TOKEN, kind: 'all' }))
            .status,
        ).toBe(200);
        expect(await settings()).toMatchObject({ digestEnabled: false, emailAlertsEnabled: false });
      });

      it('is idempotent', async () => {
        const app = build();
        for (let attempt = 0; attempt < 2; attempt += 1) {
          expect(
            (
              await request(app)
                .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`)
                .type('form')
                .send('List-Unsubscribe=One-Click')
            ).status,
          ).toBe(200);
        }
        expect(await settings()).toMatchObject({ digestEnabled: false, emailAlertsEnabled: false });
      });

      it('answers 200 for a well-formed token it does not know, and changes nothing', async () => {
        const app = build();
        const unknown = 'z'.repeat(43);
        const before = [
          await db.prisma.monitoringSettings.count(),
          await db.prisma.account.count(),
          await db.prisma.emailNotification.count(),
        ];
        const response = await request(app)
          .post(`/monitoring/unsubscribe?token=${unknown}&kind=all`)
          .type('form')
          .send('List-Unsubscribe=One-Click');
        expect(response.status).toBe(200);
        expect(response.body).toEqual(
          (
            await request(app)
              .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`)
              .type('form')
              .send('List-Unsubscribe=One-Click')
          ).body,
        );
        expect([
          await db.prisma.monitoringSettings.count(),
          await db.prisma.account.count(),
          await db.prisma.emailNotification.count(),
        ]).toEqual(before);
      });

      it('answers 400, never 500, for a body labelled JSON that is not JSON', async () => {
        const app = build();
        for (const body of ['List-Unsubscribe=One-Click', '{"token":', '"text"']) {
          const response = await request(app)
            .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=digest`)
            .set('Content-Type', 'application/json')
            .send(body);
          expect(response.status, body).toBe(400);
          expect(response.body).toMatchObject({ error: { code: 'VALIDATION' } });
        }
        const unknownCharset = await request(app)
          .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=digest`)
          .set('Content-Type', 'application/json; charset=latin9')
          .send('{}');
        expect(unknownCharset.status).toBe(415);
        expect(await settings()).toMatchObject({ digestEnabled: true, emailAlertsEnabled: true });
      });

      it('refuses a token or kind that is not well-formed', async () => {
        const app = build();
        for (const query of [
          'token=short&kind=digest',
          `token=${TOKEN}&kind=everything`,
          `token=${TOKEN}`,
          '',
        ]) {
          expect(
            (
              await request(app)
                .post(`/monitoring/unsubscribe?${query}`)
                .type('form')
                .send('List-Unsubscribe=One-Click')
            ).status,
          ).toBe(400);
        }
        expect(await settings()).toMatchObject({ digestEnabled: true, emailAlertsEnabled: true });
      });

      it('redirects a GET (303, relative) to the web page and never changes state', async () => {
        const response = await request(build())
          .get(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`)
          .redirects(0);
        expect(response.status).toBe(303);
        expect(response.headers['location']).toBe(`/unsubscribe?token=${TOKEN}&kind=all`);
        expect(response.headers['location']).not.toMatch(/^https?:/);
        expect(await settings()).toMatchObject({ digestEnabled: true, emailAlertsEnabled: true });
        const bad = await request(build())
          .get('/monitoring/unsubscribe?token=x&kind=nope')
          .redirects(0);
        expect(bad.status).toBe(303);
        expect(bad.headers['location']).toBe('/unsubscribe');
      });

      it('limits both methods to 30 per IP per 10 minutes', async () => {
        const app = build();
        for (let attempt = 0; attempt < UNSUBSCRIBE_LIMIT.requests; attempt += 1) {
          expect(
            (await request(app).get(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`).redirects(0))
              .status,
          ).toBe(303);
        }
        expect(
          (await request(app).get(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`).redirects(0))
            .status,
        ).toBe(429);
        expect(
          (
            await request(app)
              .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`)
              .type('form')
              .send('List-Unsubscribe=One-Click')
          ).status,
        ).toBe(429);
        expect(await settings()).toMatchObject({ digestEnabled: true, emailAlertsEnabled: true });
      });

      it('refuses a form body bigger than 1 KiB', async () => {
        const response = await request(build())
          .post(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`)
          .type('form')
          .send(`List-Unsubscribe=One-Click&pad=${'a'.repeat(2048)}`);
        expect(response.status).toBe(413);
        expect(await settings()).toMatchObject({ digestEnabled: true });
      });
    });
  }

  it('keeps the urlencoded parser and the limiter on the route: other paths are untouched', async () => {
    const app = monitoringOff();
    // Spend the unsubscribe budget; an unrelated route still answers as before.
    for (let attempt = 0; attempt <= UNSUBSCRIBE_LIMIT.requests; attempt += 1) {
      await request(app).get(`/monitoring/unsubscribe?token=${TOKEN}&kind=all`).redirects(0);
    }
    expect((await request(app).get('/monitoring/sites')).status).toBe(404);
    expect(
      (await request(app).post('/monitoring/notifications').type('form').send('a=b')).status,
    ).toBe(404);
    // The 1 KiB form limit belongs to the unsubscribe route only: a big body elsewhere is not
    // refused by it (a router-wide parser would answer 413 before the route is even matched).
    const bigBody = `a=${'b'.repeat(64 * 1024)}`;
    expect(
      (await request(app).post('/monitoring/notifications').type('form').send(bigBody)).status,
    ).toBe(404);
    expect((await request(app).post('/unrelated-path').type('form').send(bigBody)).status).toBe(
      404,
    );
  });

  it('answers another route’s malformed JSON with 400 too', async () => {
    const response = await request(monitoringOff())
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: { code: 'VALIDATION' } });
  });

  it('keeps every other notification path behind the flag and the session', async () => {
    expect((await request(monitoringOff()).get('/monitoring/alerts')).status).toBe(404);
    expect((await request(monitoringOn()).get('/monitoring/alerts')).status).toBe(401);
    expect((await request(monitoringOn()).get('/monitoring/notifications')).status).toBe(401);
    expect((await request(monitoringOn()).put('/monitoring/notifications').send({})).status).toBe(
      401,
    );
  });
});
