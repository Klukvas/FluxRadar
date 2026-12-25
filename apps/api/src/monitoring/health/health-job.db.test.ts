import type { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ConfiguredEgressLocation } from '../../integrations/crawl-egress-config.ts';
import { EGRESS_LOCATIONS } from '../../integrations/crawl-egress-locations.ts';
import { silentLogger } from '../../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import type { AlertNotifier } from '../alerts/delivery.ts';
import { seedAccountWithSite, type AccountWithSite } from '../alerts/test-support.ts';
import type { JobContext } from '../queue/handler-types.ts';
import type { ClaimedJob } from '../queue/job-store.ts';
import { createHealthJobHandler, scheduled, type HealthProbeOptions } from './health-job.ts';
import { readHealthSummary } from './summary.ts';
import {
  HOME,
  HOME_HTML,
  SITE,
  fakeProbes,
  fastLimiter,
  healthySite,
  html,
  text,
  type FakeRoute,
} from './test-support.ts';

const crawlScopes = vi.hoisted(() => [] as { renderJs?: boolean }[]);
vi.mock('@fluxradar/crawler', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fluxradar/crawler')>();
  return {
    ...original,
    crawl: (scope: { renderJs?: boolean }, options: never) => {
      crawlScopes.push(scope);
      return original.crawl(scope as never, options);
    },
  };
});

const KYIV: ConfiguredEgressLocation = {
  location: EGRESS_LOCATIONS[0]!,
  proxy: { host: '203.0.113.10', port: 13128, credentials: null },
  expectedIp: null,
};

const ROBOTS_BLOCK = text(
  200,
  'User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n',
);
const MARKUP =
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Service","name":"Implants"}</script>';
const implantsPage = (withMarkup: boolean) =>
  html(
    `<!doctype html><html><head><title>Implants</title><meta name="description" content="Implants.">${withMarkup ? MARKUP : ''}</head><body><h1>Implants</h1></body></html>`,
  );

/** ISO week keys W02…: one health run per week, as the scheduler queues them. */
const week = (index: number) => `2027-W${String(index + 2).padStart(2, '0')}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const START = new Date('2027-01-11T09:00:00.000Z');

interface Harness {
  readonly clock: { now: Date };
  readonly site: { routes: Record<string, FakeRoute> };
  readonly probeOptions: HealthProbeOptions[];
  readonly requests: { url: string; method: string }[];
  readonly notified: { runId: string; alertsVisible: number }[];
  readonly engineCalls: string[];
  readonly tlsTargets: { readonly hostname: string; readonly port: number | undefined }[][];
}

const WWW_SITE = 'https://www.smile.example';
const routesAt = (origin: string, routes: Record<string, FakeRoute> = healthySite()) =>
  JSON.parse(JSON.stringify(routes).replaceAll(SITE, origin)) as Record<string, FakeRoute>;

describeDb('health-check jobs', () => {
  let db: TestDb;
  let owner: AccountWithSite;
  let harness: Harness;

  beforeEach(async () => {
    db = await createTestDb();
    owner = await seedAccountWithSite(db.prisma);
    // A yearly period, so a test may run weeks of checks without the access ending.
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: { billingPeriod: 'year', currentPeriodEnd: new Date('2028-01-10T12:00:00.000Z') },
    });
    crawlScopes.length = 0;
    harness = {
      clock: { now: START },
      site: { routes: healthySite() },
      probeOptions: [],
      requests: [],
      notified: [],
      engineCalls: [],
      tlsTargets: [],
    };
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function handler(locations: readonly ConfiguredEgressLocation[] = [KYIV]) {
    return createHealthJobHandler({
      probes: (options) => {
        harness.probeOptions.push(options);
        const probes = fakeProbes(harness.site.routes);
        harness.tlsTargets.push(probes.tlsTargets);
        return {
          ...probes,
          fetch: async (url, init) => {
            harness.requests.push({ url, method: init?.method ?? 'GET' });
            return probes.fetch(url, init);
          },
        };
      },
      egressLocations: () => locations,
      limiter: fastLimiter(),
      retryDelayMs: 0,
    });
  }

  function notifier(prisma: PrismaClient): AlertNotifier {
    return {
      notifyNewAlerts: async (runId) => {
        // Counted from outside the run's transaction: only committed rows are visible.
        const alertsVisible = await prisma.alert.count({
          where: { payloadJson: { contains: `"healthRunId":"${runId}"` } },
        });
        harness.notified.push({ runId, alertsVisible });
      },
    };
  }

  function contextOf(overrides: Partial<JobContext> = {}): JobContext {
    const engines = new Proxy(
      {},
      {
        get: (_target, name) => {
          harness.engineCalls.push(String(name));
          return undefined;
        },
      },
    );
    return {
      prisma: db.prisma,
      now: () => harness.clock.now,
      signal: new AbortController().signal,
      logger: silentLogger,
      ledger: {} as never,
      limiter: {} as never,
      alerter: {} as never,
      graceDays: 7,
      engines: engines as never,
      notifier: notifier(db.prisma),
      ...overrides,
    };
  }

  function jobFor(periodKey: string, who: AccountWithSite = owner): ClaimedJob {
    return {
      id: `job-${who.site.id}-${periodKey}`,
      kind: 'health-check',
      dedupKey: `health-check:${who.site.id}:${periodKey}`,
      accountId: who.account.accountId,
      monitoredSiteId: who.site.id,
      refId: null,
      payload: { periodKey },
      attempts: 1,
      claimedAt: harness.clock.now,
    } as ClaimedJob;
  }

  /** Runs week `index` a week after the previous one. */
  async function runWeek(index: number, context: JobContext = contextOf(), run = handler()) {
    harness.clock.now = new Date(START.getTime() + index * 7 * DAY_MS);
    return run(jobFor(week(index)), context);
  }

  const alerts = () =>
    db.prisma.alert.findMany({
      where: { monitoredSiteId: owner.site.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  const payloadOf = (alert: { payloadJson: string }) =>
    JSON.parse(alert.payloadJson) as Record<string, unknown>;

  it('is scheduled now', () => {
    expect(scheduled).toBe(true);
  });

  it('writes one run with its findings and summary, stamped from the injected clock', async () => {
    harness.site.routes = healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK });
    expect(await runWeek(0)).toEqual({ outcome: 'done' });

    const run = await db.prisma.healthRun.findFirstOrThrow({
      where: { monitoredSiteId: owner.site.id },
      include: { findings: true },
    });
    expect(run.status).toBe('completed');
    expect(run.periodKey).toBe('2027-W02');
    expect(run.startedAt?.toISOString()).toBe('2027-01-11T09:00:00.000Z');
    expect(run.finishedAt?.toISOString()).toBe('2027-01-11T09:00:00.000Z');
    expect(run.pagesChecked).toBe(3);
    const summary = readHealthSummary(run.summaryJson);
    expect(summary?.egressLocation).toBe(KYIV.location.label.en);
    expect(summary?.requestCount).toBeLessThanOrEqual(25);
    const robots = run.findings.find((finding) => finding.kind === 'robots-blocks-ai');
    expect(robots).toMatchObject({ severity: 'critical', url: 'https://smile.example/' });

    const [alert] = await alerts();
    expect(alert?.kind).toBe('robots-blocks-ai');
    expect(alert?.createdAt.toISOString()).toBe('2027-01-11T09:00:00.000Z');
    expect(alert?.dedupKey).toBe(`health:${owner.site.id}:${robots?.fingerprint}:2027-W02`);
    // Compact, as the notification sweep's pre-filter reads it.
    expect(alert?.payloadJson).toContain('"notify":true');
    expect(payloadOf(alert!)).toEqual({
      domain: 'smile.example',
      fingerprint: robots?.fingerprint,
      healthRunId: run.id,
      notify: true,
      metric: [{ name: 'agents', value: 'OAI-SearchBot' }],
      returned: false,
      openedPeriodKey: '2027-W02',
      appPath: `/monitoring/sites/${owner.site.id}`,
    });
  });

  it('reads with JavaScript rendering off and never calls an answer engine', async () => {
    await runWeek(0);
    expect(crawlScopes).toHaveLength(1);
    expect(crawlScopes[0]?.renderJs).toBe(false);
    expect(harness.engineCalls).toEqual([]);
  });

  it('re-checks access when it runs: a subscription that ended gets no run', async () => {
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: { accountActiveKey: null, status: 'canceled' },
    });
    expect(await runWeek(0)).toEqual({ outcome: 'skipped', reason: 'no-access:canceled' });
    expect(await db.prisma.healthRun.count()).toBe(0);
    expect(harness.requests).toEqual([]);
  });

  it('a second worker on the same site and week is done without reading the site again', async () => {
    harness.clock.now = START;
    const run = handler();
    const outcomes = await Promise.all([
      run(jobFor(week(0)), contextOf()),
      run(jobFor(week(0)), contextOf()),
    ]);
    expect(outcomes).toEqual([{ outcome: 'done' }, { outcome: 'done' }]);
    expect(await db.prisma.healthRun.count()).toBe(1);
    expect(harness.probeOptions).toHaveLength(1);
    expect(await runWeek(0)).toEqual({ outcome: 'done' });
    expect(harness.probeOptions).toHaveLength(1);
  });

  it('tells the notifier after the commit, once per run, and only when a new alert may be sent', async () => {
    harness.site.routes = healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK });
    for (const index of [0, 1, 2]) await runWeek(index);

    const runs = await db.prisma.healthRun.findMany({ orderBy: { periodKey: 'asc' } });
    expect(runs.map((run) => run.status)).toEqual(['completed', 'completed', 'completed']);
    // Opened once over three ticks.
    expect(await alerts()).toHaveLength(1);
    expect(harness.notified).toEqual([{ runId: runs[0]?.id, alertsVisible: 1 }]);
  });

  it('does not tell the notifier when the transaction rolls back, and leaves nothing behind', async () => {
    harness.site.routes = healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK });
    const failing = new Proxy(db.prisma, {
      get(target, name) {
        if (name !== '$transaction') return Reflect.get(target, name) as unknown;
        return (callback: (tx: unknown) => Promise<unknown>, options: unknown) =>
          target.$transaction(async (tx) => {
            await callback(tx);
            throw new Error('write failed');
          }, options as never);
      },
    });
    await expect(runWeek(0, contextOf({ prisma: failing }))).rejects.toThrow('write failed');
    expect(harness.notified).toEqual([]);
    expect(await db.prisma.alert.count()).toBe(0);
    expect(await db.prisma.healthFinding.count()).toBe(0);
    expect(await db.prisma.healthRun.count()).toBe(0);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'alert-notify' } })).toBe(0);
  });

  it('counts the bytes it read against the egress location, run after run', async () => {
    const usage = () =>
      db.prisma.crawlEgressLocationUsage.findUnique({
        where: { location_month: { location: KYIV.location.id, month: '2027-01' } },
      });
    await runWeek(0);
    const first = (await usage())?.bytes ?? 0n;
    expect(first).toBeGreaterThan(0n);
    await runWeek(1);
    expect((await usage())?.bytes ?? 0n).toBeGreaterThan(first);
  });

  it('goes to loopback only for a domain the QA origin map names', async () => {
    harness.site.routes = JSON.parse(
      JSON.stringify(healthySite()).replaceAll(SITE, 'http://127.0.0.1:4020'),
    ) as Record<string, FakeRoute>;
    const mapped = contextOf({
      health: {
        originOverride: (domain) => (domain === 'smile.example' ? 'http://127.0.0.1:4020' : null),
        dangerouslyAllowLoopback: true,
      },
    });
    await runWeek(0, mapped);
    expect(harness.probeOptions[0]).toMatchObject({ proxy: null, allowLoopback: true });
    expect(
      harness.requests.every((request) => request.url.startsWith('http://127.0.0.1:4020')),
    ).toBe(true);
    const run = await db.prisma.healthRun.findFirstOrThrow();
    expect(readHealthSummary(run.summaryJson)?.certificate.status).toBe('unverified');
    expect(readHealthSummary(run.summaryJson)?.egressLocation).toBe('local fixture');

    harness.site.routes = healthySite();
    await runWeek(
      1,
      contextOf({ health: { originOverride: () => null, dangerouslyAllowLoopback: true } }),
    );
    expect(harness.probeOptions[1]).toMatchObject({ proxy: KYIV.proxy, allowLoopback: false });
    expect(harness.requests.some((request) => request.url.startsWith(`${SITE}/`))).toBe(true);
  });

  it('checks a www site at its own host and names it without www', async () => {
    const www = await seedAccountWithSite(db.prisma, { domain: WWW_SITE });
    harness.site.routes = routesAt(WWW_SITE, healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK }));
    harness.clock.now = START;
    expect(await handler()(jobFor(week(0), www), contextOf())).toEqual({ outcome: 'done' });

    expect(harness.requests.length).toBeGreaterThan(0);
    const hosts = new Set(harness.requests.map((request) => new URL(request.url).origin));
    expect(hosts).toEqual(new Set([WWW_SITE]));
    expect(harness.tlsTargets.flat()).toEqual([{ hostname: 'www.smile.example', port: undefined }]);
    const run = await db.prisma.healthRun.findFirstOrThrow({
      where: { monitoredSiteId: www.site.id },
    });
    expect(run.status).toBe('completed');
    expect(readHealthSummary(run.summaryJson)?.checkedUrl).toBe(`${WWW_SITE}/`);
    const [alert] = await db.prisma.alert.findMany({ where: { monitoredSiteId: www.site.id } });
    expect(payloadOf(alert!)).toMatchObject({ domain: 'smile.example' });

    // The QA origin map may name the site by its bare name.
    harness.site.routes = routesAt('http://127.0.0.1:4020');
    harness.clock.now = new Date(START.getTime() + 7 * DAY_MS);
    const mapped = contextOf({
      health: {
        originOverride: (domain) => (domain === 'smile.example' ? 'http://127.0.0.1:4020' : null),
        dangerouslyAllowLoopback: true,
      },
    });
    harness.requests.length = 0;
    expect(await handler()(jobFor(week(1), www), mapped)).toEqual({ outcome: 'done' });
    expect(harness.requests.length).toBeGreaterThan(0);
    expect(new Set(harness.requests.map((request) => new URL(request.url).origin))).toEqual(
      new Set(['http://127.0.0.1:4020']),
    );
  });

  it('asks https on the default port, whatever port or scheme the stored domain has', async () => {
    for (const [index, domain] of [
      'https://smile.example:8443',
      'http://smile.example',
    ].entries()) {
      const other = await seedAccountWithSite(db.prisma, { domain });
      harness.requests.length = 0;
      harness.tlsTargets.length = 0;
      harness.clock.now = new Date(START.getTime() + index * 7 * DAY_MS);
      expect(await handler()(jobFor(week(index), other), contextOf())).toEqual({
        outcome: 'done',
      });
      expect(harness.requests.length).toBeGreaterThan(0);
      expect(new Set(harness.requests.map((request) => new URL(request.url).origin))).toEqual(
        new Set([SITE]),
      );
      expect(harness.tlsTargets.flat()).toEqual([{ hostname: 'smile.example', port: undefined }]);
    }
  });

  it('a home behind redirects is never an unavailable site, within the limit or past it', async () => {
    harness.site.routes = healthySite({ [HOME]: { ...html(HOME_HTML), redirectHops: 3 } });
    await runWeek(0);
    harness.site.routes = healthySite({ [HOME]: { ...html(HOME_HTML), redirectHops: 9 } });
    await runWeek(1);
    const runs = await db.prisma.healthRun.findMany({ orderBy: { periodKey: 'asc' } });
    expect(runs.map((run) => run.status)).toEqual(['completed', 'partial']);
    expect(await db.prisma.healthFinding.count({ where: { kind: 'site-unavailable' } })).toBe(0);
    expect(await db.prisma.alert.count({ where: { kind: 'site-unavailable' } })).toBe(0);
  });

  it('judges slow-response recovery against the median the episode opened with, not a later one', async () => {
    const timed = (ms: number) => {
      harness.site.routes = healthySite({ [HOME]: { ...html(HOME_HTML), timingMs: ms } });
    };
    for (const [index, ms] of [300, 300, 300, 1500, 1500, 1500].entries()) {
      timed(ms);
      await runWeek(index);
    }
    const slow = await db.prisma.healthFinding.findMany({
      where: { kind: 'ttfb-regressed' },
      orderBy: { createdAt: 'asc' },
    });
    // Opened against 300 ms; the latest occurrence measured against a median that drifted to 900.
    expect(slow.map((finding) => JSON.parse(finding.detailJson).medianMs)).toEqual([300, 300, 900]);

    // 1100 ms: within 1.3 × 900, but not within 1.3 × 300 nor under 700 ms.
    timed(1100);
    await runWeek(6);
    let rows = await alerts();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.resolvedAt).toBeNull();

    timed(650);
    await runWeek(7);
    rows = await alerts();
    expect(rows[0]?.resolvedAt?.toISOString()).toBe('2027-03-01T09:00:00.000Z');
  });

  /** A handler whose run another worker takes over while the site is being read. */
  function takenOverHandler(options: { readonly failAfter?: boolean } = {}) {
    let taken = false;
    return createHealthJobHandler({
      probes: () => {
        const probes = fakeProbes(harness.site.routes);
        return {
          ...probes,
          fetch: async (url, init) => {
            if (!taken) {
              taken = true;
              await db.prisma.healthRun.updateMany({
                where: { monitoredSiteId: owner.site.id, status: 'running' },
                data: { startedAt: new Date(harness.clock.now.getTime() + 60_000) },
              });
            }
            return probes.fetch(url, init);
          },
          ...(options.failAfter === true
            ? { inspectTls: () => Promise.reject(new Error('our side broke')) }
            : {}),
        };
      },
      egressLocations: () => [KYIV],
      limiter: fastLimiter(),
      retryDelayMs: 0,
    });
  }

  it('writes nothing when another worker took the run over while it read the site', async () => {
    harness.site.routes = healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK });
    expect(await runWeek(0, contextOf(), takenOverHandler())).toEqual({ outcome: 'done' });

    const run = await db.prisma.healthRun.findFirstOrThrow();
    expect(run.status).toBe('running');
    expect(run.finishedAt).toBeNull();
    expect(run.startedAt?.toISOString()).toBe('2027-01-11T09:01:00.000Z');
    expect(await db.prisma.healthFinding.count()).toBe(0);
    expect(await db.prisma.alert.count()).toBe(0);
    expect(harness.notified).toEqual([]);
  });

  it('a failed run leaves the row of the worker that took it over', async () => {
    await expect(runWeek(0, contextOf(), takenOverHandler({ failAfter: true }))).rejects.toThrow(
      'our side broke',
    );
    const run = await db.prisma.healthRun.findFirstOrThrow();
    expect(run.status).toBe('running');
    expect(run.startedAt?.toISOString()).toBe('2027-01-11T09:01:00.000Z');
  });

  it('closes a slow-response alert on recovery and opens a new one, marked returned, with the new median', async () => {
    const timed = (ms: number) => {
      harness.site.routes = healthySite({ [HOME]: { ...html(HOME_HTML), timingMs: ms } });
    };
    for (const [index, ms] of [300, 300, 300].entries()) {
      timed(ms);
      await runWeek(index);
    }
    timed(1500);
    await runWeek(3);
    let rows = await alerts();
    expect(rows).toHaveLength(1);
    expect(payloadOf(rows[0]!).metric).toEqual([
      { name: 'ttfbMs', value: 1500 },
      { name: 'medianMs', value: 300 },
    ]);

    timed(1100);
    await runWeek(4);
    expect((await alerts())[0]?.resolvedAt).toBeNull();

    timed(350);
    await runWeek(5);
    rows = await alerts();
    expect(rows[0]?.resolvedAt?.toISOString()).toBe('2027-02-15T09:00:00.000Z');

    timed(2400);
    await runWeek(6);
    rows = await alerts();
    expect(rows).toHaveLength(2);
    expect(rows[1]?.resolvedAt).toBeNull();
    expect(rows[1]?.dedupKey).toMatch(/:2027-W08$/);
    expect(payloadOf(rows[1]!)).toMatchObject({
      returned: true,
      notify: true,
      metric: [
        { name: 'ttfbMs', value: 2400 },
        { name: 'medianMs', value: 725 },
      ],
    });
  });

  it('retires the alert of a page that is gone, and does not reopen it', async () => {
    const withImplants = (route: FakeRoute) => {
      harness.site.routes = healthySite({ [`${SITE}/implants`]: route });
    };
    withImplants(implantsPage(true));
    await runWeek(0);
    withImplants(implantsPage(false));
    await runWeek(1);
    let rows = await alerts();
    expect(rows.map((row) => row.kind)).toEqual(['structured-data-missing']);

    withImplants(text(404, 'gone'));
    await runWeek(2);
    rows = await alerts();
    expect(rows[0]?.resolvedAt?.toISOString()).toBe('2027-01-25T09:00:00.000Z');
    expect(payloadOf(rows[0]!).retired).toBe(true);
    const third = await db.prisma.healthRun.findFirstOrThrow({ where: { periodKey: week(2) } });
    const summary = readHealthSummary(third.summaryJson);
    expect(summary?.keyPagesChanged).toEqual({ reason: 'page-failed' });
    expect(summary?.retiredPages).toContain('https://smile.example/implants');
    expect(summary?.keyPages).not.toContain('https://smile.example/implants');

    withImplants(implantsPage(false));
    await runWeek(3);
    expect(await alerts()).toHaveLength(1);
  });

  it('an unreachable run resolves nothing but unavailability', async () => {
    harness.site.routes = healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK });
    await runWeek(0);
    harness.site.routes = healthySite({ [HOME]: text(503, 'down') });
    await runWeek(1);
    let rows = await alerts();
    expect(rows.map((row) => [row.kind, row.resolvedAt === null])).toEqual([
      ['robots-blocks-ai', true],
      ['site-unavailable', true],
    ]);
    const unreachable = await db.prisma.healthRun.findFirstOrThrow({
      where: { periodKey: week(1) },
    });
    expect(unreachable.status).toBe('unreachable');

    harness.site.routes = healthySite({ [`${SITE}/robots.txt`]: ROBOTS_BLOCK });
    await runWeek(2);
    rows = await alerts();
    expect(rows.map((row) => [row.kind, row.resolvedAt === null])).toEqual([
      ['robots-blocks-ai', true],
      ['site-unavailable', false],
    ]);
  });

  it('reports a refused check as checker-blocked, never as unavailable', async () => {
    harness.site.routes = healthySite({ [HOME]: text(403, 'forbidden') });
    await runWeek(0);
    const rows = await alerts();
    expect(rows.map((row) => row.kind)).toEqual(['checker-blocked']);
    expect(payloadOf(rows[0]!).metric).toEqual([{ name: 'httpStatus', value: 403 }]);
    const run = await db.prisma.healthRun.findFirstOrThrow();
    expect(run.status).toBe('partial');
  });
});
