import { describe, expect, it } from 'vitest';

import { rollingWeekKeys, type SettledResult } from '../metrics/visibility-metrics.ts';
import type { StoredCitation } from '../runs/answer-json.ts';
import { buildSources, competitorHostsOf, isNamedCompetitorHost } from './sources.ts';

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

describe('buildSources with competitors named without an address', () => {
  it('marks the cited site of a competitor the answers only named', () => {
    const sources = buildSources({
      results: [
        answer(['https://dentcare.test/a', 'https://guide.example/b'], {
          competitors: [{ name: 'DentCare', source: 'extracted', domain: null }],
        }),
      ],
      weeks: WEEKS,
      ownHost: 'smile.example',
    });
    const byDomain = Object.fromEntries(sources.map((source) => [source.domain, source]));
    expect(byDomain['dentcare.test']).toMatchObject({ competitor: true });
    expect(byDomain['guide.example']).toMatchObject({ competitor: false });
  });
});

describe('isNamedCompetitorHost', () => {
  it('reads a tracked name that is an address as a site, subdomains included', () => {
    expect(isNamedCompetitorHost('shop.rival.example', ['https://www.rival.example/'])).toBe(true);
    expect(isNamedCompetitorHost('other.example', ['rival.example'])).toBe(false);
  });

  it('matches a brand name to a host label spelled the same way, ignoring spaces, case and hyphens', () => {
    expect(isNamedCompetitorHost('dental-rival.example', ['Dental Rival'])).toBe(true);
    expect(isNamedCompetitorHost('blog.dentalrival.co.uk', ['Dental Rival'])).toBe(true);
  });

  it('reads an address as that host and its subdomains, never its parent', () => {
    expect(isNamedCompetitorHost('rival.zocdoc.com', ['rival.zocdoc.com'])).toBe(true);
    expect(isNamedCompetitorHost('shop.rival.zocdoc.com', ['rival.zocdoc.com'])).toBe(true);
    expect(isNamedCompetitorHost('zocdoc.com', ['rival.zocdoc.com'])).toBe(false);
  });

  it('compares a name with the registrable label, not with a suffix or a subdomain in front of it', () => {
    expect(isNamedCompetitorHost('x.com.ua', ['Com'])).toBe(false);
    expect(isNamedCompetitorHost('kyiv.1551.ua', ['Kyiv'])).toBe(false);
    expect(isNamedCompetitorHost('clinic.kyiv.ua', ['Kyiv'])).toBe(false);
    expect(isNamedCompetitorHost('rival.shop.example', ['Rival'])).toBe(false);
    expect(isNamedCompetitorHost('kyiv.1551.ua', ['1551'])).toBe(true);
    expect(isNamedCompetitorHost('clinic.kyiv.ua', ['Clinic'])).toBe(true);
  });

  it('never matches a part of a label, the extension, or a name too short to mean anything', () => {
    expect(isNamedCompetitorHost('rivalry.example', ['Rival'])).toBe(false);
    expect(isNamedCompetitorHost('news.example', ['Example'])).toBe(false);
    expect(isNamedCompetitorHost('ab.example', ['AB'])).toBe(false);
  });

  it('meets a Cyrillic name at its Latin transliteration', () => {
    expect(isNamedCompetitorHost('dentker.test', ['ДентКер'])).toBe(true);
    expect(isNamedCompetitorHost('bilyi-zub.test', ['Білий Зуб'])).toBe(true);
    expect(isNamedCompetitorHost('dentker-news.test', ['ДентКер'])).toBe(false);
  });

  it('lets an address leave off the kind of business only when two words remain', () => {
    expect(isNamedCompetitorHost('brightteeth.test', ['Bright Teeth Clinic'])).toBe(true);
    expect(isNamedCompetitorHost('bilyi-zub.test', ['Клініка Білий Зуб'])).toBe(true);
    expect(isNamedCompetitorHost('kyiv.ua', ['Kyiv Clinic'])).toBe(false);
    expect(isNamedCompetitorHost('bright.test', ['Bright Teeth Clinic'])).toBe(false);
  });
});
