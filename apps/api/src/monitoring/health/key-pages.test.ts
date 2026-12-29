import { describe, expect, it } from 'vitest';

import {
  keyPageAddress,
  rankKeyPageCandidates,
  retiredKeyPages,
  selectKeyPages,
  sitemapChanged,
  sitemapPathsOf,
} from './key-pages.ts';

const SITE = 'https://smile.example';

describe('keyPageAddress: same site only, no query, no file, not home', () => {
  it.each([
    ['https://smile.example/implants', 'https://smile.example/implants'],
    ['https://www.smile.example/implants#prices', 'https://www.smile.example/implants'],
    ['https://other.example/implants', null],
    ['https://cdn.smile.example/implants', null],
    ['https://smile.example/implants?utm_source=x', null],
    ['https://smile.example/price.pdf', null],
    ['https://smile.example/', null],
    ['mailto:hello@smile.example', null],
    ['not a url', null],
  ])('%s → %s', (raw, expected) => {
    expect(keyPageAddress(raw, SITE)).toBe(expected);
  });
});

describe('rankKeyPageCandidates', () => {
  it('ranks service pages first, then shallow, then home links, then by address', () => {
    const ranked = rankKeyPageCandidates({
      siteOrigin: SITE,
      homeLinks: [
        'https://smile.example/contacts',
        'https://smile.example/blog/news/one',
        'https://smile.example/about',
        'https://other.example/implants',
      ],
      sitemapUrls: [
        'https://smile.example/services/implants',
        'https://smile.example/whitening',
        'https://smile.example/team',
        'https://smile.example/about',
        'https://smile.example/search?q=a',
      ],
      offerings: 'Implants, whitening',
    });
    expect(ranked).toEqual([
      'https://smile.example/whitening',
      'https://smile.example/services/implants',
      'https://smile.example/about',
      'https://smile.example/contacts',
      'https://smile.example/team',
      'https://smile.example/blog/news/one',
    ]);
  });

  it('gives the same order whatever order the links were found in', () => {
    const links = Array.from({ length: 14 }, (_, index) => `${SITE}/page-${String(index)}`);
    const forward = rankKeyPageCandidates({
      siteOrigin: SITE,
      homeLinks: links,
      sitemapUrls: [],
      offerings: null,
    });
    const reversed = rankKeyPageCandidates({
      siteOrigin: SITE,
      homeLinks: [...links].reverse(),
      sitemapUrls: [],
      offerings: null,
    });
    expect(reversed).toEqual(forward);
  });
});

describe('selectKeyPages', () => {
  const ranked = Array.from(
    { length: 14 },
    (_, index) => `${SITE}/p${String(index).padStart(2, '0')}`,
  );

  it('takes at most 10 on the first run and records it', () => {
    const selection = selectKeyPages({
      previous: null,
      ranked,
      failed: new Set(),
      sitemapChanged: false,
    });
    expect(selection.keyPages).toHaveLength(10);
    expect(selection.keyPages[0]).toBe('https://smile.example/p00');
    expect(selection.changed).toEqual({ reason: 'first-run' });
  });

  it('keeps the set when the links are only reordered', () => {
    const previous = ranked.slice(0, 10);
    const selection = selectKeyPages({
      previous,
      ranked: [...ranked].reverse(),
      failed: new Set(),
      sitemapChanged: false,
    });
    expect(selection).toEqual({ keyPages: previous, changed: null });
  });

  it('replaces a failed page and records why', () => {
    const previous = ranked.slice(0, 3);
    const selection = selectKeyPages({
      previous,
      ranked: ranked.slice(0, 4),
      failed: new Set(['https://smile.example/p01']),
      sitemapChanged: false,
    });
    expect(selection).toEqual({
      keyPages: [
        'https://smile.example/p00',
        'https://smile.example/p02',
        'https://smile.example/p03',
      ],
      changed: { reason: 'page-failed' },
    });
  });

  it('drops a page the changed sitemap no longer lists and records why', () => {
    const previous = ['https://smile.example/p00', 'https://smile.example/gone'];
    const selection = selectKeyPages({
      previous,
      ranked: ['https://smile.example/p00', 'https://smile.example/p05'],
      failed: new Set(),
      sitemapChanged: true,
    });
    expect(selection).toEqual({
      keyPages: ['https://smile.example/p00', 'https://smile.example/p05'],
      changed: { reason: 'sitemap-changed' },
    });
  });

  it('records nothing when a changed sitemap leaves the set as it was', () => {
    const previous = ['https://smile.example/p00'];
    const selection = selectKeyPages({
      previous,
      ranked: ['https://smile.example/p00'],
      failed: new Set(),
      sitemapChanged: true,
    });
    expect(selection).toEqual({ keyPages: previous, changed: null });
  });
});

describe('sitemap paths and retired pages', () => {
  it('compares sorted same-site paths without query', () => {
    const before = sitemapPathsOf(
      [`${SITE}/b`, `${SITE}/a`, `${SITE}/a?x=1`, 'https://other.example/c'],
      SITE,
    );
    expect(before).toEqual(['/a', '/b']);
    expect(sitemapChanged(before, sitemapPathsOf([`${SITE}/a`, `${SITE}/b`], SITE))).toBe(false);
    expect(sitemapChanged(before, sitemapPathsOf([`${SITE}/a`], SITE))).toBe(true);
  });

  it('retires the pages that left the set, never home', () => {
    expect(
      retiredKeyPages({
        previous: [`${SITE}/a`, `${SITE}/b`],
        read: [`${SITE}/`, `${SITE}/a`, `${SITE}/b`, `${SITE}/c`],
        keyPages: [`${SITE}/a`],
        homeUrl: `${SITE}/`,
      }),
    ).toEqual(['https://smile.example/b', 'https://smile.example/c']);
  });
});
