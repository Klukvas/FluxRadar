// The aggregates a snapshot is read as.

import { snapshotViewSchema } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { EMPTY_RESULTS, type SnapshotAnswer } from './snapshot-record.ts';
import { buildSnapshotView, cleanBusinessName } from './snapshot-view.ts';

const envelope = {
  version: 1,
  subject: { name: 'Smile Clinic', domain: 'https://smile.example', competitors: [] },
  facts: {
    industry: 'dentistry',
    region: null,
    offerings: null,
    targetAudience: null,
    businessDescription: null,
  },
  marketLanguage: 'uk',
  consent: { providers: ['openai', 'perplexity'], noticeVersion: 'n' },
  questions: ['First question?', 'Second question?'],
};

const answer = (overrides: Partial<SnapshotAnswer>): SnapshotAnswer => ({
  engine: 'chatgpt',
  modelId: 'model-a',
  outcome: 'not-mentioned',
  position: null,
  businesses: [],
  domains: [],
  ...overrides,
});

const domains = Array.from({ length: 12 }, (_value, index) => `source-${index}.org`);
const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'smile clinic'];
/** The other engine names the business itself too, which would rank it second. */
const otherNames = ['ALPHA', 'SMILE CLINIC'];

const answered = {
  ...EMPTY_RESULTS,
  questions: [
    {
      index: 0,
      answerCostMicroUsd: 1,
      answers: [
        answer({ outcome: 'mentioned', position: 2, businesses: names, domains }),
        answer({ engine: 'perplexity', businesses: otherNames, domains: ['source-3.org'] }),
      ],
    },
  ],
};

function viewOf(
  status: string,
  jobStatus: string | null = null,
  schedulerOn = true,
  stored: object | null = null,
) {
  return buildSnapshotView({
    row: {
      id: 'snapshot-1',
      domain: 'smile.example',
      status,
      questionsJson: JSON.stringify(envelope),
      resultsJson: JSON.stringify(stored ?? answered),
      createdAt: new Date('2027-01-20T10:00:00Z'),
      expiresAt: new Date('2027-02-19T10:00:00Z'),
    },
    schedulerOn,
    jobStatus,
  });
}

describe('the snapshot view', () => {
  it('counts mentions per engine and ranks what was named and cited', () => {
    const view = snapshotViewSchema.parse(viewOf('partial'));

    expect(view.summary.perEngine).toEqual([
      { engine: 'chatgpt', answered: 1, mentioned: 1 },
      { engine: 'perplexity', answered: 1, mentioned: 0 },
    ]);
    expect(view.summary.namedInstead).toHaveLength(5);
    expect(view.summary.namedInstead[0]).toEqual({ name: 'Alpha', answers: 2 });
    expect(view.summary.namedInstead.map((entry) => entry.name.toLowerCase())).not.toContain(
      'smile clinic',
    );
    expect(view.summary.citedDomains).toHaveLength(10);
    expect(view.summary.citedDomains[0]).toEqual({ domain: 'source-3.org', answers: 2 });
    expect(view.engines.map((engine) => engine.modelId)).toEqual(['model-a', 'model-a']);
  });

  it('shows what was not asked as pending while open and as no answer afterwards', () => {
    expect(viewOf('running').questions[1]?.results[0]?.outcome).toBe('pending');
    expect(viewOf('partial').questions[1]?.results[0]?.outcome).toBe('no-answer');
  });

  it('reads a snapshot whose job died by what it got, and a held one as paused', () => {
    expect(viewOf('running', 'failed').status).toBe('partial');
    expect(viewOf('running', 'failed', true, EMPTY_RESULTS).status).toBe('failed');
    expect(viewOf('queued', 'skipped', true, EMPTY_RESULTS).status).toBe('failed');
    expect(viewOf('queued', 'pending', false).statusReason).toBe('paused');
    expect(viewOf('partial', 'done', false).statusReason).toBeNull();
  });

  it('strips control and bidi characters and cuts a name at 80', () => {
    expect(cleanBusinessName('Al\u202Epha\u0007\n Dental\u200B')).toBe('Al pha Dental');
    expect(cleanBusinessName('a'.repeat(200))).toHaveLength(80);
    expect(cleanBusinessName(`${'a'.repeat(79)}\u{1F9B7}`)).toBe('a'.repeat(79));
  });
});
