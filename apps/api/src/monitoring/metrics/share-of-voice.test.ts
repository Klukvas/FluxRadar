import { describe, expect, it } from 'vitest';

import { buildShareOfVoice } from './share-of-voice.ts';
import type { StoredCompetitor } from '../runs/answer-json.ts';
import { rollingWeekKeys, type SettledResult } from './visibility-metrics.ts';

const WEEKS = rollingWeekKeys('2027-W02');
const OWN = { names: ['Smile Clinic'], host: 'smile.example' };

let counter = 0;
function answer(
  mentioned: boolean,
  competitors: readonly StoredCompetitor[],
  overrides: Partial<SettledResult> = {},
): SettledResult {
  counter += 1;
  return {
    questionId: `q${counter}`,
    engine: 'chatgpt',
    cadence: 'weekly',
    periodKey: '2027-W02',
    mentioned,
    position: null,
    confirmation: 'single',
    answerStatus: 'ok',
    competitors,
    citations: [],
    sourceDomains: [],
    ...overrides,
  };
}

const extracted = (name: string, domain: string | null = null): StoredCompetitor => ({
  name,
  source: 'extracted',
  domain,
});
const tracked = (name: string): StoredCompetitor => ({ name, source: 'tracked', domain: null });

describe('buildShareOfVoice', () => {
  it('is brand mentions over brand plus every competitor mention', () => {
    const view = buildShareOfVoice({
      results: [
        answer(true, [tracked('Dentalux'), extracted('Plus')]),
        answer(true, [tracked('Dentalux')]),
        answer(false, [extracted('Plus')]),
      ],
      weeks: WEEKS,
      own: OWN,
    });
    expect(view).toMatchObject({
      brandMentions: 2,
      totalMentions: 6,
      share: 0.3333,
      engines: ['chatgpt', 'perplexity'],
      window: { fromWeek: '2026-W52', toWeek: '2027-W02' },
    });
  });

  it('lists who is recommended instead, most answers first, and keeps the tracked flag', () => {
    const view = buildShareOfVoice({
      results: [
        answer(false, [tracked('Dentalux'), extracted('Plus')]),
        answer(false, [tracked('Dentalux')]),
        answer(false, [extracted('Plus'), extracted('Zeta')]),
        answer(false, [extracted('Plus')]),
      ],
      weeks: WEEKS,
      own: OWN,
    });
    expect(view.recommendedInstead).toEqual([
      { name: 'Plus', answers: 3, tracked: false },
      { name: 'Dentalux', answers: 2, tracked: true },
      { name: 'Zeta', answers: 1, tracked: false },
    ]);
  });

  it('counts a business once per answer however many times it is listed, and folds its spelling', () => {
    const view = buildShareOfVoice({
      results: [
        answer(false, [
          extracted('Дентал Люкс'),
          extracted('дентал  люкс'),
          tracked('ДЕНТАЛ ЛЮКС'),
        ]),
      ],
      weeks: WEEKS,
      own: OWN,
    });
    expect(view.recommendedInstead).toEqual([{ name: 'Дентал Люкс', answers: 1, tracked: true }]);
    expect(view.totalMentions).toBe(1);
  });

  it('never lists the brand itself as its own competitor', () => {
    const view = buildShareOfVoice({
      results: [
        answer(true, [
          extracted('SMILE clinic'),
          extracted('Other Name', 'https://www.smile.example'),
          extracted('Real Rival'),
        ]),
      ],
      weeks: WEEKS,
      own: OWN,
    });
    expect(view.recommendedInstead.map((item) => item.name)).toEqual(['Real Rival']);
    expect(view.totalMentions).toBe(2);
  });

  it('leaves out excluded answers, other engines and weeks outside the window', () => {
    const view = buildShareOfVoice({
      results: [
        answer(true, [], { answerStatus: 'refused' }),
        answer(true, [extracted('Rival')], { engine: 'gemini' }),
        answer(true, [extracted('Rival')], { periodKey: '2026-W51' }),
        answer(true, [extracted('Rival')], { cadence: 'monthly', periodKey: 'sm-2027-01-10' }),
      ],
      weeks: WEEKS,
      own: OWN,
    });
    expect(view).toMatchObject({ brandMentions: 0, totalMentions: 0, share: null });
    expect(view.recommendedInstead).toEqual([]);
  });

  it('shows at most 10 competitors', () => {
    const many = Array.from({ length: 14 }, (_, index) => extracted(`Rival ${index}`));
    const view = buildShareOfVoice({ results: [answer(false, many)], weeks: WEEKS, own: OWN });
    expect(view.recommendedInstead).toHaveLength(10);
    expect(view.totalMentions).toBe(14);
  });
});
