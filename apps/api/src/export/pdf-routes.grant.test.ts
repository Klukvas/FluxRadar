// Whose brand a monthly grant scan's PDF carries. A grant scan has no purchase, and the plan it
// runs on is Complete for Pro and Agency alike, so "Complete supports white label" would brand a
// Pro subscriber's report. The grant, frozen at the month's start from the tier, decides instead
// (R2, D-C6): Agency is branded, Pro is the plain FluxRadar report.

import express from 'express';
import request, { type Test } from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';

import { errorHandler } from '../http/error-handler.ts';
import { silentLogger } from '../http/logger.ts';
import { extractPdfPages } from '../test-utils/pdf-text.ts';
import { reportPdfRouter, type PdfRouterDeps } from './pdf-routes.ts';

const ACCOUNT_ID = 'account_xyz';
const SESSION_COOKIE = 'fluxradar_session=test-token-00000000000000000000000000000000';
const BRAND = { displayName: 'Studio Blue', accent: '#123456', contactLine: 'a@b.co', logo: null };
const UNBRANDED = 'fluxradar-example.com-scan_abc123.pdf';
const BRANDED = 'report-example.com-scan_abc123.pdf';

function grantScan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'scan_abc123',
    accountId: ACCOUNT_ID,
    siteProfileId: 'profile_1',
    plan: 'Complete',
    domain: 'https://example.com',
    status: 'Completed',
    statusReason: null,
    rulesetVersion: '1',
    purchaseId: null,
    purchase: null,
    monitoringGrantKey: 'grant_1',
    monthlyScanGrant: {
      status: 'completed',
      periodKey: 'sm-2027-01-10',
      budgetMicroUsd: 1_300_000n,
      committedMicroUsd: 500_000n,
      subscription: null,
    },
    startedAt: new Date('2026-09-05T01:00:00Z'),
    completedAt: new Date('2026-09-05T01:05:00Z'),
    createdAt: new Date('2026-09-05T00:59:00Z'),
    modules: [],
    ...overrides,
  };
}

function oneTimeScan(plan: string): Record<string, unknown> {
  return grantScan({
    plan,
    purchaseId: 'purchase_1',
    purchase: {
      status: 'paid',
      entitlement: { suspended: false, expiresAt: new Date('2099-01-01T00:00:00Z') },
    },
    monitoringGrantKey: null,
    monthlyScanGrant: null,
  });
}

function makePrisma(
  scan: Record<string, unknown>,
  grantRow: { whiteLabel: boolean; aiRequestLimit?: number } | null,
) {
  const findUnique = vi.fn().mockResolvedValue(grantRow);
  const prisma = {
    scan: { findFirst: vi.fn().mockResolvedValue(scan) },
    monthlyScanGrant: { findUnique },
    issue: {
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
    },
    exportArtifact: { upsert: vi.fn().mockResolvedValue({}) },
    session: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ accountId: ACCOUNT_ID, expiresAt: new Date('2099-01-01') }),
    },
  } as unknown as PrismaClient;
  return { prisma, findUnique };
}

function download(
  prisma: PrismaClient,
  overrides: Partial<PdfRouterDeps> = {},
  language = 'en',
): Test {
  const app = express();
  app.use(
    reportPdfRouter({
      prisma,
      now: () => new Date('2026-09-22T12:00:00.000Z'),
      objectStore: null,
      logger: silentLogger,
      ...overrides,
    }),
  );
  app.use(errorHandler(silentLogger));
  return request(app)
    .get(`/scans/scan_abc123/report.pdf?language=${language}`)
    .set('Cookie', SESSION_COOKIE);
}

/** Page one's text, read back out of the downloaded file. */
function coverText(body: Buffer): string {
  return (extractPdfPages(body)[0] ?? '').replaceAll(/\s+/g, ' ');
}

describe('the brand of a monthly grant scan', () => {
  it('stays plain for a Pro month, although its plan is Complete', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma, findUnique } = makePrisma(grantScan(), { whiteLabel: false });

    const response = await download(prisma, { loadBrand }).buffer(true);

    expect(response.status).toBe(200);
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'grant_1' } }));
    expect(loadBrand).not.toHaveBeenCalled();
    expect(response.headers['content-disposition']).toContain(UNBRANDED);
    expect(response.body.toString('latin1')).toMatch(/FluxRadar/);
  });

  it('carries the account brand for an Agency month', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma } = makePrisma(grantScan(), { whiteLabel: true });

    const response = await download(prisma, { loadBrand }).buffer(true);

    expect(response.status).toBe(200);
    expect(loadBrand).toHaveBeenCalledExactlyOnceWith(ACCOUNT_ID);
    expect(response.headers['content-disposition']).toContain(BRANDED);
    expect(response.body.toString('latin1')).not.toMatch(/FluxRadar/);
  });

  it('is plain for a Monitor month on Basic, which never supported a brand', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma } = makePrisma(grantScan({ plan: 'Basic' }), { whiteLabel: false });

    const response = await download(prisma, { loadBrand });

    expect(response.status).toBe(200);
    expect(loadBrand).not.toHaveBeenCalled();
  });

  it('is plain when the grant row cannot be read: no brand is the safe answer', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma } = makePrisma(grantScan(), null);

    const response = await download(prisma, { loadBrand });

    expect(response.status).toBe(200);
    expect(loadBrand).not.toHaveBeenCalled();
    expect(response.headers['content-disposition']).toContain(UNBRANDED);
  });

  it('is plain when the marker is missing and only the relation says it is a grant scan', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma, findUnique } = makePrisma(grantScan({ monitoringGrantKey: null }), {
      whiteLabel: true,
    });

    const response = await download(prisma, { loadBrand });

    expect(response.status).toBe(200);
    expect(findUnique).not.toHaveBeenCalled();
    expect(loadBrand).not.toHaveBeenCalled();
  });

  it('refuses the report of a voided grant', async () => {
    const { prisma } = makePrisma(
      grantScan({
        monthlyScanGrant: {
          status: 'void',
          periodKey: 'sm-2027-01-10',
          budgetMicroUsd: 1_300_000n,
          committedMicroUsd: 0n,
          subscription: null,
        },
      }),
      { whiteLabel: true },
    );

    const response = await download(prisma, { loadBrand: vi.fn() });

    expect(response.status).toBe(403);
    expect(response.headers['content-type']).not.toContain('application/pdf');
  });
});

describe('the reduced-limit label of a monthly grant scan', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('prints the request limit the scan ran with on page one: min(plan, grant)', async () => {
    const { prisma } = makePrisma(grantScan(), { whiteLabel: false, aiRequestLimit: 60 });

    const response = await download(prisma, { loadBrand: vi.fn() }).buffer(true);

    expect(response.status).toBe(200);
    expect(coverText(response.body)).toContain(
      'Subscription monthly scan: up to 60 assistant requests, 1 search each',
    );
  });

  it('lowers N to the operator limit when one is set, and never lifts it above the plan', async () => {
    vi.stubEnv('MONITORING_SCAN_AI_REQUEST_LIMIT', '30');
    const lowered = makePrisma(grantScan(), { whiteLabel: false, aiRequestLimit: 100 });
    const loweredText = coverText((await download(lowered.prisma).buffer(true)).body);
    expect(loweredText).toContain('up to 30 assistant requests, 1 search each');

    vi.stubEnv('MONITORING_SCAN_AI_REQUEST_LIMIT', '500');
    const basic = makePrisma(grantScan({ plan: 'Basic' }), {
      whiteLabel: false,
      aiRequestLimit: 100,
    });
    const basicText = coverText((await download(basic.prisma).buffer(true)).body);
    expect(basicText).toContain('up to 50 assistant requests, 1 search each');
  });

  it('calls the limit a lower ceiling only where it is below the one-time scan of the plan', async () => {
    const comparison = 'a lower ceiling than a one-time scan';
    const basic = makePrisma(grantScan({ plan: 'Basic' }), {
      whiteLabel: false,
      aiRequestLimit: 100,
    });
    const basicText = coverText((await download(basic.prisma).buffer(true)).body);
    expect(basicText).toContain('up to 50 assistant requests, 1 search each');
    expect(basicText).not.toContain(comparison);

    const complete = makePrisma(grantScan(), { whiteLabel: false, aiRequestLimit: 100 });
    const completeText = coverText((await download(complete.prisma).buffer(true)).body);
    expect(completeText).toContain(`1 search each, ${comparison}`);
  });

  it('never compares with a one-time scan on a branded cover', async () => {
    const { prisma } = makePrisma(grantScan(), { whiteLabel: true, aiRequestLimit: 100 });

    const response = await download(prisma, {
      loadBrand: vi.fn().mockResolvedValue(BRAND),
    }).buffer(true);

    const text = coverText(response.body);
    expect(response.headers['content-disposition']).toContain(BRANDED);
    expect(text).toContain('up to 100 assistant requests, 1 search each');
    expect(text).not.toContain('lower ceiling');
    expect(text).not.toContain('one-time scan');
  });

  it('prints the limit the scan recorded, not one worked out today with another operator setting', async () => {
    vi.stubEnv('MONITORING_SCAN_AI_REQUEST_LIMIT', '90');
    const recorded = grantScan({
      modules: [
        {
          module: 'SEO',
          runtimeStatus: 'Completed',
          statusReason: null,
          usableOutput: true,
          coverage: 1,
          score: 80,
          metadataJson: JSON.stringify({ grantStop: 'budget', grantRequestLimit: 20 }),
        },
      ],
    });
    const { prisma } = makePrisma(recorded, { whiteLabel: false, aiRequestLimit: 100 });

    const response = await download(prisma, { loadBrand: vi.fn() }).buffer(true);

    expect(coverText(response.body)).toContain('up to 20 assistant requests, 1 search each');
  });

  it('keeps the label on the agency cover, which leaves out the Plan cell', async () => {
    const { prisma } = makePrisma(grantScan(), { whiteLabel: true, aiRequestLimit: 100 });

    const response = await download(prisma, {
      loadBrand: vi.fn().mockResolvedValue(BRAND),
    }).buffer(true);

    const text = coverText(response.body);
    expect(response.headers['content-disposition']).toContain(BRANDED);
    expect(text).toContain(
      'Subscription monthly scan: up to 100 assistant requests, 1 search each',
    );
  });

  it('is written in Ukrainian in a Ukrainian report', async () => {
    const { prisma } = makePrisma(grantScan(), { whiteLabel: false, aiRequestLimit: 100 });

    const response = await download(prisma, {}, 'uk').buffer(true);

    expect(coverText(response.body)).toContain(
      'Місячне сканування за підпискою: до 100 запитів до асистентів, по 1 пошуку на кожен',
    );
  });

  it('is absent from a one-time scan, which reads no grant row', async () => {
    const { prisma, findUnique } = makePrisma(oneTimeScan('Complete'), null);

    const response = await download(prisma, { loadBrand: vi.fn() }).buffer(true);

    expect(response.status).toBe(200);
    expect(findUnique).not.toHaveBeenCalled();
    expect(coverText(response.body)).not.toContain('Subscription monthly scan');
  });
});

describe('a one-time scan keeps deciding by its plan', () => {
  it('brands a Complete purchase and reads no grant row', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma, findUnique } = makePrisma(oneTimeScan('Complete'), null);

    const response = await download(prisma, { loadBrand });

    expect(response.status).toBe(200);
    expect(loadBrand).toHaveBeenCalledOnce();
    expect(findUnique).not.toHaveBeenCalled();
    expect(response.headers['content-disposition']).toContain(BRANDED);
  });

  it('leaves a Basic purchase plain', async () => {
    const loadBrand = vi.fn().mockResolvedValue(BRAND);
    const { prisma } = makePrisma(oneTimeScan('Basic'), null);

    const response = await download(prisma, { loadBrand });

    expect(response.status).toBe(200);
    expect(loadBrand).not.toHaveBeenCalled();
    expect(response.headers['content-disposition']).toContain(UNBRANDED);
  });
});
