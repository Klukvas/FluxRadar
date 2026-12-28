// @vitest-environment node
//
// Every price a visitor sees comes from the server's offer. These checks keep the monitoring
// copy complete in three languages and free of written-in amounts.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { methodNoteCopy } from './monitoring/method-note-copy';
import { visibilitySnapshotCopy } from './monitoring/visibility-snapshot-copy';
import { monitoringLandingCopy } from './monitoring-landing-copy';
import { monitoringMethodologyCopy } from './monitoring-methodology-copy';
import { monitoringPricingCopy } from './monitoring-pricing-copy';

const COPY_FILES = [
  './monitoring-pricing-copy.ts',
  './monitoring-landing-copy.ts',
  './monitoring-methodology-copy.ts',
  './monitoring/visibility-snapshot-copy.ts',
  './monitoring/method-note-copy.ts',
];

/** Every path in a catalogue, so a missing or extra key in one language shows by name. */
function shapeOf(value: unknown, path = ''): readonly string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => shapeOf(item, `${path}[${index}]`));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => shapeOf(item, `${path}.${key}`));
  }
  return [`${path}:${typeof value}`];
}

describe('monitoring copy', () => {
  it.each(
    Object.entries({
      monitoringPricingCopy,
      monitoringLandingCopy,
      monitoringMethodologyCopy,
      visibilitySnapshotCopy,
      methodNoteCopy,
    }),
  )('%s has the same keys in every language', (_name, catalogue) => {
    const english = [...shapeOf(catalogue.en)].sort();
    expect([...shapeOf(catalogue.uk)].sort()).toEqual(english);
    expect([...shapeOf(catalogue.ru)].sort()).toEqual(english);
  });

  // A template's `${...}` is not a dollar sign.
  const sources = COPY_FILES.map((file) => ({
    file,
    text: readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('${', '{'),
  }));
  const CURRENCY = String.raw`(?:\$|USD|₴|грн|zł|PLN)`;
  const BESIDE_CURRENCY = new RegExp(
    String.raw`\d[\s\u00a0]?${CURRENCY}|${CURRENCY}[\s\u00a0]?\d`,
    'u',
  );
  const TIER_PRICE = String.raw`(?<![\d.,])(?:29|79|249|15|290|790|2490|150)(?![\d.,])`;
  const PRICE_CONTEXT = String.raw`(?:per month|per year|/mo\b|на місяць|на рік|в месяц|в год)`;
  const PRICED = new RegExp(String.raw`${TIER_PRICE}[\s\u00a0]*${PRICE_CONTEXT}`, 'iu');

  it.each(sources)('writes no amount next to a currency in $file', ({ text }) => {
    expect(BESIDE_CURRENCY.exec(text)?.[0]).toBeUndefined();
  });

  it.each(sources)('writes no tier price as a price in $file', ({ text }) => {
    expect(PRICED.exec(text)?.[0]).toBeUndefined();
  });

  // There is no trial period: the free snapshot is one check, not a taste of the plan.
  it.each(sources)('offers no trial in $file', ({ text }) => {
    expect(/trial|пробн|випробувальн/iu.exec(text)?.[0]).toBeUndefined();
  });

  it('catches the amounts it is meant to catch', () => {
    expect(BESIDE_CURRENCY.test('from $29')).toBe(true);
    expect(BESIDE_CURRENCY.test('1220 грн')).toBe(true);
    expect(PRICED.test('79 per month')).toBe(true);
    expect(PRICED.test('10 questions per month')).toBe(false);
  });
});
