import { describe, expect, it } from 'vitest';

import { localDirectoryViewSchema, runSummaryViewSchema } from './monitoring-results.js';

const finished = {
  cadence: 'weekly',
  periodKey: '2027-W03',
  status: 'completed',
  plannedQuestions: 25,
  askedQuestions: 25,
  stopReason: null,
  finishedAt: '2027-01-19T08:12:40.000Z',
} as const;

describe('runSummaryViewSchema stop reason', () => {
  it.each(['allowance', 'bound-violation'] as const)(
    'accepts %s on a budget-stopped run',
    (stopReason) => {
      const run = { ...finished, status: 'budget-stopped', stopReason };
      expect(runSummaryViewSchema.safeParse(run).success).toBe(true);
    },
  );

  it('accepts no stop reason on a run that did not stop on its budget', () => {
    for (const status of ['pending', 'running', 'deferred', 'completed', 'partial', 'failed']) {
      expect(runSummaryViewSchema.safeParse({ ...finished, status }).success).toBe(true);
    }
  });

  it('refuses a budget-stopped run with no reason and a reason on any other run', () => {
    expect(runSummaryViewSchema.safeParse({ ...finished, status: 'budget-stopped' }).success).toBe(
      false,
    );
    expect(runSummaryViewSchema.safeParse({ ...finished, stopReason: 'allowance' }).success).toBe(
      false,
    );
  });

  it('refuses a reason the contract does not know, and a run without the field', () => {
    const budgetStopped = { ...finished, status: 'budget-stopped' };
    expect(runSummaryViewSchema.safeParse({ ...budgetStopped, stopReason: 'cap' }).success).toBe(
      false,
    );
    const withoutField: Record<string, unknown> = { ...finished };
    delete withoutField.stopReason;
    expect(runSummaryViewSchema.safeParse(withoutField).success).toBe(false);
  });
});

describe('localDirectoryViewSchema siteLinkUrl', () => {
  const directory = {
    key: 'google-business',
    name: 'Google Business Profile',
    domain: 'google.com',
    origin: 'catalog',
    presence: 'linked-from-site',
    evidenceUrl: null,
  } as const;

  it.each(['https://google.com/maps/place/x', 'http://google.com/maps/place/x', null])(
    'accepts %s',
    (siteLinkUrl) => {
      expect(localDirectoryViewSchema.safeParse({ ...directory, siteLinkUrl }).success).toBe(true);
    },
  );

  it('accepts a directory with no siteLinkUrl at all', () => {
    expect(localDirectoryViewSchema.safeParse(directory).success).toBe(true);
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'ftp://google.com/x', 'mailto:a@b.example'])(
    'refuses %s',
    (siteLinkUrl) => {
      expect(localDirectoryViewSchema.safeParse({ ...directory, siteLinkUrl }).success).toBe(false);
    },
  );
});
