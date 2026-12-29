import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { alertsListResponseSchema, notificationSettingsViewSchema } from '@fluxradar/contracts';

import { buildMonitoringApp, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedAlert } from './test-support.ts';

// Supertest binds a wildcard port; loopback keeps a stray listener of a parallel run from answering.
const asApp = (server: Server): Express => server as unknown as Express;

/** The update takes all five fields at once. */
const FULL_UPDATE = {
  timezone: 'UTC',
  notificationLanguage: 'en',
  digestEnabled: true,
  emailAlertsEnabled: true,
  telegramAlertsEnabled: true,
} as const;

describe('alert and notification routes', () => {
  let db: TestDb;
  const servers: Server[] = [];

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  async function setup() {
    const server = createServer(buildMonitoringApp(db.prisma));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    const sites: Record<'owner' | 'intruder', string> = { owner: '', intruder: '' };
    for (const [name, user] of [
      ['owner', owner],
      ['intruder', intruder],
    ] as const) {
      const subscription = await seedSubscription(db.prisma, { accountId: user.accountId });
      const site = await seedMonitoredSite(db.prisma, {
        accountId: user.accountId,
        siteProfileId: user.profileId,
        subscriptionId: subscription.id,
        domain: `https://${name}.example.com`,
      });
      sites[name] = site.id;
    }
    await seedAlert(db.prisma, {
      accountId: owner.accountId,
      siteId: sites.owner,
      healthRunId: 'r1',
      domain: 'owner.example.com',
    });
    await seedAlert(db.prisma, {
      accountId: owner.accountId,
      siteId: sites.owner,
      healthRunId: 'r0',
      kind: 'site-unavailable',
      metric: [],
      resolvedAt: new Date('2027-01-19T10:00:00Z'),
      createdAt: new Date('2027-01-18T10:00:00Z'),
    });
    await seedAlert(db.prisma, {
      accountId: intruder.accountId,
      siteId: sites.intruder,
      healthRunId: 'r2',
      domain: 'intruder.example.com',
      kind: 'certificate-invalid',
      metric: [],
    });
    return { server, owner, intruder, sites };
  }

  it('answers 401 without a session', async () => {
    const { server } = await setup();
    expect((await request(server).get('/monitoring/alerts')).status).toBe(401);
    expect((await request(server).get('/monitoring/notifications')).status).toBe(401);
    expect(
      (await request(server).put('/monitoring/notifications').send({ digestEnabled: false }))
        .status,
    ).toBe(401);
  });

  it('lists an account its own alerts only, open ones first, in the published shape', async () => {
    const { server, owner, intruder, sites } = await setup();
    const own = await request(server).get('/monitoring/alerts').set('Cookie', owner.cookie);
    expect(own.status).toBe(200);
    const body = alertsListResponseSchema.parse(own.body.data);
    expect(body.items.map((item) => [item.kind, item.resolvedAt === null])).toEqual([
      ['certificate-expiring', true],
      ['site-unavailable', false],
    ]);
    expect(body.items.every((item) => item.siteId === sites.owner)).toBe(true);
    expect(JSON.stringify(own.body)).not.toContain('intruder.example.com');

    const other = await request(server).get('/monitoring/alerts').set('Cookie', intruder.cookie);
    expect(alertsListResponseSchema.parse(other.body.data).items.map((item) => item.kind)).toEqual([
      'certificate-invalid',
    ]);
    expect(JSON.stringify(other.body)).not.toContain('owner.example.com');
  });

  it('says which closed alerts were retired, never fixed: its page left the checked pages', async () => {
    const { server, owner, sites } = await setup();
    await seedAlert(db.prisma, {
      accountId: owner.accountId,
      siteId: sites.owner,
      healthRunId: 'r3',
      kind: 'robots-blocks-ai',
      metric: [],
      retired: true,
      resolvedAt: new Date('2027-01-20T10:00:00Z'),
      createdAt: new Date('2027-01-17T10:00:00Z'),
    });
    const own = await request(server).get('/monitoring/alerts').set('Cookie', owner.cookie);
    const body = alertsListResponseSchema.parse(own.body.data);
    expect(body.items.map((item) => [item.kind, item.resolvedAt !== null, item.retired])).toEqual([
      ['certificate-expiring', false, false],
      ['site-unavailable', true, false],
      ['robots-blocks-ai', true, true],
    ]);
  });

  it('filters by site, and a site of someone else answers 404 like a missing one', async () => {
    const { server, owner, sites } = await setup();
    const own = await request(server)
      .get(`/monitoring/alerts?siteId=${sites.owner}`)
      .set('Cookie', owner.cookie);
    expect(own.status).toBe(200);
    expect(own.body.data.items).toHaveLength(2);
    const foreign = await request(server)
      .get(`/monitoring/alerts?siteId=${sites.intruder}`)
      .set('Cookie', owner.cookie);
    const missing = await request(server)
      .get('/monitoring/alerts?siteId=nope')
      .set('Cookie', owner.cookie);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
  });

  it('keeps settings per account: one account turning things off leaves the other as it was', async () => {
    const { server, owner, intruder } = await setup();
    const defaults = await request(server)
      .get('/monitoring/notifications')
      .set('Cookie', owner.cookie);
    const view = notificationSettingsViewSchema.parse(defaults.body.data);
    expect(view).toMatchObject({
      digestEnabled: true,
      emailAlertsEnabled: true,
      timezone: 'UTC',
      notificationLanguage: 'en',
    });
    // A read writes nothing.
    expect(await db.prisma.monitoringSettings.count()).toBe(0);

    const updated = await request(server)
      .put('/monitoring/notifications')
      .set('Cookie', owner.cookie)
      .send({
        ...FULL_UPDATE,
        digestEnabled: false,
        emailAlertsEnabled: false,
        notificationLanguage: 'uk',
        timezone: 'Europe/Kyiv',
        telegramAlertsEnabled: false,
      });
    expect(updated.status).toBe(200);
    expect(notificationSettingsViewSchema.parse(updated.body.data)).toMatchObject({
      digestEnabled: false,
      emailAlertsEnabled: false,
      notificationLanguage: 'uk',
      // Stored and returned as submitted, whatever this runtime's ICU calls the zone.
      timezone: 'Europe/Kyiv',
    });
    const other = await request(server)
      .get('/monitoring/notifications')
      .set('Cookie', intruder.cookie);
    expect(other.body.data).toMatchObject({
      digestEnabled: true,
      emailAlertsEnabled: true,
      timezone: 'UTC',
    });
  });

  it('never shows the unsubscribe token and refuses unknown or invalid fields', async () => {
    const { server, owner } = await setup();
    const put = (body: unknown) =>
      request(server)
        .put('/monitoring/notifications')
        .set('Cookie', owner.cookie)
        .send(body as object);
    const ok = await put({ ...FULL_UPDATE, digestEnabled: false });
    const token = (await db.prisma.monitoringSettings.findFirstOrThrow()).unsubscribeToken;
    expect(JSON.stringify(ok.body)).not.toContain(token);
    expect((await put({ ...FULL_UPDATE, unsubscribeToken: 'x'.repeat(43) })).status).toBe(400);
    expect((await put({ ...FULL_UPDATE, timezone: 'Mars/Olympus' })).status).toBe(400);
    expect((await put({ ...FULL_UPDATE, notificationLanguage: 'de' })).status).toBe(400);
    expect((await put({ digestEnabled: false })).status).toBe(400);
    expect((await db.prisma.monitoringSettings.findFirstOrThrow()).unsubscribeToken).toBe(token);
  });
});
