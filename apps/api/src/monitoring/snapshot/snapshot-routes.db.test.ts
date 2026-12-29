// The three snapshot routes over HTTP on the real app.

import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import {
  snapshotDomainUsedSchema,
  snapshotPostResponseSchema,
  snapshotStateSchema,
} from '@fluxradar/contracts';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  MONITORING_TEST_NOW,
  addProfile,
  buildMonitoringApp,
  signInWithProfile,
  type SignedInUser,
} from '../../test-utils/monitoring-app.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { SNAPSHOT_READ_LIMITS } from './routes.ts';

// Only one notice version has been issued so far. A second, older one is listed here so
// that "the current one" and "any issued one" can be told apart.
const OLDER_NOTICE = 'monitoring-processing-notice-v0';
vi.mock('@fluxradar/ai', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluxradar/ai')>();
  return {
    ...original,
    MONITORING_PROCESSING_NOTICE_VERSIONS: [
      ...original.MONITORING_PROCESSING_NOTICE_VERSIONS,
      'monitoring-processing-notice-v0',
    ],
  };
});

const consent = {
  providers: ['openai', 'perplexity'],
  noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
};
const body = (siteProfileId: string, extra: Record<string, unknown> = {}) => ({
  siteProfileId,
  consent,
  ...extra,
});

describeDb('the snapshot routes', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const appWith = (env: Record<string, string> = {}): Express =>
    buildMonitoringApp(db.prisma, { env: { MONITORING_SNAPSHOT_ENABLED: 'true', ...env } });

  async function withFacts(user: SignedInUser): Promise<SignedInUser> {
    await db.prisma.siteProfile.updateMany({
      where: { accountId: user.accountId },
      data: { industry: 'dentistry' },
    });
    return user;
  }

  async function signedIn(app: Express, email: string, domain?: string): Promise<SignedInUser> {
    const user = await signInWithProfile(
      app,
      email,
      domain ?? `https://${email.split('@')[0]}.org`,
    );
    await db.prisma.account.update({
      where: { id: user.accountId },
      data: { emailVerifiedAt: MONITORING_TEST_NOW },
    });
    return withFacts(user);
  }

  const send = (app: Express, user: SignedInUser, payload: unknown) =>
    request(app)
      .post('/monitoring/snapshot')
      .set('Cookie', user.cookie)
      .send(payload as object);
  const read = (app: Express, user: SignedInUser, path = '/monitoring/snapshot') =>
    request(app).get(path).set('Cookie', user.cookie);

  it.each([
    ['monitoring is off', { MONITORING_ENABLED: 'false' }],
    ['the snapshot is off', { MONITORING_SNAPSHOT_ENABLED: 'false' }],
  ])('does not exist while %s', async (_name, env) => {
    const app = appWith(env);
    const user = await signedIn(app, 'off@example.com');

    for (const response of [
      await read(app, user),
      await read(app, user, '/monitoring/snapshot/any'),
      await send(app, user, body(user.profileId)),
    ]) {
      expect(response.status).toBe(404);
    }
  });

  it('wants a session', async () => {
    const app = appWith();

    expect((await request(app).get('/monitoring/snapshot')).status).toBe(401);
    expect((await request(app).get('/monitoring/snapshot/any')).status).toBe(401);
    expect((await request(app).post('/monitoring/snapshot').send({})).status).toBe(401);
  });

  it('queues a snapshot and shows it to its owner, without the address key', async () => {
    const app = appWith();
    const user = await signedIn(app, 'owner@example.com');

    const posted = await send(app, user, body(user.profileId));
    expect(posted.status).toBe(202);
    const { snapshot } = snapshotPostResponseSchema.parse(posted.body.data);
    const state = await read(app, user);
    const byId = await read(app, user, `/monitoring/snapshot/${snapshot.id}`);

    expect(snapshotStateSchema.parse(state.body.data)).toMatchObject({
      emailVerified: true,
      accountClaimed: true,
      snapshot: { id: snapshot.id },
    });
    expect(byId.status).toBe(200);
    const row = await db.prisma.visibilitySnapshot.findUniqueOrThrow({
      where: { id: snapshot.id },
    });
    for (const response of [posted, state, byId]) {
      expect(JSON.stringify(response.body)).not.toContain(row.ipHash);
      expect(JSON.stringify(response.body)).not.toContain('ipHash');
    }
  });

  it('refuses an unknown field, another notice and one provider', async () => {
    const app = appWith();
    const user = await signedIn(app, 'body@example.com');

    for (const payload of [
      body(user.profileId, { extra: true }),
      body(user.profileId, { consent: { ...consent, noticeVersion: OLDER_NOTICE } }),
      body(user.profileId, { consent: { ...consent, extra: true } }),
      body(user.profileId, { consent: { ...consent, providers: ['openai'] } }),
    ]) {
      expect((await send(app, user, payload)).status).toBe(400);
    }
    expect(await db.prisma.visibilitySnapshot.count()).toBe(0);
  });

  it('takes Polish for a .pl domain only', async () => {
    const app = appWith();
    const user = await withFacts(await signedIn(app, 'polish@example.com'));
    const polish = await addProfile(app, user, 'https://klinika.pl');
    await withFacts(user);

    const refused = await send(app, user, body(user.profileId, { marketLanguage: 'pl' }));
    const accepted = await send(app, user, body(polish, { marketLanguage: 'pl' }));

    expect(refused.status).toBe(400);
    expect(accepted.status).toBe(202);
    expect(accepted.body.data.snapshot.marketLanguage).toBe('pl');
  });

  it('answers a foreign profile and a foreign snapshot with 404', async () => {
    const app = appWith();
    const owner = await signedIn(app, 'first@example.com');
    const other = await signedIn(app, 'second@example.com');
    const posted = await send(app, owner, body(owner.profileId));
    const id = posted.body.data.snapshot.id as string;

    expect((await send(app, other, body(owner.profileId))).status).toBe(404);
    expect((await read(app, other, `/monitoring/snapshot/${id}`)).status).toBe(404);
    expect((await read(app, other)).body.data.snapshot).toBeNull();
  });

  it('tells a second account only when the domain was claimed', async () => {
    const app = appWith();
    const owner = await signedIn(app, 'holder@example.com', 'https://held.org');
    const other = await signedIn(app, 'late@example.com', 'https://www.held.org');
    await send(app, owner, body(owner.profileId));

    const refused = await send(app, other, body(other.profileId));

    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SNAPSHOT_DOMAIN_USED');
    expect(refused.body.data).toEqual({ claimedAt: MONITORING_TEST_NOW.toISOString() });
    expect(snapshotDomainUsedSchema.safeParse(refused.body.data).success).toBe(true);
    expect((await read(app, other)).body.data).toMatchObject({
      accountClaimed: false,
      snapshot: null,
    });
  });

  it('asks an incomplete profile for its facts', async () => {
    const app = appWith();
    const user = await signedIn(app, 'bare@example.com');
    await db.prisma.siteProfile.updateMany({ data: { industry: null } });

    const refused = await send(app, user, body(user.profileId));

    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('PROFILE_INCOMPLETE');
  });

  it('limits the writes of one account', async () => {
    const app = appWith();
    const user = await signedIn(app, 'eager@example.com');
    const statuses = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      statuses.push((await send(app, user, body('no-such-profile'))).status);
    }

    expect(statuses).toEqual([404, 404, 404, 429]);
  });

  it('limits the polling of one account', async () => {
    const app = appWith();
    const user = await signedIn(app, 'poller@example.com');
    let status = 0;
    for (let poll = 0; poll <= SNAPSHOT_READ_LIMITS.account; poll += 1) {
      status = (await read(app, user, '/monitoring/snapshot/none')).status;
    }

    expect(status).toBe(429);
    // The list read draws on the same ceiling.
    expect((await read(app, user)).status).toBe(429);
  });

  it('pauses with the emergency stop, and says so about a queued snapshot', async () => {
    const running = appWith();
    const stopped = appWith({ MONITORING_SCHEDULER_ENABLED: 'false' });
    const user = await signedIn(running, 'paused@example.com');
    const late = await signedIn(running, 'after@example.com');
    const posted = await send(running, user, body(user.profileId));
    const id = posted.body.data.snapshot.id as string;

    const refused = await send(stopped, late, body(late.profileId));
    const held = await read(stopped, user, `/monitoring/snapshot/${id}`);

    expect(refused.status).toBe(503);
    expect(refused.body.error.code).toBe('SNAPSHOT_PAUSED');
    expect(await db.prisma.visibilitySnapshotAccountClaim.count()).toBe(1);
    expect(held.body.data.snapshot.statusReason).toBe('paused');
    const row = await db.prisma.visibilitySnapshot.findUniqueOrThrow({ where: { id } });
    expect(row.resultsJson).toBeNull();
  });
});
