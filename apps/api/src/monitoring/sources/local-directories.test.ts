import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { rollingWeekKeys, type SettledResult } from '../metrics/visibility-metrics.ts';
import {
  buildLocalDirectories,
  catalogFor,
  localDirectories,
  parseLocalDirectories,
  type DirectoryEntry,
} from './local-directories.ts';

const BRAND = { names: ['Smile Clinic'], host: 'smile.example' };

let counter = 0;
function answer(citations: readonly { url: string; title?: string | null }[]): SettledResult {
  counter += 1;
  return {
    questionId: `q${counter}`,
    engine: 'perplexity',
    cadence: 'weekly',
    periodKey: rollingWeekKeys('2027-W02')[3] as string,
    mentioned: false,
    position: null,
    confirmation: 'single',
    answerStatus: 'ok',
    competitors: [],
    citations: citations.map((citation) => ({
      url: citation.url,
      title: citation.title ?? null,
      domain: new URL(citation.url).hostname,
    })),
    sourceDomains: [],
  };
}

const CATALOG: readonly DirectoryEntry[] = [
  { key: 'doc-ua', name: 'Doc.ua', domain: 'doc.ua' },
  { key: 'olx-ua', name: 'OLX', domain: 'olx.ua' },
];

describe('the catalogue file', () => {
  it('is valid and has unique keys', () => {
    const config = localDirectories();
    expect(config.markets.global.length).toBeGreaterThan(0);
    expect(config.markets.ua.length).toBeGreaterThan(0);
    expect(config.markets.pl.length).toBeGreaterThan(0);
  });

  it('loads from the source tree and from the build output, which sit at the same depth', () => {
    const fromSource = new URL(
      '../../../config/monitoring/local-directories.json',
      import.meta.url,
    );
    const fromDist = new URL(
      '../../../config/monitoring/local-directories.json',
      new URL('../../../dist/monitoring/sources/local-directories.js', import.meta.url),
    );
    expect(fromDist.href).toBe(fromSource.href);
    const config = parseLocalDirectories(JSON.parse(readFileSync(fileURLToPath(fromDist), 'utf8')));
    expect(localDirectories(fromSource)).toEqual(config);
  });

  it('refuses a duplicate key, an unknown field and a bad domain', () => {
    const entry = { key: 'a', name: 'A', domain: 'a.example' };
    const file = (markets: unknown) => ({ version: 1, markets });
    expect(() => parseLocalDirectories(file({ global: [entry, entry], ua: [], pl: [] }))).toThrow(
      /unique/,
    );
    expect(() =>
      parseLocalDirectories(file({ global: [{ ...entry, extra: 1 }], ua: [], pl: [] })),
    ).toThrow();
    expect(() =>
      parseLocalDirectories(
        file({ global: [{ ...entry, domain: 'not a domain' }], ua: [], pl: [] }),
      ),
    ).toThrow();
  });
});

describe('catalogFor', () => {
  it('uses the Polish list for a .pl domain and for a Polish market', () => {
    const domains = (entries: readonly DirectoryEntry[]) => entries.map((entry) => entry.domain);
    const byTld = catalogFor({ domain: 'https://dentysta.pl', marketLanguage: 'en' }, null);
    expect(domains(byTld)).toContain('panoramafirm.pl');
    expect(domains(byTld)).not.toContain('2gis.ua');
    const byLanguage = catalogFor(
      { domain: 'https://dentysta.example', marketLanguage: 'pl' },
      null,
    );
    expect(domains(byLanguage)).toContain('panoramafirm.pl');
  });

  it('uses the Ukrainian list for a .ua domain and for Ukrainian or Russian markets', () => {
    for (const site of [
      { domain: 'https://clinic.ua', marketLanguage: 'en' },
      { domain: 'https://clinic.example', marketLanguage: 'uk' },
      { domain: 'https://clinic.example', marketLanguage: 'ru' },
    ]) {
      expect(catalogFor(site, null).map((entry) => entry.domain)).toContain('olx.ua');
    }
  });

  it('never suggests 2GIS, a Russian-origin service, to any market', () => {
    const everything = Object.values(localDirectories().markets).flat();
    expect(everything.map((entry) => entry.domain)).not.toContain('2gis.ua');
    expect(everything.map((entry) => entry.key)).not.toContain('2gis-ua');
    for (const marketLanguage of ['uk', 'ru', 'pl', 'en']) {
      const site = { domain: 'https://clinic.ua', marketLanguage };
      expect(catalogFor(site, null).map((entry) => entry.domain)).not.toContain('2gis.ua');
    }
  });

  it('gives an English-language site outside both markets only the global list', () => {
    const catalog = catalogFor({ domain: 'https://clinic.example', marketLanguage: 'en' }, null);
    expect(catalog.map((entry) => entry.domain)).toEqual(
      localDirectories().markets.global.map((entry) => entry.domain),
    );
  });

  it('keeps a niche directory only for its niche', () => {
    const site = { domain: 'https://clinic.ua', marketLanguage: 'uk' };
    expect(catalogFor(site, 'dentistry').map((entry) => entry.key)).toContain('doc-ua');
    expect(catalogFor(site, 'lawyers').map((entry) => entry.key)).not.toContain('doc-ua');
    expect(catalogFor(site, null).map((entry) => entry.key)).not.toContain('doc-ua');
  });
});

describe('buildLocalDirectories', () => {
  it('is "found in answers" only when a cited page on the directory names the brand', () => {
    const views = buildLocalDirectories({
      catalog: CATALOG,
      results: [
        answer([
          { url: 'https://doc.ua/clinics/smile-clinic-kyiv' },
          { url: 'https://olx.ua/d/uk/obyavlenie/other-business' },
        ]),
      ],
      brand: BRAND,
      competitorHosts: new Set(),
    });
    expect(views).toEqual([
      {
        key: 'doc-ua',
        name: 'Doc.ua',
        domain: 'doc.ua',
        origin: 'catalog',
        presence: 'found-in-answers',
        evidenceUrl: 'https://doc.ua/clinics/smile-clinic-kyiv',
      },
      {
        key: 'olx-ua',
        name: 'OLX',
        domain: 'olx.ua',
        origin: 'catalog',
        presence: 'not-found-in-answers',
        evidenceUrl: null,
      },
    ]);
  });

  describe('Google Business Profile', () => {
    const GOOGLE_BUSINESS: readonly DirectoryEntry[] = [
      { key: 'google-business', name: 'Google Business Profile', domain: 'google.com' },
    ];
    const presenceOf = (url: string, title: string | null = null) =>
      buildLocalDirectories({
        catalog: GOOGLE_BUSINESS,
        results: [answer([{ url, title }])],
        brand: BRAND,
        competitorHosts: new Set(),
      })[0]?.presence;

    it('does not count a generic google.com URL that merely carries the brand', () => {
      expect(presenceOf('https://www.google.com/search?q=smile+clinic+kyiv')).toBe(
        'not-found-in-answers',
      );
      expect(presenceOf('https://news.google.com/articles/smile-clinic', 'Smile Clinic')).toBe(
        'not-found-in-answers',
      );
      expect(presenceOf('https://www.google.com/maps-help/smile-clinic')).toBe(
        'not-found-in-answers',
      );
    });

    it.each([
      'https://maps.google.com/?cid=1&q=smile-clinic',
      'https://maps.google.com.ua/maps/place/Smile+Clinic',
      'https://www.google.com/maps/place/Smile+Clinic/@50.4,30.5,17z',
      'https://www.google.pl/maps/place/Smile+Clinic',
      'https://g.page/smile-clinic-kyiv',
      'https://maps.app.goo.gl/smile-clinic',
      'https://business.google.com/smile-clinic',
      'https://www.google.com/maps?cid=123456&q=smile+clinic',
      'https://www.google.com.ua/maps/?cid=123456',
    ])('counts %s as a profile page', (url) => {
      expect(presenceOf(url, 'Smile Clinic')).toBe('found-in-answers');
    });

    it.each([
      'https://google.attacker.com/maps/place/Smile+Clinic',
      'https://www.google.attacker.com/maps/place/Smile+Clinic',
      'https://google.com.attacker.com/maps/place/Smile+Clinic',
      'https://maps.google.attacker.com/?cid=1',
      'https://attacker.com/google.com/maps/place/Smile+Clinic',
      'https://notgoogle.com/maps/place/Smile+Clinic',
    ])('does not count the look-alike host of %s', (url) => {
      expect(presenceOf(url, 'Smile Clinic')).toBe('not-found-in-answers');
    });

    it.each([
      'https://www.google.com/maps/search/smile+clinic+kyiv',
      'https://www.google.com/maps/search/?api=1&query=Smile+Clinic',
      'https://maps.google.com/maps/search/smile-clinic',
      'https://www.google.com/maps/@50.4,30.5,14z',
      'https://www.google.com/?cid=5&q=smile+clinic',
      'https://www.google.pl/?cid=5',
      'https://www.google.com/maps/search/?cid=5',
    ])('does not count the Maps search or viewport page %s', (url) => {
      expect(presenceOf(url, 'Smile Clinic')).toBe('not-found-in-answers');
    });

    it('never suggests a Google or Bing page whatever its path, even a page that is no profile', () => {
      const views = buildLocalDirectories({
        catalog: GOOGLE_BUSINESS,
        results: [
          answer([{ url: 'https://www.google.com.ua/maps/search/smile+clinic' }]),
          answer([{ url: 'https://www.google.com.ua/maps/search/dental' }]),
          answer([{ url: 'https://www.bing.com/maps?q=smile+clinic' }]),
          answer([{ url: 'https://www.bing.com/maps?q=dental' }]),
        ],
        brand: BRAND,
        competitorHosts: new Set(),
      });
      expect(views.map((view) => view.key)).toEqual(['google-business']);
    });

    it('does not offer a Google profile host as a "found in answers" suggestion', () => {
      const views = buildLocalDirectories({
        catalog: GOOGLE_BUSINESS,
        results: [
          answer([{ url: 'https://g.page/other-clinic' }]),
          answer([{ url: 'https://g.page/another-clinic' }]),
        ],
        brand: BRAND,
        competitorHosts: new Set(),
      });
      expect(views.map((view) => view.key)).toEqual(['google-business']);
    });
  });

  describe('Bing Places', () => {
    const BING_PLACES: readonly DirectoryEntry[] = [
      { key: 'bing-places', name: 'Bing Places', domain: 'bing.com' },
    ];
    const presenceOf = (url: string, title: string | null = null) =>
      buildLocalDirectories({
        catalog: BING_PLACES,
        results: [answer([{ url, title }])],
        brand: BRAND,
        competitorHosts: new Set(),
      })[0]?.presence;

    it('does not count a Bing web search or another Bing page that carries the brand', () => {
      expect(presenceOf('https://www.bing.com/search?q=smile+clinic+kyiv')).toBe(
        'not-found-in-answers',
      );
      expect(presenceOf('https://www.bing.com/news/smile-clinic', 'Smile Clinic')).toBe(
        'not-found-in-answers',
      );
      expect(presenceOf('https://www.bing.com/maps-help/smile-clinic')).toBe(
        'not-found-in-answers',
      );
      expect(presenceOf('https://bing.attacker.com/maps?q=smile-clinic')).toBe(
        'not-found-in-answers',
      );
    });

    it.each([
      'https://www.bing.com/maps?q=smile+clinic+kyiv',
      'https://www.bing.com/maps/directions?rtp=pos.50.4_30.5~adr.Smile+Clinic',
      'https://bing.com/maps/?cp=50.4~30.5&q=Smile+Clinic',
      'https://www.bing.com/maps/place/smile-clinic',
      'https://www.bing.com/maps?ss=other.123&q=Smile+Clinic',
      'https://www.bing.com/local?q=Smile+Clinic',
      'https://www.bing.com/maps?q=Smile+Clinic&lid=1',
    ])('does not count the Bing Maps search or directions page %s', (url) => {
      expect(presenceOf(url, 'Smile Clinic')).toBe('not-found-in-answers');
    });

    it.each([
      'https://www.bing.com/maps?ss=ypid.YN8144x123&q=Smile+Clinic',
      'https://www.bing.com/maps/?osid=abc-123&q=Smile+Clinic',
      'https://bing.com/local?lid=YN8144x123&q=Smile+Clinic',
    ])('counts the entity link %s as a profile page', (url) => {
      expect(presenceOf(url, 'Smile Clinic')).toBe('found-in-answers');
    });
  });

  it('also matches the brand in the page title or the site domain in the address', () => {
    const views = buildLocalDirectories({
      catalog: CATALOG,
      results: [
        answer([
          { url: 'https://doc.ua/p/123', title: 'Smile Clinic — reviews' },
          { url: 'https://olx.ua/redirect?to=smile.example' },
        ]),
      ],
      brand: BRAND,
      competitorHosts: new Set(),
    });
    expect(views.map((view) => view.presence)).toEqual(['found-in-answers', 'found-in-answers']);
  });

  it('adds domains cited in at least 2 answers that are not the site, a competitor or the catalogue', () => {
    const views = buildLocalDirectories({
      catalog: CATALOG,
      results: [
        answer([{ url: 'https://guide.example/a' }, { url: 'https://rival.example/' }]),
        answer([{ url: 'https://guide.example/b' }, { url: 'https://rival.example/' }]),
        answer([{ url: 'https://once.example/' }, { url: 'https://smile.example/' }]),
        answer([{ url: 'https://smile.example/' }, { url: 'https://doc.ua/x' }]),
        answer([{ url: 'https://doc.ua/y' }]),
      ],
      brand: BRAND,
      competitorHosts: new Set(['rival.example']),
    });
    const fromAnswers = views.filter((view) => view.origin === 'found-in-answers');
    expect(fromAnswers).toEqual([
      {
        key: 'answers-guide-example',
        name: 'guide.example',
        domain: 'guide.example',
        origin: 'found-in-answers',
        presence: 'not-found-in-answers',
        evidenceUrl: null,
      },
    ]);
  });

  describe('where to appear leaves out the site and its competitors', () => {
    const suggestionsFor = (
      urls: readonly string[],
      options: { competitorHosts?: ReadonlySet<string>; trackedCompetitors?: readonly string[] },
    ) =>
      buildLocalDirectories({
        catalog: [],
        results: [
          answer(urls.map((url) => ({ url: `${url}/a` }))),
          answer(urls.map((url) => ({ url: `${url}/b` }))),
        ],
        brand: BRAND,
        competitorHosts: options.competitorHosts ?? new Set(),
        ...(options.trackedCompetitors === undefined
          ? {}
          : { trackedCompetitors: options.trackedCompetitors }),
      }).map((view) => view.domain);

    it('leaves out a subdomain of the site and of a competitor named in the answers, and the parent of the site', () => {
      const domains = suggestionsFor(
        [
          'https://guide.example',
          'https://blog.smile.example',
          'https://smile.example',
          'https://shop.rival.example',
        ],
        { competitorHosts: new Set(['rival.example']) },
      );
      expect(domains).toEqual(['guide.example']);
    });

    it('leaves out the site when the customer registered a subdomain of it and an answer cites the parent', () => {
      const domains = buildLocalDirectories({
        catalog: [],
        results: [
          answer([{ url: 'https://smile.example/a' }]),
          answer([{ url: 'https://smile.example/b' }]),
        ],
        brand: { names: ['Smile Clinic'], host: 'shop.smile.example' },
        competitorHosts: new Set(),
      }).map((view) => view.domain);
      expect(domains).toEqual([]);
    });

    it('leaves out a tracked competitor the answers named without an address, by its address or its name', () => {
      const domains = suggestionsFor(
        ['https://guide.example', 'https://rival.example', 'https://dental-rival.example'],
        { trackedCompetitors: ['rival.example', 'Dental Rival'] },
      );
      expect(domains).toEqual(['guide.example']);
    });

    it('leaves out a tracked competitor by its full generic name, not one only an answer named', () => {
      const urls = ['https://guide.example', 'https://dentalkyiv.test'];
      expect(suggestionsFor(urls, { trackedCompetitors: ['Dental Kyiv'] })).toEqual([
        'guide.example',
      ]);
      expect(suggestionsFor(urls, {})).toEqual(['dentalkyiv.test', 'guide.example']);
    });

    it('keeps the parent of a competitor that lives on a subdomain: rival.zocdoc.com does not hide zocdoc.com', () => {
      const urls = ['https://guide.example', 'https://rival.zocdoc.com', 'https://zocdoc.com'];
      expect(suggestionsFor(urls, { competitorHosts: new Set(['rival.zocdoc.com']) })).toEqual([
        'guide.example',
        'zocdoc.com',
      ]);
      expect(suggestionsFor(urls, { trackedCompetitors: ['rival.zocdoc.com'] })).toEqual([
        'guide.example',
        'zocdoc.com',
      ]);
    });

    it('still leaves out the competitor host itself and its subdomains', () => {
      const urls = ['https://guide.example', 'https://zocdoc.com', 'https://shop.zocdoc.com'];
      expect(suggestionsFor(urls, { competitorHosts: new Set(['zocdoc.com']) })).toEqual([
        'guide.example',
      ]);
    });

    it('compares a competitor name with the registrable label only, never a public suffix', () => {
      const urls = ['https://guide.example', 'https://x.com.ua', 'https://kyiv.1551.ua'];
      expect(suggestionsFor(urls, { trackedCompetitors: ['Com', 'Kyiv'] })).toEqual([
        'guide.example',
        'kyiv.1551.ua',
        'x.com.ua',
      ]);
    });

    it('still leaves out a host whose registrable label is the competitor name, whatever its suffix', () => {
      const urls = ['https://guide.example', 'https://rival.com.ua', 'https://www.rival.co.uk'];
      expect(suggestionsFor(urls, { trackedCompetitors: ['Rival'] })).toEqual(['guide.example']);
    });

    it('does not take a host for a competitor because its name only contains the competitor name', () => {
      const domains = suggestionsFor(['https://guide.example', 'https://rivalry-news.example'], {
        trackedCompetitors: ['Rival'],
      });
      expect(domains).toEqual(['guide.example', 'rivalry-news.example']);
    });
  });

  describe('competitors the answers named without an address', () => {
    const named = (name: string) => ({ name, source: 'extracted' as const, domain: null });
    const cited = [
      'https://dentcare.test/orthodontics',
      'https://dentalux.test/prices',
      'https://brightteeth.test/aligners',
      'https://dentker.test/orthodontia',
      'https://www.smile.example/braces',
      'https://reviews.lviv-guide.test/braces',
      'https://doc.ua/clinics',
    ];
    const results = [0, 1].map((): SettledResult => ({
      ...answer(cited.map((url) => ({ url }))),
      competitors: ['DentCare', 'Dentalux', 'Bright Teeth Clinic', 'ДентКер'].map(named),
    }));
    const views = buildLocalDirectories({
      catalog: CATALOG,
      results,
      brand: BRAND,
      competitorHosts: new Set(),
    });

    it('never lists their sites, or the site itself, as directories', () => {
      const fromAnswers = views.filter((view) => view.origin === 'found-in-answers');
      expect(fromAnswers.map((view) => view.domain)).toEqual(['reviews.lviv-guide.test']);
    });

    it('still lists a real directory spelled like a generic word of a competitor’s name', () => {
      const listed = buildLocalDirectories({
        catalog: [],
        results: results.map((result) => ({
          ...answer(
            ['https://doctor.test/kyiv', 'https://klinika.test/kyiv', 'https://dentalux.test'].map(
              (url) => ({ url }),
            ),
          ),
          competitors: ['Doctor Clinic', 'Клініка', 'DentaLux Kyiv'].map(named),
          questionId: result.questionId,
        })),
        brand: BRAND,
        competitorHosts: new Set(),
      }).map((view) => view.domain);
      expect(listed.sort()).toEqual(['doctor.test', 'klinika.test']);
    });

    it('still lists the catalogue directories', () => {
      const fromCatalog = views.filter((view) => view.origin === 'catalog');
      expect(fromCatalog.map((view) => view.domain)).toEqual(CATALOG.map((entry) => entry.domain));
    });
  });

  it('matches the brand as a whole word, not as part of another word', () => {
    const views = buildLocalDirectories({
      catalog: CATALOG,
      results: [answer([{ url: 'https://doc.ua/clinics/smiley-faces-clinic' }])],
      brand: BRAND,
      competitorHosts: new Set(),
    });
    expect(views[0]?.presence).toBe('not-found-in-answers');
  });

  it('never invents a catalogue directory the site was not found on', () => {
    const views = buildLocalDirectories({
      catalog: CATALOG,
      results: [],
      brand: BRAND,
      competitorHosts: new Set(),
    });
    expect(views.every((view) => view.presence === 'not-found-in-answers')).toBe(true);
    expect(views.every((view) => view.evidenceUrl === null)).toBe(true);
  });
});
