import { describe, expect, it } from 'vitest';

import {
  offInputFacts,
  validateFaqAnswer,
  validateLlmsTxt,
  validateSchemaDraft,
  type FaqItem,
} from './validate.ts';

const INPUT =
  'brand: Smile Clinic 32\nwebsite: https://smile.example.com\ncity: Kyiv\n' +
  'services: implants from 900 UAH, call +380 44 123 4567, hello@smile.example.com';

const CONTEXT = { inputText: INPUT, language: 'en' as const, names: ['Smile Clinic 32'] };

function item(q: string, a: string): FaqItem {
  return { q, a };
}

const GOOD: readonly FaqItem[] = [
  item('What do you offer?', 'We offer implants and whitening at [price].'),
  item('Where are you?', 'We are in Kyiv, at [address].'),
  item('How do I book?', 'Call us at [phone] or write to [email].'),
];

const answer = (items: readonly FaqItem[]) => JSON.stringify({ items });

describe('FAQ answers', () => {
  it('accepts three to eight items with placeholders for the missing facts', () => {
    const checked = validateFaqAnswer(answer(GOOD), CONTEXT);
    expect(checked).toEqual({ ok: true, value: GOOD });
  });

  it('accepts a fenced JSON answer', () => {
    expect(validateFaqAnswer(`\`\`\`json\n${answer(GOOD)}\n\`\`\``, CONTEXT).ok).toBe(true);
  });

  it.each([
    ['two items', GOOD.slice(0, 2)],
    ['nine items', Array.from({ length: 9 }, () => GOOD[0] as FaqItem)],
    ['a question over 200 characters', [...GOOD.slice(0, 2), item('Q'.repeat(201), 'Answer.')]],
    ['an answer over 700 characters', [...GOOD.slice(0, 2), item('Q?', 'a'.repeat(701))]],
  ])('refuses %s', (_name, items) => {
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
  });

  it('refuses an answer that is not JSON or has extra keys', () => {
    expect(validateFaqAnswer('Here is your FAQ', CONTEXT).ok).toBe(false);
    expect(validateFaqAnswer(JSON.stringify({ items: GOOD, note: 'x' }), CONTEXT).ok).toBe(false);
  });

  it.each([
    ['a digit', 'We have 15 years of experience.'],
    ['a currency amount', 'A visit costs 500 hryvnias.'],
    ['a currency sign', 'Whitening is from $ [price].'],
    ['a phone number', 'Call +380 67 765 4321 today.'],
    ['an email address', 'Write to info@other.example.com.'],
    ['a URL', 'Book at https://booking.example.org/smile.'],
    ['a bare domain', 'See reviews on rival-clinic.com.'],
  ])('refuses %s that is not in the input', (_name, text) => {
    const items = [...GOOD.slice(0, 2), item('Anything else?', text)];
    const checked = validateFaqAnswer(answer(items), CONTEXT);
    expect(checked.ok).toBe(false);
  });

  it('accepts numbers, contacts and addresses that are in the input', () => {
    const items = [
      ...GOOD.slice(0, 2),
      item(
        'How do I reach Smile Clinic 32?',
        'Implants start from 900 UAH. Call +380 44 123 4567, write to hello@smile.example.com or see https://smile.example.com.',
      ),
    ];
    expect(validateFaqAnswer(answer(items), CONTEXT)).toMatchObject({ ok: true });
  });

  it('refuses markup and answers in another language', () => {
    const markup = [...GOOD.slice(0, 2), item('Hi?', 'Hello <b>there</b>.')];
    expect(validateFaqAnswer(answer(markup), CONTEXT).ok).toBe(false);
    const ukrainian = [...GOOD.slice(0, 2), item('Що ви пропонуєте?', 'Ми пропонуємо імпланти.')];
    expect(validateFaqAnswer(answer(ukrainian), CONTEXT).ok).toBe(false);
  });

  it('names what is off the input', () => {
    expect(offInputFacts('Since 1998, call [phone].', INPUT)).toEqual([
      'number not in the input: 1998',
    ]);
    expect(offInputFacts('Prices in [currency] from [price].', INPUT)).toEqual([]);
  });
});

const SCHEMA_CONTEXT = {
  siteUrl: 'https://smile.example.com',
  directoryUrls: ['https://www.google.com/maps/place/smile'],
  inputValues: ['Smile Clinic', 'Kyiv'],
};

function business(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Dentist',
    name: 'Smile Clinic',
    url: 'https://smile.example.com/',
    sameAs: ['https://www.google.com/maps/place/smile'],
    ...overrides,
  };
}

describe('schema drafts', () => {
  it('accepts an allowed type on the site with sameAs from the directory links', () => {
    expect(validateSchemaDraft(business(), SCHEMA_CONTEXT).ok).toBe(true);
    expect(
      validateSchemaDraft(business({ url: 'https://www.example.com/x' }), SCHEMA_CONTEXT).ok,
    ).toBe(true);
  });

  it('refuses a type outside the allow-list and a context other than schema.org', () => {
    expect(validateSchemaDraft(business({ '@type': 'Product' }), SCHEMA_CONTEXT).ok).toBe(false);
    expect(
      validateSchemaDraft(business({ '@context': 'http://schema.org' }), SCHEMA_CONTEXT).ok,
    ).toBe(false);
    expect(validateSchemaDraft([business()], SCHEMA_CONTEXT).ok).toBe(false);
  });

  it.each([
    ['aggregateRating', { '@type': 'AggregateRating', ratingValue: 5 }],
    ['review', [{ reviewBody: 'Great' }]],
    ['telephone', '+380441234567'],
    ['address', { streetAddress: 'Main street' }],
    ['geo', { latitude: 50.4 }],
    ['openingHours', 'Mo-Fr'],
    ['priceRange', '$$'],
  ])('refuses %s that is not from the profile', (property, value) => {
    expect(validateSchemaDraft(business({ [property]: value }), SCHEMA_CONTEXT).ok).toBe(false);
  });

  it('accepts a forbidden property whose value comes from the profile', () => {
    expect(validateSchemaDraft(business({ address: 'Kyiv' }), SCHEMA_CONTEXT).ok).toBe(true);
  });

  it('refuses an address off the site and a sameAs that is not a directory link', () => {
    expect(
      validateSchemaDraft(business({ url: 'https://rival.example.org/' }), SCHEMA_CONTEXT),
    ).toEqual({
      ok: false,
      problems: [
        'url: address outside the site and its directory profiles: https://rival.example.org/',
      ],
    });
    expect(
      validateSchemaDraft(business({ sameAs: ['https://facebook.com/smile'] }), SCHEMA_CONTEXT).ok,
    ).toBe(false);
    expect(
      validateSchemaDraft(
        business({ url: 'https://www.google.com/maps/place/smile' }),
        SCHEMA_CONTEXT,
      ).ok,
    ).toBe(false);
  });

  it('refuses a draft over 8 KiB', () => {
    expect(
      validateSchemaDraft(business({ description: 'x'.repeat(8_200) }), SCHEMA_CONTEXT),
    ).toEqual({
      ok: false,
      problems: ['larger than 8 KiB'],
    });
  });

  it('refuses a nested type outside the allow-list', () => {
    const faq = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [{ '@type': 'Event', name: 'x' }],
    };
    expect(validateSchemaDraft(faq, SCHEMA_CONTEXT).ok).toBe(false);
  });
});

describe('llms.txt drafts', () => {
  const context = { brand: 'Smile Clinic', siteUrl: 'https://smile.example.com' };
  const text =
    '# Smile Clinic\n\n> Dentistry, Kyiv\n\n## Pages\n\n- [Home](https://smile.example.com/)\n';

  it('accepts markdown with the brand heading and links on the site', () => {
    expect(validateLlmsTxt(text, context)).toEqual({ ok: true, value: text });
  });

  it('refuses a missing heading, markup, a link off the site and a size over 8 KiB', () => {
    expect(validateLlmsTxt(text.replace('# Smile Clinic', '# Other'), context).ok).toBe(false);
    expect(validateLlmsTxt(`${text}<script>alert(1)</script>\n`, context).ok).toBe(false);
    expect(validateLlmsTxt(`${text}- [Rival](https://rival.example.org/)\n`, context).ok).toBe(
      false,
    );
    expect(validateLlmsTxt(`${text}see https://rival.example.org\n`, context).ok).toBe(false);
    expect(validateLlmsTxt(`${text}${'x'.repeat(8_200)}\n`, context).ok).toBe(false);
  });
});
