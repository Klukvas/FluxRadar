import { describe, expect, it } from 'vitest';

import {
  approximateAmount,
  approximateLine,
  estimateDateSuffix,
  formatRateDate,
  hasTwoMonthsFree,
  monthlyEquivalentCents,
} from './monitoring-price-format';

describe('approximate prices', () => {
  it('rounds hryvnias to tens and zlotys to whole units', () => {
    expect(approximateAmount(2_900, 'uah', 42.1537, 'en')).toBe('≈\u00a0₴1,220');
    expect(approximateAmount(2_900, 'pln', 3.6214, 'en')).toBe('≈\u00a0zł105');
  });

  it.each(['uk', 'ru'] as const)('groups with a space and suffixes the unit in %s', (language) => {
    expect(approximateAmount(249_000, 'uah', 42.1537, language)).toBe(
      '≈\u00a0104\u00a0960\u00a0грн',
    );
    expect(approximateAmount(2_900, 'pln', 3.6214, language)).toBe('≈\u00a0105\u00a0zł');
  });

  it('leaves out a currency without a usable rate, and everything without fx', () => {
    const pln = { perUsd: 3.6214, rateDate: '2026-12-24', source: 'NBP' } as const;
    expect(approximateLine(2_900, { uah: null, pln }, 'en')).toBe(
      '≈\u00a0zł105 (NBP, 24 Dec 2026)',
    );
    expect(approximateLine(2_900, { uah: null, pln: null }, 'en')).toBeNull();
    expect(approximateLine(2_900, null, 'en')).toBeNull();
    expect(approximateLine(2_900, undefined, 'en')).toBeNull();
  });

  it('writes the rate date the way each language does, in UTC', () => {
    expect(formatRateDate('2026-12-23', 'en')).toBe('23 Dec 2026');
    expect(formatRateDate('2026-12-23', 'uk')).toBe('23.12.2026');
    expect(formatRateDate('2027-01-01', 'ru')).toBe('01.01.2027');
    expect(formatRateDate('unknown', 'en')).toBe('unknown');
  });

  it('dates the one-time estimate only when there is a date to give', () => {
    expect(estimateDateSuffix('2026-12-23', 'uk')).toBe(' (NBU, 23.12.2026)');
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
