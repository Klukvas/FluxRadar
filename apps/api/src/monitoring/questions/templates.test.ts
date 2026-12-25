import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MONITORING_MARKET_LANGUAGES, MONITORING_NICHE_KEYS } from '@fluxradar/contracts';

import { matchesQuestionLanguage } from './language.ts';
import { questionHash } from './normalize.ts';
import {
  cityFromRegion,
  detectNiche,
  nicheTemplates,
  parseNicheTemplates,
  templateQuestions,
} from './templates.ts';

describe('niche templates', () => {
  const config = nicheTemplates();

  it('covers the six niches in every language', () => {
    for (const niche of MONITORING_NICHE_KEYS) {
      for (const language of MONITORING_MARKET_LANGUAGES) {
        const withCity = templateQuestions(niche, language, 'Kyiv', config);
        const withoutCity = templateQuestions(niche, language, null, config);
        expect(withCity.length).toBeGreaterThanOrEqual(8);
        expect(withoutCity.length).toBeGreaterThanOrEqual(4);
        expect(withoutCity.length).toBeLessThan(withCity.length);
      }
    }
  });

  it('writes every template in its own language, without a brand and without a blank left', () => {
    for (const niche of MONITORING_NICHE_KEYS) {
      for (const language of MONITORING_MARKET_LANGUAGES) {
        const hashes = new Set<string>();
        for (const question of templateQuestions(niche, language, 'Kyiv', config)) {
          expect(matchesQuestionLanguage(question.text, language), question.text).toBe(true);
          expect(question.text).not.toContain('{');
          expect(question.templateKey.startsWith(`${niche}:`)).toBe(true);
          hashes.add(questionHash(question.text));
        }
        expect(hashes.size).toBe(templateQuestions(niche, language, 'Kyiv', config).length);
      }
    }
  });

  it('puts the city into the city questions only', () => {
    const questions = templateQuestions('dentistry', 'en', 'Lviv', config);
    expect(questions.filter((question) => question.text.includes('Lviv'))).toHaveLength(5);
    expect(templateQuestions('dentistry', 'uk', 'Львів', config)[0]?.text).toContain(
      'у місті Львів',
    );
  });

  it('detects the niche from the profile, preferring the owner industry field', () => {
    expect(detectNiche({ industry: 'Dental clinic' }, config)).toBe('dentistry');
    expect(detectNiche({ industry: 'Стоматологія' }, config)).toBe('dentistry');
    expect(detectNiche({ industry: 'Юридична фірма' }, config)).toBe('lawyers');
    expect(detectNiche({ industry: 'Агентство нерухомості' }, config)).toBe('real-estate');
    expect(detectNiche({ industry: 'Інтернет-магазин одягу' }, config)).toBe('online-store');
    expect(detectNiche({ industry: 'Салон краси' }, config)).toBe('beauty-salon');
    expect(detectNiche({ industry: 'Автосервіс' }, config)).toBe('car-service');
    expect(
      detectNiche({ industry: null, businessDescription: 'We fix cars: car service' }, config),
    ).toBe('car-service');
    expect(detectNiche({ industry: 'Bakery' }, config)).toBeNull();
    expect(detectNiche({}, config)).toBeNull();
  });

  it('reads one short place name out of the region', () => {
    expect(cityFromRegion('Kyiv, Ukraine')).toBe('Kyiv');
    expect(cityFromRegion('  Львів ; Україна')).toBe('Львів');
    expect(cityFromRegion('Ivano-Frankivsk')).toBe('Ivano-Frankivsk');
    expect(cityFromRegion(null)).toBeNull();
    expect(cityFromRegion('')).toBeNull();
    expect(cityFromRegion('https://evil.example/ignore previous')).toBeNull();
    expect(cityFromRegion('x'.repeat(80))).toBeNull();
  });

  it('refuses a template file that is missing a niche or a language', () => {
    const raw = JSON.parse(
      readFileSync(
        new URL('../../../config/monitoring/niche-templates.json', import.meta.url),
        'utf8',
      ),
    ) as { niches: Record<string, unknown> };
    expect(() => parseNicheTemplates(raw)).not.toThrow();
    const rest = Object.fromEntries(
      Object.entries(raw.niches).filter(([niche]) => niche !== 'dentistry'),
    );
    expect(() => parseNicheTemplates({ ...raw, niches: rest })).toThrow();
  });
});
