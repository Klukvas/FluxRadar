import { describe, expect, it } from 'vitest';

import { needsReask, settleItem, type AnswerOutcome, type SettleAnswer } from './settle.ts';

function answer(
  id: string,
  status: AnswerOutcome,
  brandMentioned: boolean | null = null,
  position: number | null = null,
): SettleAnswer {
  return { id, status, brandMentioned, position };
}

const ok = (id: string, mentioned: boolean, position: number | null = null) =>
  answer(id, 'ok', mentioned, position);

describe('settleItem, the Interface B table', () => {
  it('first ok with no previous value is single and takes the first answer', () => {
    expect(settleItem({ cadence: 'weekly', answers: [ok('a1', true, 2)], previous: null })).toEqual(
      { confirmation: 'single', mentioned: true, position: 2, chosenAnswerId: 'a1' },
    );
  });

  it('first ok equal to the previous value is single', () => {
    expect(settleItem({ cadence: 'weekly', answers: [ok('a1', false)], previous: false })).toEqual({
      confirmation: 'single',
      mentioned: false,
      position: null,
      chosenAnswerId: 'a1',
    });
  });

  it('a flip whose re-ask agrees with the first answer is confirmed and names the re-ask', () => {
    expect(
      settleItem({
        cadence: 'weekly',
        answers: [ok('a1', true, 3), ok('a2', true, 1)],
        previous: false,
      }),
    ).toEqual({ confirmation: 'confirmed', mentioned: true, position: 1, chosenAnswerId: 'a2' });
  });

  it('a flip whose re-ask agrees with the previous value is reverted to the previous value', () => {
    expect(
      settleItem({
        cadence: 'weekly',
        answers: [ok('a1', true, 3), ok('a2', false)],
        previous: false,
      }),
    ).toEqual({ confirmation: 'reverted', mentioned: false, position: null, chosenAnswerId: 'a2' });
    expect(
      settleItem({
        cadence: 'weekly',
        answers: [ok('a1', false), ok('a2', true, 4)],
        previous: true,
      }),
    ).toEqual({ confirmation: 'reverted', mentioned: true, position: 4, chosenAnswerId: 'a2' });
  });

  it.each([
    ['a failed re-ask', answer('a2', 'failed')],
    ['a refused re-ask', answer('a2', 'refused')],
  ])('a flip with %s is unconfirmed and the first answer counts', (_name, reask) => {
    expect(
      settleItem({ cadence: 'weekly', answers: [ok('a1', true, 2), reask], previous: false }),
    ).toEqual({ confirmation: 'unconfirmed', mentioned: true, position: 2, chosenAnswerId: 'a1' });
  });

  it('a flip with an empty pool (no re-ask row) is unconfirmed', () => {
    expect(settleItem({ cadence: 'weekly', answers: [ok('a1', false)], previous: true })).toEqual({
      confirmation: 'unconfirmed',
      mentioned: false,
      position: null,
      chosenAnswerId: 'a1',
    });
  });

  it('a retry that succeeded counts as the first answer, and a flip after it is re-asked', () => {
    const answers = [answer('a1', 'failed'), ok('a2', true, 1), ok('a3', true, 2)];
    expect(settleItem({ cadence: 'weekly', answers, previous: false })).toEqual({
      confirmation: 'confirmed',
      mentioned: true,
      position: 2,
      chosenAnswerId: 'a3',
    });
    expect(settleItem({ cadence: 'weekly', answers: answers.slice(0, 2), previous: true })).toEqual(
      {
        confirmation: 'single',
        mentioned: true,
        position: 1,
        chosenAnswerId: 'a2',
      },
    );
  });

  it.each([
    ['every call failed', [answer('a1', 'failed'), answer('a2', 'failed'), answer('a3', 'failed')]],
    ['a refusal', [answer('a1', 'refused')]],
    ['a failure then a refusal', [answer('a1', 'failed'), answer('a2', 'refused')]],
  ])('%s is no-answer naming the last answer', (_name, answers) => {
    const last = answers.at(-1)!;
    expect(settleItem({ cadence: 'weekly', answers, previous: true })).toEqual({
      confirmation: 'no-answer',
      mentioned: null,
      position: null,
      chosenAnswerId: last.id,
    });
  });

  it('a budget-skipped item is no-answer naming that answer', () => {
    expect(
      settleItem({ cadence: 'weekly', answers: [answer('a1', 'budget-skipped')], previous: false }),
    ).toEqual({ confirmation: 'no-answer', mentioned: null, position: null, chosenAnswerId: 'a1' });
  });

  it('a monthly item is single (or no-answer) whatever the earlier value was', () => {
    expect(
      settleItem({
        cadence: 'monthly',
        answers: [answer('a1', 'failed'), ok('a2', true, 5)],
        previous: false,
      }),
    ).toEqual({ confirmation: 'single', mentioned: true, position: 5, chosenAnswerId: 'a2' });
    expect(
      settleItem({ cadence: 'monthly', answers: [answer('a1', 'failed')], previous: null }),
    ).toMatchObject({ confirmation: 'no-answer', chosenAnswerId: 'a1' });
  });

  it('an item with no answer rows has no result', () => {
    expect(settleItem({ cadence: 'weekly', answers: [], previous: null })).toBeNull();
  });
});

describe('needsReask', () => {
  it('asks again only for a weekly flip whose first ok answer is the last row', () => {
    expect(needsReask({ cadence: 'weekly', answers: [ok('a1', true)], previous: false })).toBe(
      true,
    );
    expect(
      needsReask({
        cadence: 'weekly',
        answers: [answer('a1', 'failed'), ok('a2', true)],
        previous: false,
      }),
    ).toBe(true);
  });

  it.each([
    ['no previous value', { cadence: 'weekly', answers: [ok('a1', true)], previous: null }],
    ['the same value', { cadence: 'weekly', answers: [ok('a1', true)], previous: true }],
    ['a monthly run', { cadence: 'monthly', answers: [ok('a1', true)], previous: false }],
    [
      'a re-ask that already failed',
      { cadence: 'weekly', answers: [ok('a1', true), answer('a2', 'failed')], previous: false },
    ],
    [
      'a re-ask that already answered',
      { cadence: 'weekly', answers: [ok('a1', true), ok('a2', true)], previous: false },
    ],
    ['no ok answer', { cadence: 'weekly', answers: [answer('a1', 'failed')], previous: false }],
  ] as const)('does not for %s', (_name, input) => {
    expect(needsReask(input)).toBe(false);
  });
});
