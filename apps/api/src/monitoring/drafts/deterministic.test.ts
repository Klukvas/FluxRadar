import { describe, expect, it } from 'vitest';

import { healthSummary } from '../actions/test-support.ts';
import {
  buildDeterministicDraft,
  draftFactsOf,
  faqInputOf,
  jsonLdScript,
  renderFaqDraft,
  type DraftSiteSource,
} from './deterministic.ts';
import { SCHEMA_FORBIDDEN_PROPERTIES } from './validate.ts';

function site(
  overrides: Partial<DraftSiteSource['siteProfile']> = {},
  marketLanguage = 'en',
): DraftSiteSource {
  return {
    domain: 'https://example.com',
    marketLanguage,
    siteProfile: {
      name: 'Smile Clinic',
      industry: 'Dental clinic',
      region: 'Kyiv, Ukraine',
      offerings: 'implants, whitening; braces',
      businessDescription: 'A family dental clinic.',
      ...overrides,
    },
  };
}

const SUMMARY = healthSummary({
  pages: [
    {
      url: 'https://example.com/',
      status: 200,
      isHtml: true,
      title: 'Smile Clinic',
      h1: 'Smile Clinic',
      structuredDataTypes: [],
    },
    {
      url: 'https://example.com/prices',
      status: 200,
      isHtml: true,
      title: 'Prices',
      h1: null,
      structuredDataTypes: [],
    },
    {
      url: 'https://example.com/old',
      status: 404,
      isHtml: false,
      title: null,
      h1: null,
      structuredDataTypes: [],
    },
  ],
  directoryLinks: [
    { directoryKey: 'google-business', url: 'https://www.google.com/maps/place/smile' },
    { directoryKey: 'google-business', url: 'https://www.google.com/maps/place/smile' },
  ],
});

/** The JSON inside a pasted JSON-LD block. */
function jsonOf(script: string): Record<string, unknown> {
  const body = /<script type="application\/ld\+json">\n([\s\S]*)\n<\/script>/u.exec(script)?.[1];
  return JSON.parse(body ?? 'null') as Record<string, unknown>;
}

function built(result: ReturnType<typeof buildDeterministicDraft>): string {
  if (!result.ok) throw new Error(result.problems.join('; '));
  return result.value;
}

describe('schema drafts from the profile and the health summary', () => {
  it('describes the business with its niche type, the site URL and sameAs from directoryLinks only', () => {
    const facts = draftFactsOf(site(), SUMMARY);
    const text = built(
      buildDeterministicDraft('schema', facts, 'fix-health', {
        findingKind: 'structured-data-missing',
      }),
    );
    expect(jsonOf(text)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Dentist',
      name: 'Smile Clinic',
      url: 'https://example.com/',
      description: 'A family dental clinic.',
      areaServed: { '@type': 'City', name: 'Kyiv' },
      sameAs: ['https://www.google.com/maps/place/smile'],
    });
  });

  it('writes no rating, review, phone, address, geo, hours or price range', () => {
    const facts = draftFactsOf(site(), SUMMARY);
    const object = jsonOf(built(buildDeterministicDraft('schema', facts, 'fix-health', {})));
    for (const property of SCHEMA_FORBIDDEN_PROPERTIES) expect(object).not.toHaveProperty(property);
  });

  it('has no sameAs when the site links to no directory, and LocalBusiness without a niche', () => {
    const facts = draftFactsOf(
      site({ industry: null, businessDescription: null, offerings: null }),
      {
        ...SUMMARY,
        directoryLinks: [],
      },
    );
    const object = jsonOf(built(buildDeterministicDraft('schema', facts, 'fix-health', {})));
    expect(object['@type']).toBe('LocalBusiness');
    expect(object).not.toHaveProperty('sameAs');
  });

  it('gives a question action a FAQPage with a placeholder answer in the site language', () => {
    const facts = draftFactsOf(site({}, 'uk'), SUMMARY);
    const object = jsonOf(
      built(
        buildDeterministicDraft('schema', facts, 'page-for-question', {
          questionId: 'q1',
          question: 'Яка клініка в Києві ставить імпланти?',
        }),
      ),
    );
    expect(object).toEqual({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Яка клініка в Києві ставить імпланти?',
          acceptedAnswer: { '@type': 'Answer', text: '[Ваша відповідь на це питання]' },
        },
      ],
    });
  });

  it('works without any health run, from the profile alone', () => {
    const facts = draftFactsOf(site(), null);
    expect(jsonOf(built(buildDeterministicDraft('schema', facts, 'fix-health', {})))).toMatchObject(
      {
        url: 'https://example.com',
      },
    );
  });
});

describe('llms.txt drafts', () => {
  it('lists the brand, the summary, the services and the pages that answered, in the site language', () => {
    const facts = draftFactsOf(site({}, 'uk'), SUMMARY);
    expect(built(buildDeterministicDraft('llms-txt', facts, 'add-llms-txt', {}))).toBe(
      [
        '# Smile Clinic',
        '',
        '> A family dental clinic.',
        '',
        '## Послуги',
        '',
        '- implants',
        '- whitening',
        '- braces',
        '',
        '## Сторінки',
        '',
        '- [Smile Clinic](https://example.com/)',
        '- [Prices](https://example.com/prices)',
        '',
      ].join('\n'),
    );
  });

  it('falls back to the niche and city summary and to the home page', () => {
    const facts = draftFactsOf(site({ businessDescription: null, offerings: null }), null);
    expect(built(buildDeterministicDraft('llms-txt', facts, 'add-llms-txt', {}))).toBe(
      [
        '# Smile Clinic',
        '',
        '> Dentistry, Kyiv',
        '',
        '## Pages',
        '',
        '- [Home page](https://example.com)',
        '',
      ].join('\n'),
    );
  });
});

describe('a brand name that holds markup', () => {
  const evil = '<script>alert(1)</script> Clinic';

  it('cannot close the JSON-LD script element', () => {
    const facts = draftFactsOf(site({ name: evil }), SUMMARY);
    const text = built(buildDeterministicDraft('schema', facts, 'fix-health', {}));
    expect(text).not.toContain('<script>alert');
    expect(text.match(/<\/script>/gu)).toHaveLength(1);
    expect(jsonOf(text).name).toBe(evil);
  });

  it('is plain text in llms.txt and escaped in the FAQ block', () => {
    const facts = draftFactsOf(site({ name: evil }), SUMMARY);
    const llms = built(buildDeterministicDraft('llms-txt', facts, 'add-llms-txt', {}));
    expect(llms).not.toMatch(/<\/?script/iu);
    const faq = renderFaqDraft([{ q: `${evil}?`, a: 'Yes.' }], 'en');
    expect(faq).toContain('<h3>&lt;script&gt;alert(1)&lt;/script&gt; Clinic?</h3>');
    expect(faq.match(/<script/gu)).toHaveLength(1);
  });

  it('escapes the characters a JSON-LD block must not hold', () => {
    expect(jsonLdScript({ name: 'a</script>&\u2028' })).toContain(
      '"name": "a\\u003c/script\\u003e\\u0026\\u2028"',
    );
  });
});

describe('the FAQ input', () => {
  it('holds the profile, the action question and the home page; no description, no answers', () => {
    const facts = draftFactsOf(site(), SUMMARY);
    expect(faqInputOf(facts, { questionId: 'q1', question: 'Who does implants in Kyiv?' })).toEqual(
      {
        language: 'en',
        brand: 'Smile Clinic',
        domain: 'https://example.com',
        niche: 'Dentistry',
        city: 'Kyiv',
        services: 'implants, whitening; braces',
        questions: ['Who does implants in Kyiv?'],
        page: { url: 'https://example.com/', title: 'Smile Clinic' },
      },
    );
  });
});
