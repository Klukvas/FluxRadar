import { readFileSync } from 'node:fs';

import { siteDashboardResponseSchema } from '@fluxradar/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { healthSummary } from '../health/test-support.ts';
import { NOW, createDashboardFixtures, type Fixture } from './service-fixtures.ts';

describe('the dashboard sample', () => {
  const raw = JSON.parse(
    readFileSync(new URL('./fixtures/site-dashboard.sample.json', import.meta.url), 'utf8'),
  ) as { localDirectories: unknown[] };

  it('parses with its new linked-from-site entry, and the old entries are unchanged', () => {
    const parsed = siteDashboardResponseSchema.parse(raw);
    expect(parsed.localDirectories).toEqual([
      {
        key: 'doc-example',
        name: 'Doc.example',
        domain: 'doc.example',
        origin: 'catalog',
        presence: 'found-in-answers',
        evidenceUrl: 'https://doc.example/clinics/smile-clinic-kyiv',
      },
      {
        key: 'google-business',
        name: 'Google Business Profile',
        domain: 'google.com',
        origin: 'catalog',
        presence: 'not-found-in-answers',
        evidenceUrl: null,
      },
      {
        key: 'clinic-guide-example',
        name: 'clinic-guide.example',
        domain: 'clinic-guide.example',
        origin: 'found-in-answers',
        presence: 'not-found-in-answers',
        evidenceUrl: null,
      },
      {
        key: 'facebook',
        name: 'Facebook',
        domain: 'facebook.com',
        origin: 'catalog',
        presence: 'linked-from-site',
        evidenceUrl: null,
        siteLinkUrl: 'https://facebook.com/smile-clinic-example',
      },
    ]);
  });
});

describeDb('local directories: what the site links to (D-C45)', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const { fixture, questions, finishedWeek } = createDashboardFixtures(() => db);

  async function healthRun(
    f: Fixture,
    periodKey: string,
    finishedAt: Date,
    links: readonly { directoryKey: string; url: string }[],
    status = 'completed',
  ) {
    await db.prisma.healthRun.create({
      data: {
        monitoredSiteId: f.site.id,
        periodKey,
        status,
        startedAt: finishedAt,
        finishedAt,
        summaryJson: JSON.stringify(healthSummary({ directoryLinks: links })),
      },
    });
  }

  async function directories(f: Fixture) {
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(siteDashboardResponseSchema.safeParse(dashboard).success).toBe(true);
    return Object.fromEntries(dashboard.localDirectories.map((view) => [view.key, view]));
  }

  it('marks a directory the site links to, as of the dashboard time', async () => {
    const f = await fixture();
    await finishedWeek(f, 0, await questions(f));
    await healthRun(f, '2027-W02', new Date('2027-01-18T09:00:00Z'), [
      { directoryKey: 'facebook', url: 'https://www.facebook.com/smile' },
    ]);
    // Finished after the dashboard's now: a later week's links are not read.
    await healthRun(f, '2027-W03', new Date(NOW.getTime() + 60_000), [
      { directoryKey: 'facebook', url: 'https://www.facebook.com/later' },
      { directoryKey: 'yelp', url: 'https://www.yelp.com/biz/smile' },
    ]);

    const byKey = await directories(f);
    expect(byKey.facebook).toMatchObject({
      presence: 'linked-from-site',
      siteLinkUrl: 'https://www.facebook.com/smile',
    });
    expect(byKey.yelp?.presence).toBe('not-found-in-answers');
    expect(byKey.yelp?.siteLinkUrl ?? null).toBeNull();
  });

  it('reads only a readable run of this site, never another account’s', async () => {
    const f = await fixture();
    const other = await fixture();
    await healthRun(other, '2027-W02', new Date('2027-01-18T09:00:00Z'), [
      { directoryKey: 'facebook', url: 'https://www.facebook.com/someone-else' },
    ]);
    await healthRun(
      f,
      '2027-W02',
      new Date('2027-01-18T09:00:00Z'),
      [{ directoryKey: 'yelp', url: 'https://www.yelp.com/biz/smile' }],
      'unreachable',
    );
    const byKey = await directories(f);
    expect(byKey.facebook?.presence).toBe('not-found-in-answers');
    expect(byKey.facebook?.siteLinkUrl ?? null).toBeNull();
    expect(byKey.yelp?.presence).toBe('not-found-in-answers');
  });
});
