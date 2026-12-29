// The reports list sample is the `data` payload the reports screen renders and the e2e journey
// serves as its stub, so it must stay valid against the contract the API answers with, and keep
// the rules the screen's copy depends on: a grant scan listed for every tier with its scan link,
// only a budget stop carrying a reason, and a month that is not final yet offering no PDF.

import { readFileSync } from 'node:fs';

import {
  grantScanReportViewSchema,
  monthlyReportListItemSchema,
  monthlyReportsResponseSchema,
  type MonthlyReportsResponse,
} from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

function sample(): MonthlyReportsResponse {
  const raw: unknown = JSON.parse(
    readFileSync(new URL('./fixtures/reports-list.sample.json', import.meta.url), 'utf8'),
  );
  return monthlyReportsResponseSchema.parse(raw);
}

describe('reports list sample', () => {
  it('parses against the contract, newest month first', () => {
    const data = sample();
    expect(data.items.map((item) => item.periodKey)).toEqual([
      'sm-2027-03-10',
      'sm-2027-02-10',
      'sm-2027-01-10',
      'sm-2026-12-10',
    ]);
    expect(data.report).toBe('pdf');
    expect(data.firstReportDate).toBeNull();
  });

  it('states the zone the screen reads moments in, and refuses a list without one', () => {
    const data = sample();
    expect(data.displayTimeZone).toBe('Europe/Kyiv');
    const withoutZone: Partial<MonthlyReportsResponse> = { ...data };
    delete withoutZone.displayTimeZone;
    expect(monthlyReportsResponseSchema.safeParse(withoutZone).success).toBe(false);
  });

  it('lists every month with its grant scan id, report path and request limit, Monitor month included', () => {
    for (const item of sample().items) {
      expect(item.grantScan?.scanId).toMatch(/^scan_sample_\d$/);
      expect(item.grantScan?.reportPath).toBe(`/scans/${item.grantScan?.scanId}`);
      expect(item.grantScan?.requestLimit).toBeGreaterThan(0);
    }
    const monitorMonth = sample().items.find((item) => item.grantScan?.plan === 'Basic');
    expect(monitorMonth?.unavailableReason).toBe('not-in-plan');
    expect(monitorMonth?.grantScan?.requestLimit).toBe(50);
  });

  it('carries partialReason only for a budget stop, and finalAt 7 days after the month end', () => {
    const [current, previous] = sample().items;
    expect(previous?.grantScan).toMatchObject({ status: 'partial', partialReason: 'budget' });
    expect(current?.unavailableReason).toBe('not-final');
    expect(current?.to).toBe('2027-04-10T11:59:59.999Z');
    expect(current?.finalAt).toBe('2027-04-17T11:59:59.999Z');
  });

  it('lists a scan that could not read the site as failed, with its scan link and no stop reason', () => {
    const failed = sample().items.find((item) => item.grantScan?.status === 'failed');
    expect(failed?.grantScan).toEqual({
      status: 'failed',
      plan: 'Complete',
      scanId: 'scan_sample_0',
      reportPath: '/scans/scan_sample_0',
      partialReason: null,
      requestLimit: 100,
    });
  });
});

describe('the reports contract refuses inconsistent items', () => {
  const finished = {
    status: 'finished',
    plan: 'Complete',
    scanId: 'scan_1',
    reportPath: '/scans/scan_1',
    partialReason: null,
    requestLimit: 100,
  } as const;
  const item = {
    periodKey: 'sm-2027-01-10',
    from: '2027-01-10T12:00:00.000Z',
    to: '2027-02-10T11:59:59.999Z',
    finalAt: '2027-02-17T11:59:59.999Z',
    available: true,
    unavailableReason: null,
    branded: false,
    grantScan: finished,
  } as const;

  it('accepts a consistent month', () => {
    expect(monthlyReportListItemSchema.safeParse(item).success).toBe(true);
  });

  it('refuses a stop reason on a scan that is not partial', () => {
    expect(
      grantScanReportViewSchema.safeParse({ ...finished, partialReason: 'budget' }).success,
    ).toBe(false);
  });

  it('accepts a failed scan and refuses a stop reason on it', () => {
    const failed = { ...finished, status: 'failed' } as const;
    expect(grantScanReportViewSchema.safeParse(failed).success).toBe(true);
    expect(
      grantScanReportViewSchema.safeParse({ ...failed, partialReason: 'budget' }).success,
    ).toBe(false);
  });

  it('accepts a scan whose report is no longer kept, with no scan and no link', () => {
    const removed = {
      status: 'removed',
      plan: 'Complete',
      scanId: null,
      reportPath: null,
      partialReason: null,
      requestLimit: 100,
    } as const;
    expect(grantScanReportViewSchema.safeParse(removed).success).toBe(true);
    expect(
      grantScanReportViewSchema.safeParse({ ...removed, reportPath: '/scans/scan_1' }).success,
    ).toBe(false);
  });

  it('refuses a report path that is not the scan screen of that scan', () => {
    expect(
      grantScanReportViewSchema.safeParse({ ...finished, reportPath: '/scans/other' }).success,
    ).toBe(false);
    expect(
      grantScanReportViewSchema.safeParse({ ...finished, reportPath: 'https://evil.example/x' })
        .success,
    ).toBe(false);
  });

  it('refuses an available month with a reason, and an unavailable one without', () => {
    expect(
      monthlyReportListItemSchema.safeParse({ ...item, unavailableReason: 'void' }).success,
    ).toBe(false);
    expect(monthlyReportListItemSchema.safeParse({ ...item, available: false }).success).toBe(
      false,
    );
  });

  it('refuses a period key that is not a service month', () => {
    expect(monthlyReportListItemSchema.safeParse({ ...item, periodKey: '2027-W02' }).success).toBe(
      false,
    );
  });
});
