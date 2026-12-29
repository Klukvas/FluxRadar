// The two samples are `data` payloads of API envelopes. The web renders them and
// the e2e stubs serve them, so they must stay valid against the contract the API
// answers with.

import { readFileSync } from 'node:fs';

import {
  SNAPSHOT_QUESTION_COUNT,
  snapshotDomainUsedSchema,
  snapshotPostResponseSchema,
  snapshotRequestSchema,
  snapshotViewSchema,
  subscriptionOffersSchema,
} from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

function sample(relativePath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as Record<
    string,
    unknown
  >;
}

const snapshotSample = () => sample('./fixtures/snapshot.sample.json');
const offersSample = () =>
  sample('../../billing-http/fixtures/prices-monitoring.sample.json')['subscriptions'] as Record<
    string,
    unknown
  >;

describe('snapshot sample', () => {
  it('parses as the answer to a POST', () => {
    const { snapshot } = snapshotPostResponseSchema.parse(snapshotSample());

    expect(snapshotViewSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.questions).toHaveLength(SNAPSHOT_QUESTION_COUNT);
  });

  it('counts per engine what its own question table shows', () => {
    const { snapshot } = snapshotPostResponseSchema.parse(snapshotSample());

    for (const { engine, answered, mentioned } of snapshot.summary.perEngine) {
      const outcomes = snapshot.questions.flatMap((question) =>
        question.results.filter((result) => result.engine === engine).map((r) => r.outcome),
      );
      expect(answered).toBe(
        outcomes.filter((outcome) => outcome === 'mentioned' || outcome === 'not-mentioned').length,
      );
      expect(mentioned).toBe(outcomes.filter((outcome) => outcome === 'mentioned').length);
    }
  });
});

describe('snapshot request', () => {
  const request = (providers: readonly string[]) => ({
    siteProfileId: 'profile_1',
    consent: { providers, noticeVersion: 'notice-1' },
  });

  it('takes both providers in any order', () => {
    expect(snapshotRequestSchema.safeParse(request(['perplexity', 'openai'])).success).toBe(true);
  });

  it('refuses one provider, a repeated one and an unknown field', () => {
    for (const refused of [
      request(['openai']),
      request(['openai', 'openai']),
      { ...request(['openai', 'perplexity']), brand: 'x' },
    ]) {
      expect(snapshotRequestSchema.safeParse(refused).success).toBe(false);
    }
  });
});

describe('monitoring offers sample', () => {
  it('parses against the offers contract with both rates', () => {
    const offers = subscriptionOffersSchema.parse(offersSample());

    expect(offers.fx?.uah?.source).toBe('NBU');
    expect(offers.fx?.pln?.source).toBe('NBP');
    expect(offers.snapshotAvailable).toBe(true);
  });

  it('still parses without the optional rate and snapshot fields', () => {
    const offers = Object.fromEntries(
      Object.entries(offersSample()).filter(([key]) => key !== 'fx' && key !== 'snapshotAvailable'),
    );

    expect(subscriptionOffersSchema.safeParse(offers).success).toBe(true);
  });
});

describe('snapshot refusals', () => {
  it('carry only when the domain was claimed', () => {
    const data = { claimedAt: '2027-01-20T10:00:00.000Z' };

    expect(snapshotDomainUsedSchema.parse(data)).toEqual(data);
    expect(snapshotDomainUsedSchema.safeParse({}).success).toBe(false);
  });

  it('takes no unknown field inside the consent', () => {
    const consent = { providers: ['openai', 'perplexity'], noticeVersion: 'v' };
    const request = { siteProfileId: 'profile', consent };

    expect(snapshotRequestSchema.safeParse(request).success).toBe(true);
    expect(
      snapshotRequestSchema.safeParse({ ...request, consent: { ...consent, extra: 1 } }).success,
    ).toBe(false);
  });
});
