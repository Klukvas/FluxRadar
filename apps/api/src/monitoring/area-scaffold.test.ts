// The scaffold of packages 6, 7 and 8: stubs that must stay inert, the pinned health reads
// (the only logic here) and the server wiring helper.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../http/logger.ts';
import { MockMailer } from '../email/mailer.ts';
import { RequestRateLimiter } from '../auth/rate-limit.ts';
import {
  createTestDb,
  describeDb,
  seedAccountWithProfile,
  type TestDb,
} from '../test-utils/test-db.ts';
import { seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';
import type { WorkerDeps } from '../orchestrator/deps.ts';
import {
  actionDescription,
  actionsForReport,
  actionTitle,
  topActionsForDigest,
} from './actions/top-actions.ts';
import { monitoringActionsRouter } from './actions/routes.ts';
import { createAlertNotifier, runNotificationSweeps } from './alerts/delivery.ts';
import { monitoringPublicRouter } from './alerts/public-routes.ts';
import { monitoringAlertsRouter } from './alerts/routes.ts';
import type { MonitoringAreaDeps } from './area-deps.ts';
import { readMonitoringEnv } from './config.ts';
import { draftAvailability } from './drafts/availability.ts';
import { monitoringDraftsRouter } from './drafts/routes.ts';
import {
  ALERTING_KINDS,
  HEALTH_FINDING_KINDS,
  HEALTH_KIND_SEVERITY,
  healthFindingDetailSchema,
  healthFingerprint,
  readFindingDetail,
  type HealthFindingDetail,
} from './health/finding-kinds.ts';
import { parseQaOriginMap } from './health/health-options.ts';
import {
  healthSummarySchema,
  latestHealthRun,
  openHealthFindings,
  readHealthSummary,
  subjectRechecked,
  type HealthPage,
  type HealthRunStatus,
  type HealthSummary,
} from './health/summary.ts';
import { grantScanWorkerDeps } from './monthly/grant-scan-wiring.ts';
import { monitoringReportsRouter } from './reports/routes.ts';
import { monitoringRuntimePlan } from './runtime-plan.ts';
import { withGrantScanWorkerDeps } from './server-wiring.ts';
import { createTelegramSender } from './telegram/sender.ts';
import { monitoringTelegramRouter } from './telegram/routes.ts';

const wiring = vi.hoisted(() => ({
  override: null as null | (() => Record<string, unknown>),
}));

vi.mock('./monthly/grant-scan-wiring.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./monthly/grant-scan-wiring.ts')>();
  return {
    ...actual,
    grantScanWorkerDeps: (options: Parameters<typeof actual.grantScanWorkerDeps>[0]) =>
      wiring.override?.() ?? actual.grantScanWorkerDeps(options),
  };
});

const HOME = 'https://example.com/';
const PAGE_A = 'https://example.com/a';

function page(url: string, overrides: Partial<HealthPage> = {}): HealthPage {
  return {
    url,
    status: 200,
    isHtml: true,
    title: 'Title',
    h1: 'Heading',
    structuredDataTypes: [],
    ...overrides,
  };
}

function summary(overrides: Partial<HealthSummary> = {}): HealthSummary {
  return {
    version: 1,
    checkedUrl: HOME,
    reachable: true,
    homeTtfbMs: 300,
    egressLocation: 'eu',
    requestCount: 8,
    pages: [page(HOME)],
    keyPagesChanged: null,
    sitemapPaths: [],
    directoryLinks: [],
    aiCrawlers: { status: 'checked', blocked: [], trainingOnlyBlocked: [] },
    certificate: { status: 'checked', validTo: '2027-06-01T00:00:00.000Z', daysLeft: 90 },
    llmsTxt: 'present',
    ...overrides,
  };
}

const DETAILS: readonly HealthFindingDetail[] = [
  { kind: 'site-unavailable', httpStatus: 503, reason: 'http-5xx' },
  { kind: 'site-unavailable', httpStatus: null, reason: 'dns' },
  { kind: 'checker-blocked', httpStatus: 403, reason: 'http-status' },
  { kind: 'checker-blocked', httpStatus: null, reason: 'bot-challenge' },
  { kind: 'robots-blocks-ai', agents: ['GPTBot', 'ClaudeBot'], purposes: ['search'] },
  { kind: 'certificate-expiring', validTo: '2027-01-20T00:00:00.000Z', daysLeft: 13 },
  { kind: 'certificate-invalid', reason: 'CERT_HAS_EXPIRED' },
  { kind: 'ttfb-regressed', ttfbMs: 1400, medianMs: 700, baselineRuns: 4, egressLocation: 'eu' },
  { kind: 'structured-data-missing', url: PAGE_A, previousTypes: ['LocalBusiness'] },
  { kind: 'page-rule', ruleId: 'missing-title', url: PAGE_A },
  { kind: 'llms-txt-missing' },
];

describe('health finding kinds', () => {
  it('pins a severity for every kind and the alerting set of D-C60', () => {
    expect(Object.keys(HEALTH_KIND_SEVERITY).sort()).toEqual([...HEALTH_FINDING_KINDS].sort());
    expect(HEALTH_KIND_SEVERITY['checker-blocked']).toBe('warning');
    expect(HEALTH_KIND_SEVERITY['site-unavailable']).toBe('critical');
    expect(HEALTH_KIND_SEVERITY['llms-txt-missing']).toBe('info');
    expect([...ALERTING_KINDS].sort()).toEqual(
      HEALTH_FINDING_KINDS.filter(
        (kind) => kind !== 'page-rule' && kind !== 'llms-txt-missing',
      ).sort(),
    );
  });

  it('round-trips the detail of every kind, including checker-blocked', () => {
    expect(new Set(DETAILS.map((detail) => detail.kind))).toEqual(new Set(HEALTH_FINDING_KINDS));
    for (const detail of DETAILS) {
      expect(healthFindingDetailSchema.parse(detail)).toEqual(detail);
      expect(readFindingDetail(JSON.stringify(detail))).toEqual(detail);
    }
  });

  it('reads nothing from a stored detail it cannot understand', () => {
    expect(readFindingDetail('not json')).toBeNull();
    expect(readFindingDetail('{}')).toBeNull();
    expect(
      readFindingDetail(JSON.stringify({ kind: 'checker-blocked', httpStatus: 404, reason: 'x' })),
    ).toBeNull();
    expect(readFindingDetail(JSON.stringify({ kind: 'llms-txt-missing', extra: 1 }))).toBeNull();
  });

  it('fingerprints by site, kind and subject, not by metrics', () => {
    const slow = {
      kind: 'ttfb-regressed',
      ttfbMs: 1400,
      medianMs: 700,
      baselineRuns: 4,
      egressLocation: 'eu',
    } as const;
    expect(healthFingerprint('s1', slow)).toBe(healthFingerprint('s1', { ...slow, ttfbMs: 2500 }));
    expect(healthFingerprint('s1', slow)).not.toBe(healthFingerprint('s2', slow));
    const robots = { kind: 'robots-blocks-ai', agents: ['A', 'B'], purposes: ['search'] } as const;
    expect(healthFingerprint('s1', robots)).toBe(
      healthFingerprint('s1', { ...robots, agents: ['B', 'A'] }),
    );
    const rule = { kind: 'page-rule', ruleId: 'r1', url: PAGE_A } as const;
    expect(healthFingerprint('s1', rule)).not.toBe(
      healthFingerprint('s1', { ...rule, ruleId: 'r2' }),
    );
    expect(healthFingerprint('s1', rule)).not.toBe(healthFingerprint('s1', { ...rule, url: HOME }));
  });
});

describe('health summary', () => {
  it('round-trips and refuses what is unreadable or over its bounds', () => {
    const value = summary({ keyPagesChanged: { reason: 'first-run' }, llmsTxt: 'unknown' });
    expect(healthSummarySchema.parse(value)).toEqual(value);
    expect(readHealthSummary(JSON.stringify(value))).toEqual(value);
    expect(readHealthSummary('{}')).toBeNull();
    expect(readHealthSummary('nope')).toBeNull();
    expect(readHealthSummary(JSON.stringify(summary({ requestCount: 26 })))).toBeNull();
    const twelvePages = Array.from({ length: 12 }, (_, index) => page(`${HOME}p${String(index)}`));
    expect(readHealthSummary(JSON.stringify(summary({ pages: twelvePages })))).toBeNull();
  });
});

describe('subjectRechecked (P2)', () => {
  const completed = (value: HealthSummary | null) => ({
    status: 'completed' as const,
    summary: value,
  });

  it('needs the exact page fetched with 200 and HTML', () => {
    const rule: HealthFindingDetail = { kind: 'page-rule', ruleId: 'r', url: PAGE_A };
    expect(subjectRechecked(rule, completed(summary({ pages: [page(HOME), page(PAGE_A)] })))).toBe(
      true,
    );
    expect(subjectRechecked(rule, completed(summary()))).toBe(false);
    expect(
      subjectRechecked(
        rule,
        completed(summary({ pages: [page(HOME), page(PAGE_A, { status: 404 })] })),
      ),
    ).toBe(false);
    expect(
      subjectRechecked(
        rule,
        completed(summary({ pages: [page(HOME), page(PAGE_A, { isHtml: false })] })),
      ),
    ).toBe(false);
    const structured: HealthFindingDetail = {
      kind: 'structured-data-missing',
      url: PAGE_A,
      previousTypes: ['X'],
    };
    expect(subjectRechecked(structured, completed(summary()))).toBe(false);
  });

  describe('structured-data-missing needs the markup back, not just the page', () => {
    const structured: HealthFindingDetail = {
      kind: 'structured-data-missing',
      url: PAGE_A,
      previousTypes: ['LocalBusiness'],
    };
    const withPageA = (overrides: Partial<HealthPage>) =>
      completed(summary({ pages: [page(HOME), page(PAGE_A, overrides)] }));

    it('stays open when the page was fetched fine and still has no types', () => {
      expect(subjectRechecked(structured, withPageA({ structuredDataTypes: [] }))).toBe(false);
    });

    it('closes once the page carries structured data again', () => {
      expect(
        subjectRechecked(structured, withPageA({ structuredDataTypes: ['Organization'] })),
      ).toBe(true);
    });

    it('stays open when types are present on a page that did not fetch as HTML 200', () => {
      expect(
        subjectRechecked(structured, withPageA({ structuredDataTypes: ['X'], status: 500 })),
      ).toBe(false);
      expect(
        subjectRechecked(structured, withPageA({ structuredDataTypes: ['X'], isHtml: false })),
      ).toBe(false);
    });
  });

  describe('ttfb-regressed needs the response fast again, against the median it opened with', () => {
    const slow: HealthFindingDetail = {
      kind: 'ttfb-regressed',
      ttfbMs: 2400,
      medianMs: 1000,
      baselineRuns: 4,
      egressLocation: 'eu',
    };
    const measured = (homeTtfbMs: number | null) => completed(summary({ homeTtfbMs }));

    it('stays open on a slow site whose current measurement is still slow', () => {
      expect(subjectRechecked(slow, measured(2300))).toBe(false);
      expect(subjectRechecked(slow, measured(1301))).toBe(false);
    });

    it('closes at or below 700 ms, or within 1.3 times the median stored with the finding', () => {
      expect(subjectRechecked(slow, measured(1300))).toBe(true);
      expect(subjectRechecked({ ...slow, medianMs: 400 }, measured(700))).toBe(true);
      expect(subjectRechecked({ ...slow, medianMs: 400 }, measured(701))).toBe(false);
      expect(subjectRechecked({ ...slow, medianMs: 600 }, measured(780))).toBe(true);
      expect(subjectRechecked({ ...slow, medianMs: 600 }, measured(781))).toBe(false);
    });

    it('stays open when the home page could not be timed at all', () => {
      expect(subjectRechecked(slow, measured(null))).toBe(false);
    });
  });

  it('needs the probe of a site-level finding to have run', () => {
    const robots: HealthFindingDetail = {
      kind: 'robots-blocks-ai',
      agents: ['GPTBot'],
      purposes: ['search'],
    };
    const expiring: HealthFindingDetail = {
      kind: 'certificate-expiring',
      validTo: 'x',
      daysLeft: 5,
    };
    const slow: HealthFindingDetail = {
      kind: 'ttfb-regressed',
      ttfbMs: 1,
      medianMs: 1,
      baselineRuns: 3,
      egressLocation: 'eu',
    };
    const blocked: HealthFindingDetail = {
      kind: 'checker-blocked',
      httpStatus: 403,
      reason: 'http-status',
    };
    const llms: HealthFindingDetail = { kind: 'llms-txt-missing' };
    expect(subjectRechecked(robots, completed(summary()))).toBe(true);
    expect(
      subjectRechecked(
        robots,
        completed(
          summary({
            aiCrawlers: { status: 'robots-unavailable', blocked: [], trainingOnlyBlocked: [] },
          }),
        ),
      ),
    ).toBe(false);
    expect(
      subjectRechecked(
        expiring,
        completed(
          summary({ certificate: { status: 'unverified', validTo: null, daysLeft: null } }),
        ),
      ),
    ).toBe(false);
    expect(subjectRechecked(slow, completed(summary({ homeTtfbMs: null })))).toBe(false);
    expect(
      subjectRechecked(blocked, completed(summary({ pages: [page(HOME, { status: null })] }))),
    ).toBe(false);
    expect(subjectRechecked(blocked, completed(summary()))).toBe(true);
    expect(subjectRechecked(llms, completed(summary({ llmsTxt: 'unknown' })))).toBe(false);
    expect(subjectRechecked(llms, completed(summary({ llmsTxt: 'missing' })))).toBe(true);
  });

  it('lets an unreachable run re-check only site-unavailable, and an unfinished run nothing', () => {
    const down: HealthFindingDetail = {
      kind: 'site-unavailable',
      httpStatus: null,
      reason: 'timeout',
    };
    const rule: HealthFindingDetail = { kind: 'page-rule', ruleId: 'r', url: PAGE_A };
    const unreachable = { status: 'unreachable' as const, summary: null };
    expect(subjectRechecked(down, unreachable)).toBe(true);
    expect(
      subjectRechecked(rule, {
        status: 'unreachable',
        summary: summary({ pages: [page(PAGE_A)] }),
      }),
    ).toBe(false);
    for (const status of ['running', 'skipped'] as const) {
      expect(subjectRechecked(down, { status, summary: null })).toBe(false);
      expect(subjectRechecked(rule, { status, summary: summary({ pages: [page(PAGE_A)] }) })).toBe(
        false,
      );
    }
  });
});

describe('stubs stay inert', () => {
  const prisma = {} as unknown as PrismaClient;
  const now = () => new Date('2027-01-11T09:00:00Z');
  const actionDeps = { prisma, now, graceDays: 7 };

  it('reports drafts as unavailable', async () => {
    await expect(draftAvailability(actionDeps, 'site')).resolves.toEqual({
      available: false,
      leftThisMonth: 0,
      nextSlotDate: null,
    });
  });

  it('returns no actions and a title that is the kind', async () => {
    await expect(topActionsForDigest(actionDeps, 'account', 3)).resolves.toEqual([]);
    await expect(
      actionsForReport(actionDeps, 'site', { start: now(), end: now() }),
    ).resolves.toEqual({ open: [], done: [], resolved: [] });
    expect(actionTitle({ kind: 'add-llms-txt', params: {} }, 'uk')).toBe('add-llms-txt');
    expect(actionDescription({ kind: 'add-llms-txt', params: {} }, 'en')).toBe('');
  });

  it('notifies and sweeps nothing, and never throws', async () => {
    const mailer = new MockMailer();
    const deps = {
      prisma,
      now,
      mailer,
      logger: silentLogger,
      frontendOrigin: 'http://x',
      telegram: null,
    };
    await expect(createAlertNotifier(deps).notifyNewAlerts('run')).resolves.toBeUndefined();
    await expect(runNotificationSweeps(deps)).resolves.toEqual({ email: 0, telegram: 0 });
    expect(mailer.messages).toEqual([]);
  });

  it('has no Telegram sender, and no grant-scan wiring while monitoring is off, so grant spend stays fail-closed', () => {
    const env = readMonitoringEnv({
      MONITORING_TELEGRAM_BOT_TOKEN: 't',
      MONITORING_TELEGRAM_BOT_USERNAME: 'u',
      MONITORING_TELEGRAM_WEBHOOK_SECRET: 's',
    });
    if (env.state !== 'ok') throw new Error('env should be valid');
    expect(
      createTelegramSender(env.env.telegram, { prisma, now, logger: silentLogger }),
    ).toBeNull();
    expect(
      grantScanWorkerDeps({ plan: monitoringRuntimePlan({}), prisma, now, logger: silentLogger }),
    ).toEqual({});
  });

  it('mounts no route in any area router and none in the public router', () => {
    const area: MonitoringAreaDeps = {
      prisma,
      now,
      plan: monitoringRuntimePlan({}),
      graceDays: 7,
      frontendOrigin: 'http://x',
    };
    const routers: readonly Router[] = [
      monitoringAlertsRouter(area),
      monitoringTelegramRouter(area),
      monitoringActionsRouter(area),
      monitoringDraftsRouter(area),
      monitoringReportsRouter(area),
      monitoringPublicRouter({
        prisma,
        now,
        requestRateLimiter: new RequestRateLimiter(),
        logger: silentLogger,
      }),
    ];
    for (const router of routers) expect(router.stack).toHaveLength(0);
  });

  it('refuses a QA origin map that points anywhere but loopback', () => {
    expect(() => parseQaOriginMap('a.test=http://example.com')).toThrow();
    expect([...parseQaOriginMap('a.test=http://127.0.0.1:4545')]).toEqual([
      ['a.test', 'http://127.0.0.1:4545'],
    ]);
  });
});

describe('withGrantScanWorkerDeps', () => {
  const prisma = {} as unknown as PrismaClient;
  const options = {
    plan: monitoringRuntimePlan({}),
    prisma,
    now: () => new Date('2027-01-11T09:00:00Z'),
    logger: silentLogger,
  };
  const aiProvider = (name: string): WorkerDeps['createAiProvider'] =>
    (() => ({ name })) as unknown as WorkerDeps['createAiProvider'];
  const base: WorkerDeps = {
    prisma,
    logger: silentLogger,
    createAiProvider: aiProvider('base'),
    crawl: { dangerouslyAllowLoopback: true },
  };

  it('changes nothing while monitoring is off (the grant-scan wiring gives nothing)', () => {
    wiring.override = null;
    const result = withGrantScanWorkerDeps(base, options);
    expect(result).toEqual(base);
    expect(result.grantSpend).toBeUndefined();
    expect(result.createAiProvider).toBe(base.createAiProvider);
  });

  describe('with a filled-in wiring', () => {
    const grantSpend = { marker: 'grant-spend' } as unknown as WorkerDeps['grantSpend'];
    const wrapped = aiProvider('wrapped');
    const qaCrawl = { dangerouslyAllowLoopback: true, limiter: undefined };

    function fill(): void {
      wiring.override = () => ({
        grantSpend,
        wrapCreateAiProvider: vi.fn(() => wrapped),
        crawl: qaCrawl,
      });
    }

    it('adds the spend ledger, wraps the base factory and takes the QA crawl', () => {
      fill();
      const result = withGrantScanWorkerDeps({ ...base, crawl: undefined }, options);
      expect(result.grantSpend).toBe(grantSpend);
      expect(result.createAiProvider).toBe(wrapped);
      expect(result.crawl).toBe(qaCrawl);
    });

    it('keeps an explicit createAiProvider and crawl over the wiring', () => {
      fill();
      const explicit = aiProvider('explicit');
      const explicitCrawl = { dangerouslyAllowLoopback: false };
      const result = withGrantScanWorkerDeps(
        { ...base, createAiProvider: explicit },
        { ...options, explicitCreateAiProvider: explicit, explicitCrawl },
      );
      expect(result.createAiProvider).toBe(explicit);
      expect(result.crawl).toBe(explicitCrawl);
      expect(result.grantSpend).toBe(grantSpend);
    });
  });

  afterAll(() => {
    wiring.override = null;
  });
});

describeDb('the pinned health reads over seeded rows', () => {
  let db: TestDb;
  let siteId: string;
  let otherSiteId: string;
  let sequence = 0;

  beforeAll(async () => {
    db = await createTestDb();
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    siteId = site.id;
    const profile = await db.prisma.siteProfile.create({
      data: { accountId: account.accountId, name: 'Other', domain: 'https://other.example' },
    });
    otherSiteId = (
      await seedMonitoredSite(db.prisma, {
        accountId: account.accountId,
        siteProfileId: profile.id,
        subscriptionId: subscription.id,
        domain: 'https://other.example',
      })
    ).id;
  });

  afterAll(async () => {
    await db.cleanup();
  });

  async function seedRun(input: {
    readonly site?: string;
    readonly finishedAt: string | null;
    readonly status: HealthRunStatus;
    readonly summary?: HealthSummary | string;
    readonly findings?: readonly HealthFindingDetail[];
  }) {
    sequence += 1;
    const site = input.site ?? siteId;
    const finishedAt = input.finishedAt === null ? null : new Date(input.finishedAt);
    return db.prisma.healthRun.create({
      data: {
        monitoredSiteId: site,
        periodKey: `2027-W${String(sequence).padStart(2, '0')}`,
        status: input.status,
        summaryJson:
          typeof input.summary === 'string'
            ? input.summary
            : JSON.stringify(input.summary ?? summary()),
        startedAt: finishedAt,
        finishedAt,
        findings: {
          create: (input.findings ?? []).map((detail) => ({
            monitoredSiteId: site,
            kind: detail.kind,
            ruleId: detail.kind === 'page-rule' ? detail.ruleId : null,
            url: 'url' in detail ? detail.url : HOME,
            severity: HEALTH_KIND_SEVERITY[detail.kind],
            fingerprint: healthFingerprint(site, detail),
            detailJson: JSON.stringify(detail),
          })),
        },
      },
    });
  }

  async function reset(): Promise<void> {
    await db.prisma.healthRun.deleteMany({});
  }

  describe('latestHealthRun', () => {
    it('is the newest finished run at or before asOf, and null for a site with none', async () => {
      await reset();
      const early = await seedRun({ finishedAt: '2027-01-11T09:00:00Z', status: 'completed' });
      const late = await seedRun({ finishedAt: '2027-01-18T09:00:00Z', status: 'completed' });
      await seedRun({ finishedAt: null, status: 'running' });
      await seedRun({ finishedAt: '2027-01-25T09:00:00Z', status: 'skipped' });
      const at = (iso: string) => latestHealthRun(db.prisma, siteId, { asOf: new Date(iso) });
      expect(await at('2027-01-10T00:00:00Z')).toBeNull();
      expect((await at('2027-01-11T09:00:00Z'))?.id).toBe(early.id);
      expect((await at('2027-01-17T00:00:00Z'))?.id).toBe(early.id);
      expect((await at('2027-02-01T00:00:00Z'))?.id).toBe(late.id);
      expect(
        await latestHealthRun(db.prisma, otherSiteId, { asOf: new Date('2027-02-01T00:00:00Z') }),
      ).toBeNull();
    });

    it('reads the summary, and only readable runs when asked', async () => {
      await reset();
      const readable = await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'partial',
        summary: summary({ homeTtfbMs: 410 }),
      });
      await seedRun({ finishedAt: '2027-01-18T09:00:00Z', status: 'unreachable', summary: '{}' });
      const asOf = new Date('2027-02-01T00:00:00Z');
      const any = await latestHealthRun(db.prisma, siteId, { asOf });
      expect(any?.status).toBe('unreachable');
      expect(any?.summary).toBeNull();
      const onlyReadable = await latestHealthRun(db.prisma, siteId, { asOf, readable: true });
      expect(onlyReadable).toMatchObject({ id: readable.id, status: 'partial' });
      expect(onlyReadable?.summary?.homeTtfbMs).toBe(410);
      expect(onlyReadable?.finishedAt).toEqual(new Date('2027-01-11T09:00:00Z'));
    });
  });

  describe('openHealthFindings', () => {
    const asOf = new Date('2027-03-01T00:00:00Z');
    const rule: HealthFindingDetail = { kind: 'page-rule', ruleId: 'missing-title', url: PAGE_A };
    const robots: HealthFindingDetail = {
      kind: 'robots-blocks-ai',
      agents: ['GPTBot'],
      purposes: ['search'],
    };
    const down: HealthFindingDetail = {
      kind: 'site-unavailable',
      httpStatus: null,
      reason: 'timeout',
    };

    it('keeps a page finding open until the page is fetched again and passes', async () => {
      await reset();
      const first = await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [rule],
      });
      await seedRun({ finishedAt: '2027-01-18T09:00:00Z', status: 'completed' });
      const stillOpen = await openHealthFindings(db.prisma, siteId, asOf);
      expect(stillOpen).toHaveLength(1);
      expect(stillOpen[0]).toMatchObject({
        kind: 'page-rule',
        severity: 'warning',
        detail: rule,
        lastRunId: first.id,
        firstSeenAt: new Date('2027-01-11T09:00:00Z'),
      });
      await seedRun({
        finishedAt: '2027-01-25T09:00:00Z',
        status: 'completed',
        summary: summary({ pages: [page(HOME), page(PAGE_A)] }),
      });
      expect(await openHealthFindings(db.prisma, siteId, asOf)).toEqual([]);
    });

    it('keeps structured-data-missing open until the markup is back on the page', async () => {
      await reset();
      const missing: HealthFindingDetail = {
        kind: 'structured-data-missing',
        url: PAGE_A,
        previousTypes: ['LocalBusiness'],
      };
      await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [missing],
      });
      await seedRun({
        finishedAt: '2027-01-18T09:00:00Z',
        status: 'completed',
        summary: summary({ pages: [page(HOME), page(PAGE_A)] }),
      });
      expect(await openHealthFindings(db.prisma, siteId, asOf)).toHaveLength(1);
      await seedRun({
        finishedAt: '2027-01-25T09:00:00Z',
        status: 'completed',
        summary: summary({ pages: [page(HOME), page(PAGE_A, { structuredDataTypes: ['Org'] })] }),
      });
      expect(await openHealthFindings(db.prisma, siteId, asOf)).toEqual([]);
    });

    it('keeps ttfb-regressed open while the site stays slow, even as its rolling median drifts up', async () => {
      await reset();
      const slow: HealthFindingDetail = {
        kind: 'ttfb-regressed',
        ttfbMs: 2400,
        medianMs: 1000,
        baselineRuns: 4,
        egressLocation: 'eu',
      };
      await seedRun({ finishedAt: '2027-01-11T09:00:00Z', status: 'completed', findings: [slow] });
      await seedRun({
        finishedAt: '2027-01-18T09:00:00Z',
        status: 'completed',
        summary: summary({ homeTtfbMs: 2200 }),
      });
      expect(await openHealthFindings(db.prisma, siteId, asOf)).toHaveLength(1);
      await seedRun({
        finishedAt: '2027-01-25T09:00:00Z',
        status: 'completed',
        summary: summary({ homeTtfbMs: 300 }),
      });
      expect(await openHealthFindings(db.prisma, siteId, asOf)).toEqual([]);
    });

    it('judges recovery against the median the episode opened with, not the latest re-emission', async () => {
      await reset();
      const opening: HealthFindingDetail = {
        kind: 'ttfb-regressed',
        ttfbMs: 2400,
        medianMs: 1000,
        baselineRuns: 4,
        egressLocation: 'eu',
      };
      const drifted: HealthFindingDetail = { ...opening, ttfbMs: 2800, medianMs: 1800 };
      await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [opening],
      });
      await seedRun({
        finishedAt: '2027-01-18T09:00:00Z',
        status: 'completed',
        summary: summary({ homeTtfbMs: 2800 }),
        findings: [drifted],
      });
      // 2200 is within 1.3 x the drifted 1800 median (2340), but nowhere near the opening 1000.
      await seedRun({
        finishedAt: '2027-01-25T09:00:00Z',
        status: 'completed',
        summary: summary({ homeTtfbMs: 2200 }),
      });
      const [stillOpen] = await openHealthFindings(db.prisma, siteId, asOf);
      expect(stillOpen).toMatchObject({ kind: 'ttfb-regressed', detail: drifted });
      await seedRun({
        finishedAt: '2027-02-01T09:00:00Z',
        status: 'completed',
        summary: summary({ homeTtfbMs: 1300 }),
      });
      expect(await openHealthFindings(db.prisma, siteId, new Date('2027-03-02T00:00:00Z'))).toEqual(
        [],
      );
    });

    it('lets an unreachable run close only site-unavailable', async () => {
      await reset();
      await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [down, robots],
      });
      await seedRun({ finishedAt: '2027-01-18T09:00:00Z', status: 'unreachable', summary: '{}' });
      const open = await openHealthFindings(db.prisma, siteId, asOf);
      expect(open.map((finding) => finding.kind)).toEqual(['robots-blocks-ai']);
    });

    it('closes a finding a readable run re-checked, and opens a new episode if it returns', async () => {
      await reset();
      await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [robots],
      });
      await seedRun({ finishedAt: '2027-01-18T09:00:00Z', status: 'completed' });
      expect(await openHealthFindings(db.prisma, siteId, asOf)).toEqual([]);
      const back = await seedRun({
        finishedAt: '2027-01-25T09:00:00Z',
        status: 'completed',
        findings: [robots],
      });
      const [reopened] = await openHealthFindings(db.prisma, siteId, asOf);
      expect(reopened).toMatchObject({
        lastRunId: back.id,
        firstSeenAt: new Date('2027-01-25T09:00:00Z'),
      });
    });

    it('keeps the first sighting across runs that still have the finding', async () => {
      await reset();
      await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [robots],
      });
      const latest = await seedRun({
        finishedAt: '2027-01-18T09:00:00Z',
        status: 'partial',
        findings: [robots],
      });
      const [open] = await openHealthFindings(db.prisma, siteId, asOf);
      expect(open).toMatchObject({
        firstSeenAt: new Date('2027-01-11T09:00:00Z'),
        lastRunId: latest.id,
      });
    });

    it('ignores runs after asOf, unfinished runs, other sites and unreadable rows', async () => {
      await reset();
      await seedRun({
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [robots],
      });
      await seedRun({ finishedAt: '2027-02-08T09:00:00Z', status: 'completed' });
      await seedRun({ finishedAt: null, status: 'running', findings: [rule] });
      await seedRun({
        site: otherSiteId,
        finishedAt: '2027-01-11T09:00:00Z',
        status: 'completed',
        findings: [down],
      });
      const run = await seedRun({
        finishedAt: '2027-01-18T09:00:00Z',
        status: 'completed',
        findings: [robots, rule],
      });
      await db.prisma.healthFinding.updateMany({
        where: { healthRunId: run.id, kind: 'page-rule' },
        data: { detailJson: '{"kind":"nope"}' },
      });
      const open = await openHealthFindings(db.prisma, siteId, new Date('2027-02-01T00:00:00Z'));
      expect(open.map((finding) => finding.kind)).toEqual(['robots-blocks-ai']);
    });
  });
});
