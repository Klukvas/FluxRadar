import { describe, expect, it, vi } from 'vitest';

import { catalogFor } from '../sources/local-directories.ts';
import { directoryLinksOf, directoryOfLink } from './directory-links.ts';

const UA = catalogFor({ domain: 'smile.example', marketLanguage: 'uk' }, 'dentistry');
const PL = catalogFor({ domain: 'usmiech.example', marketLanguage: 'pl' }, 'dentistry');
const EN = catalogFor({ domain: 'smile.example', marketLanguage: 'en' }, null);

const keyOf = (href: string, catalog: typeof UA) => directoryOfLink(href, catalog)?.key ?? null;

describe('directoryOfLink: the market catalog decides', () => {
  it.each([
    ['https://doc.ua/clinic/smile', 'doc-ua'],
    ['https://www.olx.ua/d/uk/obyavlenie/smile', 'olx-ua'],
    ['https://fixture-shop.prom.ua/', 'prom-ua'],
    ['https://www.facebook.com/smile.clinic', 'facebook'],
    ['https://g.page/smile-clinic', 'google-business'],
    ['https://www.google.com/maps/place/Smile+Clinic', 'google-business'],
    ['https://www.google.com/search?q=smile+clinic', null],
    ['https://www.bing.com/maps?osid=abc', 'bing-places'],
    ['https://www.bing.com/search?q=smile', null],
    ['https://www.znanylekarz.pl/smile', null],
    ['https://doc.ua.attacker.example/clinic', null],
    ['javascript:alert(1)', null],
  ])('UA: %s → %s', (href, key) => {
    expect(keyOf(href, UA)).toBe(key);
  });

  it.each([
    ['https://www.znanylekarz.pl/jan-kowalski/stomatolog/warszawa', 'znany-lekarz'],
    ['https://www.panoramafirm.pl/stomatolog/usmiech', 'panorama-firm'],
    ['https://www.pkt.pl/firma/usmiech', 'pkt-pl'],
    ['https://www.olx.pl/oferta/usmiech', 'olx-pl'],
    ['https://doc.ua/clinic/smile', null],
  ])('PL: %s → %s', (href, key) => {
    expect(keyOf(href, PL)).toBe(key);
  });

  it('another market sees only the global directories', () => {
    expect(keyOf('https://doc.ua/clinic/smile', EN)).toBeNull();
    expect(keyOf('https://www.yelp.com/biz/smile', EN)).toBe('yelp');
  });
});

describe('directoryLinksOf: parsing only', () => {
  it('keeps the first link per directory, home first, and fetches nothing', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const links = directoryLinksOf(
      [
        {
          url: 'https://smile.example/',
          html: '<a href="https://doc.ua/clinic/smile">Doc</a><a href="https://www.facebook.com/smile">FB</a><a href="/about">About</a>',
        },
        {
          url: 'https://smile.example/about',
          html: '<a href="https://doc.ua/clinic/smile-2">Doc again</a><a href="https://helsi.me/smile">Helsi</a>',
        },
        { url: 'https://smile.example/broken', html: null },
      ],
      UA,
    );
    expect(links).toEqual([
      { directoryKey: 'doc-ua', url: 'https://doc.ua/clinic/smile' },
      { directoryKey: 'facebook', url: 'https://www.facebook.com/smile' },
      { directoryKey: 'helsi', url: 'https://helsi.me/smile' },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
