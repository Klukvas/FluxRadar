import { describe, expect, it } from 'vitest';

import { rollingWeekKeys, type SettledResult } from '../metrics/visibility-metrics.ts';
import type { StoredCitation } from '../runs/answer-json.ts';
import { buildSources, competitorHostsOf, isTrackedCompetitorHost } from './sources.ts';

const WEEKS = rollingWeekKeys('2027-W02');

let counter = 0;
function answer(
  citations: readonly string[],
  overrides: Partial<SettledResult> = {},
): SettledResult {
  counter += 1;
  const stored: StoredCitation[] = citations.map((url) => ({
    url,
    title: null,
    domain: new URL(url).hostname.replace(/^www\./, ''),
  }));
  return {
    questionId: `q${counter}`,
    engine: 'chatgpt',
    cadence: 'weekly',
    periodKey: '2027-W02',
    mentioned: false,
    position: null,
    confirmation: 'single',
    answerStatus: 'ok',
    competitors: [],
    citations: stored,
    sourceDomains: [...new Set(stored.map((citation) => citation.domain))],
    ...overrides,
  };
}

describe('buildSources', () => {
  it('counts answers once per domain and citations as distinct pages', () => {
    const sources = buildSources({
      results: [
        answer(['https://doc.example/a', 'https://doc.example/b']),
        answer(['https://doc.example/a']),
        answer(['https://news.example/x']),
      ],
      weeks: WEEKS,
      ownHost: 'smile.example',
    });
    expect(sources).toEqual([
      { domain: 'doc.example', answers: 2, citations: 2, ownSite: false, competitor: false },
      { domain: 'news.example', answers: 1, citations: 1, ownSite: false, competitor: false },
    ]);
  });

  it('marks the customer site, subdomains of it included, and competitor sites', () => {
    const sources = buildSources({
      results: [
        answer(
          ['https://www.smile.example/a', 'https://blog.smile.example/b', 'https://rival.example/'],
          {
            competitors: [
              { name: 'Rival', source: 'extracted', domain: 'https://www.rival.example' },
            ],
          },
        ),
      ],
      weeks: WEEKS,
      ownHost: 'smile.example',
    });
    const byDomain = Object.fromEntries(sources.map((source) => [source.domain, source]));
    expect(byDomain['smile.example']).toMatchObject({ ownSite: true, competitor: false });
    expect(byDomain['blog.smile.example']).toMatchObject({ ownSite: true });
    expect(byDomain['rival.example']).toMatchObject({ ownSite: false, competitor: true });
  });

  it('does not label the parent of a competitor subdomain as a competitor', () => {
    const sources = buildSources({
      results: [
        answer(['https://zocdoc.com/a', 'https://rival.zocdoc.com/b'], {
          competitors: [{ name: 'Rival', source: 'extracted', domain: 'rival.zocdoc.com' }],
        }),
      ],
      weeks: WEEKS,
      ownHost: 'smile.example',
    });
    const byDomain = Object.fromEntries(sources.map((source) => [source.domain, source]));
    expect(byDomain['zocdoc.com']).toMatchObject({ competitor: false });
    expect(byDomain['rival.zocdoc.com']).toMatchObject({ competitor: true });
  });

  it('reads only answers that settled, in the window, from the weekly engines', () => {
    const sources = buildSources({
      results: [
        answer(['https://a.example/'], { answerStatus: 'failed', mentioned: null }),
        answer(['https://b.example/'], { periodKey: '2026-W51' }),
        answer(['https://c.example/'], { cadence: 'monthly', periodKey: 'sm-2027-01-10' }),
        answer(['https://d.example/'], { engine: 'claude' }),
        answer(['https://e.example/']),
      ],
      weeks: WEEKS,
      ownHost: 'smile.example',
    });
    expect(sources.map((source) => source.domain)).toEqual(['e.example']);
  });

  it('keeps the top 20 by answers, then by pages, then by name', () => {
    const results = Array.from({ length: 25 }, (_, index) =>
      answer([`https://site${String(index).padStart(2, '0')}.example/`]),
    );
    results.push(answer(['https://site24.example/']));
    const sources = buildSources({ results, weeks: WEEKS, ownHost: 'smile.example' });
    expect(sources).toHaveLength(20);
    expect(sources[0]).toMatchObject({ domain: 'site24.example', answers: 2 });
    expect(sources[1]?.domain).toBe('site00.example');
  });
});

describe('competitorHostsOf', () => {
  it('collects the hosts of competitors that came with a domain', () => {
    const hosts = competitorHostsOf([
      answer([], {
        competitors: [
          { name: 'A', source: 'extracted', domain: 'https://www.a.example/x' },
          { name: 'B', source: 'tracked', domain: null },
        ],
      }),
    ]);
    expect([...hosts]).toEqual(['a.example']);
  });
});

describe('isTrackedCompetitorHost', () => {
  it('reads a tracked name that is an address as a site, subdomains included', () => {
    expect(isTrackedCompetitorHost('shop.rival.example', ['https://www.rival.example/'])).toBe(
      true,
    );
    expect(isTrackedCompetitorHost('other.example', ['rival.example'])).toBe(false);
  });

  it('matches a brand name to a host label spelled the same way, ignoring spaces, case and hyphens', () => {
    expect(isTrackedCompetitorHost('dental-rival.example', ['Dental Rival'])).toBe(true);
    expect(isTrackedCompetitorHost('blog.dentalrival.co.uk', ['Dental Rival'])).toBe(true);
  });

  it('reads an address as that host and its subdomains, never its parent', () => {
    expect(isTrackedCompetitorHost('rival.zocdoc.com', ['rival.zocdoc.com'])).toBe(true);
    expect(isTrackedCompetitorHost('shop.rival.zocdoc.com', ['rival.zocdoc.com'])).toBe(true);
    expect(isTrackedCompetitorHost('zocdoc.com', ['rival.zocdoc.com'])).toBe(false);
  });

  it('compares a name with the registrable label, not with a suffix or a subdomain in front of it', () => {
    expect(isTrackedCompetitorHost('x.com.ua', ['Com'])).toBe(false);
    expect(isTrackedCompetitorHost('kyiv.1551.ua', ['Kyiv'])).toBe(false);
    expect(isTrackedCompetitorHost('clinic.kyiv.ua', ['Kyiv'])).toBe(false);
    expect(isTrackedCompetitorHost('rival.shop.example', ['Rival'])).toBe(false);
    expect(isTrackedCompetitorHost('kyiv.1551.ua', ['1551'])).toBe(true);
    expect(isTrackedCompetitorHost('clinic.kyiv.ua', ['Clinic'])).toBe(true);
  });

  it('never matches a part of a label, the extension, or a name too short to mean anything', () => {
    expect(isTrackedCompetitorHost('rivalry.example', ['Rival'])).toBe(false);
    expect(isTrackedCompetitorHost('news.example', ['Example'])).toBe(false);
    expect(isTrackedCompetitorHost('ab.example', ['AB'])).toBe(false);
  });
});
