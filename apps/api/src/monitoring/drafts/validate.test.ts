import { describe, expect, it } from 'vitest';

import {
  MAX_FAQ_JSON_LD_BYTES,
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

const UKRAINIAN_CONTEXT = { inputText: INPUT, language: 'uk' as const, names: [] };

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

  it.each([
    ['a price in brackets', 'Whitening costs [500 UAH].'],
    ['an example phone in brackets', 'Call [e.g. +380 67 765 4321].'],
    ['a year in brackets', 'We work [since 1998].'],
    ['an email in brackets', 'Write to [info@rival.com].'],
    ['a domain with a bracketed dot', 'See rival[.]com for more.'],
    ['a domain with a spelled dot', 'See rival (dot) com for more.'],
    ['an email with a spelled at-sign', 'Write to info[at]rival.com.'],
    ['a redaction marker', 'Write to [REDACTED:email].'],
    ['a lower-case redaction marker', 'Call [redacted].'],
  ])('refuses %s: only words are placeholders', (_name, text) => {
    const items = [...GOOD.slice(0, 2), item('Anything else?', text)];
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
  });

  it('keeps accepting words in brackets as placeholders, in any script', () => {
    expect(offInputFacts("Call [price], [години роботи] or [owner's name].", INPUT)).toEqual([]);
    const ukrainian = [
      item('Скільки коштує візит?', 'Візит коштує [ціна].'),
      item('Коли ви працюєте?', 'Ми працюємо [години роботи].'),
      item('Де ви?', 'Ми у місті [місто].'),
    ];
    expect(validateFaqAnswer(answer(ukrainian), UKRAINIAN_CONTEXT).ok).toBe(true);
  });

  it.each([
    ['a zero-width space in a domain', 'See rival\u200B.com for more.'],
    ['a zero-width joiner in a domain', 'See riv\u200Dal.com for more.'],
    ['a word joiner in a domain', 'See rival\u2060.com for more.'],
    ['a byte-order mark in a domain', 'See rival.\uFEFFcom for more.'],
    ['a soft hyphen in a domain', 'See ri\u00ADval.com for more.'],
    ['an ideographic full stop', 'See rival。com for more.'],
    ['a halfwidth ideographic full stop', 'See rival\uFF61com for more.'],
    ['a Ukrainian spelled dot', 'See rival[крапка]com for more.'],
    ['a Russian spelled dot', 'See rival (точка) com for more.'],
    ['a Ukrainian spelled at-sign', 'Write to info[собака]rival.com.'],
    ['a Russian spelled at-sign', 'Write to info (собака) rival.com.'],
    ['a Ukrainian "snail" at-sign', 'Write to info[равлик]rival.com.'],
    ['a Ukrainian "little dog" at-sign', 'Write to info (собачка) rival.com.'],
    ['a variation selector in a domain', 'See rival\uFE0F.com for more.'],
    ['a Hangul filler in a domain', 'See riv\u3164al.com for more.'],
    ['a Mongolian variation selector in a domain', 'See rival\u180B.com for more.'],
    ['a Braille blank in a domain', 'See riv\u2800al.com for more.'],
  ])('refuses %s: the checks read the address a browser would', (_name, text) => {
    const items = [...GOOD.slice(0, 2), item('Anything else?', text)];
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
  });

  it('refuses a phone split by zero-width characters whose digits are in another order', () => {
    const items = [...GOOD.slice(0, 2), item('How do I book?', 'Call +380 44\u200B4567\u200B123.')];
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
  });

  it('accepts a bracketed placeholder with a comma, a slash, a dash or parentheses', () => {
    expect(
      offInputFacts(
        'Costs [price, UAH], call [phone/email], open [days – hours] [name (full)].',
        INPUT,
      ),
    ).toEqual([]);
    const ukrainian = [
      item('Скільки коштує візит?', 'Візит коштує [ціна].'),
      item('Як записатися?', 'Напишіть нам: [телефон/email].'),
      item('Коли ви працюєте?', 'Ми працюємо [години роботи — пн–пт].'),
    ];
    expect(validateFaqAnswer(answer(ukrainian), UKRAINIAN_CONTEXT).ok).toBe(true);
  });

  it.each([
    ['a currency word and another word', 'Whitening costs [price in USD].'],
    ['a currency word and another word, in Ukrainian', 'Відбілювання коштує [ціна, грн].'],
  ])('refuses %s in a bracket: it states a currency the input does not hold', (_name, text) => {
    const items = [...GOOD.slice(0, 2), item('Anything else?', text)];
    const context = text.startsWith('Відб') ? UKRAINIAN_CONTEXT : CONTEXT;
    const checked = validateFaqAnswer(answer(items), context);
    expect(checked.ok).toBe(false);
  });

  it('still accepts a bracket that names only a currency, or one the input already holds', () => {
    expect(offInputFacts('Costs [USD] per visit.', INPUT)).toEqual([]);
    expect(offInputFacts('Costs [price, UAH].', INPUT)).toEqual([]);
    expect(offInputFacts('Costs [price in USD].', INPUT)).toEqual([
      'currency not in the input: USD',
    ]);
  });

  it('removes a Braille blank (U+2800) before reading an address, so it cannot split a domain unseen', () => {
    expect(offInputFacts('See riv\u2800al.com for more.', INPUT)).toEqual([
      'address not in the input: rival.com',
    ]);
  });

  it('reads a bracket of ordinary words that merely begin like a currency word as a placeholder', () => {
    expect(offInputFacts('Our clinic is at [European office address].', INPUT)).toEqual([]);
    expect(offInputFacts('Read more in [рубрика блога].', INPUT)).toEqual([]);
  });

  it('reads a bracket that names a currency in the singular, plural or a case form as a fact', () => {
    expect(offInputFacts('Costs [price in euros].', INPUT)).toEqual([
      'currency not in the input: euros',
    ]);
    expect(offInputFacts('Costs [price in euro].', INPUT)).toEqual([
      'currency not in the input: euro',
    ]);
    expect(offInputFacts('Коштує [ціна в рублях].', INPUT)).toEqual([
      'currency not in the input: рублях',
    ]);
    expect(offInputFacts('Коштує [ціна, руб].', INPUT)).toEqual(['currency not in the input: руб']);
  });

  it('keeps refusing "рубль" forms outside brackets, and a plain "European" or "рубрика" is no currency', () => {
    expect(offInputFacts('Це коштує 5 рублів.', INPUT).length).toBeGreaterThan(0);
    expect(offInputFacts('A European clinic with a рубрика.', INPUT)).toEqual([]);
  });

  it('does not read "рублений" or "рубленый" ("chopped") as a currency', () => {
    expect(offInputFacts('Рублений салат і рубленый лук.', INPUT)).toEqual([]);
    expect(offInputFacts('Це коштує 5 рублів і 2 рубля.', INPUT).length).toBeGreaterThan(0);
  });

  it('names the email when the input holds the domain and the at-sign is spelled "равлик"', () => {
    const input = `${INPUT}, site rival.com`;
    expect(offInputFacts('Write to info [равлик] rival.com.', input)).toEqual([
      'email not in the input: info@rival.com',
    ]);
  });

  it('removes invisible characters before the compatibility folding, so a joiner cannot keep a letter and its mark apart', () => {
    // "e" + U+034F (combining grapheme joiner) + U+0301 does not compose until the joiner is gone;
    // folded the other way round the address would read as "cafe" + a stray mark and slip through.
    expect(offInputFacts('Visit cafe\u034F\u0301.com today.', INPUT)).toEqual([
      'address not in the input: caf\u00E9.com',
    ]);
  });

  it.each([
    ['a number after a comma', 'Whitening costs [500, UAH].'],
    ['a dot and a domain after a slash', 'Write to [info/rival.com].'],
    ['an at-sign in parentheses text', 'Write to [info (info@rival.com)].'],
    ['a currency sign after a dash', 'Whitening costs [price – $].'],
  ])('still refuses %s inside brackets', (_name, text) => {
    const items = [...GOOD.slice(0, 2), item('Anything else?', text)];
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
  });

  describe('what is stored', () => {
    const SQUARE_CONTEXT = { ...CONTEXT, inputText: `${INPUT}, 2 floors` };
    const storedAnswer = (text: string) => {
      const items = [...GOOD.slice(0, 2), item('What is new?', text)];
      const checked = validateFaqAnswer(answer(items), SQUARE_CONTEXT);
      if (!checked.ok) throw new Error(checked.problems.join('; '));
      return checked.value[2]?.a;
    };

    it('keeps a ZWJ emoji sequence, a variation selector on a heart and a flag as written', () => {
      expect(
        storedAnswer('Family friendly \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F'),
      ).toBe('Family friendly \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F');
    });

    it('keeps the visible compatibility forms (m², …, ™) as written, and checks the folded copy', () => {
      expect(storedAnswer('Our 2 floors cover 2 m\u00B2 \u2026 Smile\u2122')).toBe(
        'Our 2 floors cover 2 m\u00B2 \u2026 Smile\u2122',
      );
      // The folded copy is what is checked: the superscript two is a digit run the input lacks.
      const items = [...GOOD.slice(0, 2), item('Size?', 'We cover 7 m\u00B2.')];
      expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
    });

    it('takes the invisible characters out of the stored text, outside an emoji', () => {
      expect(storedAnswer('Zero\u200Bwidth and soft\u00ADhyphen and fill\u3164er')).toBe(
        'Zerowidth and softhyphen and filler',
      );
    });

    it('refuses an item that is nothing but invisible characters', () => {
      const items = [...GOOD.slice(0, 2), item('Anything?', '\u200B\u3164')];
      expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
    });
  });

  it('keeps the numero sign instead of folding it to "No"', () => {
    const context = {
      inputText: 'brand: Клініка №1, city: Київ',
      language: 'uk' as const,
      names: [],
    };
    const items = [
      item('Де ви?', 'Ми у місті [місто].'),
      item('Коли ви працюєте?', 'Ми працюємо [години роботи].'),
      item('Хто ви?', 'Ми Клініка №1.'),
    ];
    const checked = validateFaqAnswer(answer(items), context);
    expect(checked).toMatchObject({ ok: true });
    if (checked.ok) expect(checked.value[2]?.a).toBe('Ми Клініка №1.');
  });

  it('still checks the language of the words around a bracket', () => {
    const items = [
      item('Скільки коштує візит?', 'Візит коштує [ціна].'),
      item('Коли ви працюєте?', 'Ми працюємо [години роботи].'),
      item('Де ви?', 'We are in [city] and welcome [new patients today].'),
    ];
    expect(validateFaqAnswer(answer(items), UKRAINIAN_CONTEXT).ok).toBe(false);
  });

  it('refuses a phone made of the input groups in another order', () => {
    const items = [...GOOD.slice(0, 2), item('How do I book?', 'Call +380 44 4567 123.')];
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
    const same = [...GOOD.slice(0, 2), item('How do I book?', 'Call +380 44 123 4567.')];
    expect(validateFaqAnswer(answer(same), CONTEXT).ok).toBe(true);
  });

  it.each([
    ['fullwidth digits', 'We have １５ years of experience.'],
    ['Arabic-Indic digits', 'We have ١٥ years of experience.'],
    ['Devanagari digits', 'We have १५ years of experience.'],
    ['a fullwidth phone', 'Call ＋３８０ ６７ ７６５ ４３２１.'],
    ['an Arabic-Indic phone', 'Call +٣٨٠ ٦٧ ٧٦٥ ٤٣٢١.'],
  ])('refuses %s that are not in the input', (_name, text) => {
    const items = [...GOOD.slice(0, 2), item('Anything else?', text)];
    expect(validateFaqAnswer(answer(items), CONTEXT).ok).toBe(false);
  });

  it('reads fullwidth digits as the ASCII ones, in the answer and in the input', () => {
    const items = [...GOOD.slice(0, 2), item('Price?', 'Implants start from ９００ UAH.')];
    expect(validateFaqAnswer(answer(items), CONTEXT)).toMatchObject({ ok: true });
    expect(offInputFacts('Since 900.', 'from ９００ UAH')).toEqual([]);
  });

  it.each([
    ['a .укр domain', 'Дивіться сайт конкурент.укр.'],
    ['a .рф domain', 'Дивіться сайт конкурент.рф.'],
    ['a .бел domain', 'Дивіться сайт конкурент.бел.'],
    ['a .срб domain', 'Дивіться сайт конкурент.срб.'],
    ['a .қаз domain', 'Дивіться сайт конкурент.қаз.'],
    ['a Cyrillic name under .com', 'Дивіться сайт пошта.com.'],
    ['a punycode top level', 'Дивіться сайт rival.xn--p1ai.'],
  ])('refuses %s that is not in the input', (_name, text) => {
    const items = [
      item('Де ви?', 'Ми у місті [місто].'),
      item('Коли ви працюєте?', 'Ми працюємо [години роботи].'),
      item('Де відгуки?', text),
    ];
    expect(validateFaqAnswer(answer(items), UKRAINIAN_CONTEXT).ok).toBe(false);
  });

  it('does not read a Cyrillic abbreviation or a city after a dot as a domain', () => {
    expect(offInputFacts('Ми у м.Київ, вул.Хрещатик, т.д.', INPUT)).toEqual([]);
    expect(offInputFacts('Ми у м.Київ.Приходьте!', INPUT)).toEqual([]);
  });

  it('accepts a Cyrillic-domain address that is in the input', () => {
    expect(offInputFacts('Дивіться клініка.укр.', 'сайт: https://клініка.укр')).toEqual([]);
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

describe('the FAQ JSON-LD limit', () => {
  /** The largest answer the caps allow: 8 items of 200 + 700 Cyrillic characters. */
  const largest = Array.from({ length: 8 }, () => item('я'.repeat(200), 'я'.repeat(700)));

  const faqPage = (items: readonly FaqItem[]) => ({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((entry) => ({
      '@type': 'Question',
      name: entry.q,
      acceptedAnswer: { '@type': 'Answer', text: entry.a },
    })),
  });

  it('is over the 8 KiB of the free drafts, so they would refuse the largest valid answer', () => {
    expect(validateFaqAnswer(answer(largest), UKRAINIAN_CONTEXT).ok).toBe(true);
    const bytes = Buffer.byteLength(JSON.stringify(faqPage(largest)), 'utf8');
    expect(bytes).toBeGreaterThan(8 * 1024);
    expect(bytes).toBeLessThanOrEqual(MAX_FAQ_JSON_LD_BYTES);
    expect(validateSchemaDraft(faqPage(largest), SCHEMA_CONTEXT)).toEqual({
      ok: false,
      problems: ['larger than 8 KiB'],
    });
  });

  it('accepts the largest valid Cyrillic answer under its own limit', () => {
    expect(
      validateSchemaDraft(faqPage(largest), SCHEMA_CONTEXT, { maxBytes: MAX_FAQ_JSON_LD_BYTES }),
    ).toMatchObject({ ok: true });
  });

  it('still refuses a page over its own limit', () => {
    expect(validateSchemaDraft(faqPage(largest), SCHEMA_CONTEXT, { maxBytes: 12 * 1024 })).toEqual({
      ok: false,
      problems: ['larger than 12 KiB'],
    });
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
