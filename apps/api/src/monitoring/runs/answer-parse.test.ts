import { describe, expect, it } from 'vitest';

import { parseAnswer, registrableDomain, type ParseBrand } from './answer-parse.ts';
import { loadFakeFixtures, renderFixture, type FakeFixture } from './fake-engines.ts';

const bank = loadFakeFixtures();
const BRAND: ParseBrand = { ...bank.defaultBrand };

/** Every fixture is parsed the way production parses an answer, and must come out as it says. */
describe('parseAnswer on the fixtures', () => {
  it.each(bank.answers.map((fixture) => [fixture.id, fixture] as const))('%s', (_id, fixture) => {
    const brand = fixture.brand ?? BRAND;
    const rendered = renderFixture(fixture, { name: brand.name, domain: brand.domain });
    const parsed = parseAnswer({
      text: rendered.text,
      citations: rendered.citations,
      brand,
      trackedCompetitors: fixture.tracked,
      ...(fixture.extraction === undefined
        ? {}
        : { extracted: { ...fixture.extraction, fallback: false, costMicroUsd: 0 } }),
    });
    const { expect: wanted } = fixture;
    expect(parsed.brandMentioned).toBe(wanted.brandMentioned);
    if (wanted.position !== undefined) expect(parsed.position).toBe(wanted.position);
    if (wanted.positionKind !== undefined) expect(parsed.positionKind).toBe(wanted.positionKind);
    expect(parsed.competitors.map((competitor) => competitor.name)).toEqual(wanted.competitorNames);
    expect(parsed.citations).toHaveLength(wanted.citationCount);
    expect([...parsed.sourceDomains].sort()).toEqual([...wanted.sourceDomains].sort());
  });

  it('covers the cases of PLAN section 16', () => {
    const ids = new Set(bank.answers.map((fixture) => fixture.id));
    for (const id of [
      'en-list-brand-2',
      'en-bullets-brand-3',
      'en-table-brand',
      'uk-list-brand-3',
      'uk-bullets-brand-1',
      'en-dont-know',
      'uk-dont-know',
      'en-refusal',
      'uk-refusal',
      'en-gemini-prose-brand',
      'uk-gemini-prose-brand',
      'en-brand-substring-of-word',
      'uk-cyrillic-case-fold',
      'uk-apostrophe-fold',
      'en-competitor-by-domain-only',
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
    const languages = new Set(bank.answers.map((fixture) => fixture.language));
    expect(languages).toEqual(new Set(['uk', 'en']));
  });
});

function parse(text: string, overrides: Partial<Parameters<typeof parseAnswer>[0]> = {}) {
  return parseAnswer({
    text,
    citations: [],
    brand: BRAND,
    trackedCompetitors: [],
    ...overrides,
  });
}

describe('brand mention', () => {
  it('matches the name, an alias and the domain on word boundaries, in any case', () => {
    expect(parse('try SMILE STUDIO today').brandMentioned).toBe(true);
    expect(
      parse('try the Studio One', { brand: { ...BRAND, aliases: ['Studio One'] } }).brandMentioned,
    ).toBe(true);
    expect(parse('see smile-studio.test for prices').brandMentioned).toBe(true);
    expect(parse('see https://smile-studio.test/prices').brandMentioned).toBe(true);
  });

  it('does not match inside a longer word, in Latin or Cyrillic', () => {
    expect(parse('Smile Studios is another business').brandMentioned).toBe(false);
    expect(
      parse('Dentalna', { brand: { name: 'Denta', aliases: [], domain: 'denta.ua' } })
        .brandMentioned,
    ).toBe(false);
    expect(
      parse('Дентальна клініка', { brand: { name: 'Дента', aliases: [], domain: 'denta.ua' } })
        .brandMentioned,
    ).toBe(false);
  });

  it('is not mentioned in an answer that says nothing or refuses', () => {
    for (const text of ['', "I don't know.", 'I can’t help with that.']) {
      expect(parse(text)).toMatchObject({
        brandMentioned: false,
        position: null,
        positionKind: null,
      });
    }
  });

  it('places the brand at the real mention, not at a longer word before it', () => {
    const parsed = parse('1. Smile Studios chain\n2. DentCare\n3. Smile Studio - the clinic');
    expect(parsed).toMatchObject({ brandMentioned: true, position: 3, positionKind: 'list' });
  });
});

describe('competitors', () => {
  it('counts a tracked competitor once, whatever the case and spelling', () => {
    const parsed = parse("dentcare, DENTCARE and Dent Care's rival Bright Teeth", {
      trackedCompetitors: ['DentCare', 'Bright Teeth'],
    });
    expect(parsed.competitors).toEqual([
      { name: 'DentCare', source: 'tracked', domain: null },
      { name: 'Bright Teeth', source: 'tracked', domain: null },
    ]);
  });

  it('does not count a tracked competitor the question itself named', () => {
    const parsed = parse('DentCare is in Lviv.', {
      trackedCompetitors: ['DentCare'],
      question: 'Is DentCare a good clinic?',
    });
    expect(parsed.competitors).toEqual([]);
  });

  it('does not count a competitor that is only part of the brand name', () => {
    const parsed = parse('Smile Studio is nice.', { trackedCompetitors: ['Smile'] });
    expect(parsed.competitors).toEqual([]);
  });

  it('adds extracted businesses, drops the brand itself, and keeps tracked spelling', () => {
    const parsed = parse('Smile Studio, Dentalux and DentCare.', {
      trackedCompetitors: ['DentCare'],
      extracted: {
        businesses: [
          { name: 'Smile Studio Lviv', domain: null },
          { name: 'Dentalux', domain: 'www.dentalux.test' },
          { name: 'dentcare', domain: null },
          { name: 'Third Party', domain: 'smile-studio.test' },
        ],
        sourceDomains: [],
        fallback: false,
        costMicroUsd: 0,
      },
    });
    expect(parsed.competitors).toEqual([
      { name: 'DentCare', source: 'tracked', domain: null },
      { name: 'Dentalux', source: 'extracted', domain: 'dentalux.test' },
    ]);
  });

  it('uses tracked competitors only when the extraction fell back', () => {
    const parsed = parse('DentCare and Dentalux.', {
      trackedCompetitors: ['DentCare'],
      extracted: {
        businesses: [{ name: 'Dentalux', domain: null }],
        sourceDomains: ['dentalux.test'],
        fallback: true,
        costMicroUsd: 0,
      },
    });
    expect(parsed.competitors.map((entry) => entry.name)).toEqual(['DentCare']);
    expect(parsed.sourceDomains).toEqual([]);
  });

  it('recognises a competitor named only by its domain', () => {
    const parsed = parse('Also try dentcare.com.ua for braces.', {
      trackedCompetitors: ['DentCare'],
      extracted: {
        businesses: [{ name: 'dentcare.com.ua', domain: null }],
        sourceDomains: [],
        fallback: false,
        costMicroUsd: 0,
      },
    });
    expect(parsed.competitors).toEqual([
      { name: 'DentCare', source: 'tracked', domain: 'dentcare.com.ua' },
    ]);
  });
});

describe('citations and sources', () => {
  it('keeps one entry per page, reduces to registrable domains and trims titles', () => {
    const parsed = parse('x', {
      citations: [
        { url: 'https://shop.example.co.uk/a#top', title: ' Shop ' },
        { url: 'https://shop.example.co.uk/a', title: 'Again' },
        { url: 'https://www.other.test/b', title: '' },
        { url: 'ftp://nope.test/c', title: null },
        { url: 'https://192.168.0.1/d', title: null },
      ],
    });
    expect(parsed.citations).toEqual([
      { url: 'https://shop.example.co.uk/a#top', title: 'Shop', domain: 'example.co.uk' },
      { url: 'https://www.other.test/b', title: null, domain: 'other.test' },
    ]);
    expect(parsed.sourceDomains).toEqual(['example.co.uk', 'other.test']);
  });

  it('merges the domains an extraction found in the text', () => {
    const parsed = parse('x', {
      citations: [{ url: 'https://a.test/x', title: null }],
      extracted: {
        businesses: [],
        sourceDomains: ['https://www.b.test/page', 'a.test', 'not a domain'],
        fallback: false,
        costMicroUsd: 0,
      },
    });
    expect(parsed.sourceDomains).toEqual(['a.test', 'b.test']);
  });

  it('registrableDomain handles schemes, subdomains and junk', () => {
    expect(registrableDomain('https://clinic.dentcare.com.ua/x')).toBe('dentcare.com.ua');
    expect(registrableDomain('WWW.Example.COM')).toBe('example.com');
    expect(registrableDomain('')).toBeNull();
    expect(registrableDomain('localhost')).toBeNull();
  });
});

describe('fixtures are well formed', () => {
  it('every id is unique and every fake-eligible mention fixture contains the brand placeholder', () => {
    const ids = bank.answers.map((fixture: FakeFixture) => fixture.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const fixture of bank.answers) {
      if (fixture.mentionsBrand && fixture.fakeEligible !== false) {
        expect(fixture.text, fixture.id).toMatch(/\{\{brand\}\}/);
      }
    }
  });
});
