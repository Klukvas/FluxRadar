import type { SourceDomainView } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { SOURCES_LIMIT } from '../sources/sources.ts';
import { answersCitingOf } from './sources.ts';

function source(
  domain: string,
  answers: number,
  overrides: Partial<SourceDomainView> = {},
): SourceDomainView {
  return {
    domain,
    answers,
    citations: answers * 3,
    ownSite: false,
    competitor: false,
    ...overrides,
  };
}

describe('answersCitingOf (B2)', () => {
  it('counts answers, not links', () => {
    expect(answersCitingOf('yelp.com', [source('yelp.com', 4)])).toBe(4);
  });

  it('takes the most any one host of the directory had across its subdomains, never a sum', () => {
    const sources = [source('yelp.com', 4), source('m.yelp.com', 6), source('biz.yelp.com', 2)];
    expect(answersCitingOf('yelp.com', sources)).toBe(6);
  });

  it('ignores the own site and hosts that only end in the same letters', () => {
    const sources = [source('yelp.com', 9, { ownSite: true }), source('notyelp.com', 5)];
    expect(answersCitingOf('yelp.com', sources)).toBe(0);
  });

  it('is zero when the whole list is shown without it, and unknown when the list was cut off', () => {
    expect(answersCitingOf('yelp.com', [source('other.com', 3)])).toBe(0);
    const cutOff = Array.from({ length: SOURCES_LIMIT }, (_, index) => source(`d${index}.com`, 1));
    expect(answersCitingOf('yelp.com', cutOff)).toBeNull();
  });
});
