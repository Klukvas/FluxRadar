import { describe, expect, it } from 'vitest';

import {
  approximateAmount,
  approximateParts,
  estimateDateSuffix,
  formatRateDate,
  hasTwoMonthsFree,
  listPrice,
  listPriceInText,
  monthlyEquivalentCents,
} from './monitoring-price-format';

describe('approximate prices', () => {
  it('rounds hryvnias to tens and zlotys to whole units', () => {
    expect(approximateAmount(2_900, 'uah', 42.1537, 'en')).toBe('≈\u00a0₴1,220');
    expect(approximateAmount(2_900, 'pln', 3.6214, 'en')).toBe('≈\u00a0PLN\u00a0105');
  });

  it.each(['uk', 'ru'] as const)('groups with a space and suffixes the unit in %s', (language) => {
    expect(approximateAmount(249_000, 'uah', 42.1537, language)).toBe(
      '≈\u00a0104\u00a0960\u00a0грн',
    );
    expect(approximateAmount(2_900, 'pln', 3.6214, language)).toBe('≈\u00a0105\u00a0zł');
  });

  it('leaves out a currency without a usable rate, and everything without fx', () => {
    const pln = { perUsd: 3.6214, rateDate: '2026-12-24', source: 'NBP' } as const;
    expect(approximateParts(2_900, { uah: null, pln }, 'en')).toEqual([
      '≈\u00a0PLN\u00a0105\u00a0(NBP,\u00a024\u00a0Dec\u00a02026)',
    ]);
    expect(approximateParts(2_900, { uah: null, pln: null }, 'en')).toEqual([]);
    expect(approximateParts(2_900, null, 'en')).toEqual([]);
    expect(approximateParts(2_900, undefined, 'en')).toEqual([]);
  });

  // Each currency stays in one piece; a narrow card may only break between the two.
  it('gives each currency as one unbreakable figure of its own', () => {
    const uah = { perUsd: 42.1537, rateDate: '2026-12-28', source: 'NBU' } as const;
    const pln = { perUsd: 3.6214, rateDate: '2026-12-24', source: 'NBP' } as const;
    const parts = approximateParts(2_900, { uah, pln }, 'uk');
    expect(parts).toHaveLength(2);
    for (const part of parts) {
      expect(part).not.toContain(' ');
      expect(part).not.toContain('·');
    }
  });

  it.each([
    ['en', 3_900, '$39 USD'],
    ['uk', 3_900, '$39 USD'],
    ['ru', 2_417, '$24,17 USD'],
    ['en', 249_000, '$2,490 USD'],
  ] as const)('writes a list price in %s as the one-time cards do', (language, cents, written) => {
    expect(listPrice(cents, language)).toBe(written);
  });

  it('keeps a price inside a sentence from being parted from its currency', () => {
    expect(listPriceInText(2_417, 'en')).toBe('$24.17\u00a0USD');
  });

  it('writes the rate date the way each language does, in UTC', () => {
    expect(formatRateDate('2026-12-23', 'en')).toBe('23 Dec 2026');
    expect(formatRateDate('2026-12-23', 'uk')).toBe('23.12.2026');
    expect(formatRateDate('2027-01-01', 'ru')).toBe('01.01.2027');
    expect(formatRateDate('unknown', 'en')).toBe('unknown');
  });

  it('dates the one-time estimate only when there is a date to give', () => {
    expect(estimateDateSuffix('2026-12-23', 'uk')).toBe(' (НБУ, 23.12.2026)');
    expect(estimateDateSuffix('2026-12-23', 'ru')).toBe(' (НБУ, 23.12.2026)');
    expect(estimateDateSuffix('2026-12-23', 'en')).toBe(' (NBU, 23 Dec 2026)');
    expect(estimateDateSuffix(null, 'uk')).toBe('');
  });
});

describe('yearly prices', () => {
  it('gives the monthly equivalent in whole cents', () => {
    expect(monthlyEquivalentCents(29_000)).toBe(2_417);
  });

  it('calls only ten months 2 months free', () => {
    expect(hasTwoMonthsFree({ priceMonthlyCents: 2_900, priceAnnualCents: 29_000 })).toBe(true);
    expect(hasTwoMonthsFree({ priceMonthlyCents: 2_900, priceAnnualCents: 30_000 })).toBe(false);
  });
});
