// Ready-made questions for the six niches, from config/monitoring/niche-templates.json.
//
// The file is data: a wording change is a data-only diff. It is validated here
// and read once per process. A template names no brand and no site, so using
// one sends nothing to any provider; the only blank is the city, and a template
// that needs one is skipped for a site that has none.

import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  MONITORING_MARKET_LANGUAGES,
  MONITORING_NICHE_KEYS,
  type MonitoringMarketLanguage,
  type MonitoringNicheKey,
} from '@fluxradar/contracts';

const CITY_PLACEHOLDER = '{city}';
const MAX_CITY_LENGTH = 60;
const TEMPLATE_FILE = new URL('../../../config/monitoring/niche-templates.json', import.meta.url);

const templateSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9]*$/),
  text: z.string().min(8).max(200),
});

const nicheSchema = z.strictObject({
  labels: z.record(z.enum(MONITORING_MARKET_LANGUAGES), z.string().min(1)),
  keywords: z.array(z.string().min(2)).min(1),
  questions: z.strictObject({
    en: z.array(templateSchema).min(1),
    uk: z.array(templateSchema).min(1),
    ru: z.array(templateSchema).min(1),
    pl: z.array(templateSchema).min(1),
  }),
});

const templatesFileSchema = z.strictObject({
  version: z.literal(1),
  niches: z.record(z.enum(MONITORING_NICHE_KEYS), nicheSchema),
});

export type NicheTemplatesConfig = z.infer<typeof templatesFileSchema>;

export function parseNicheTemplates(raw: unknown): NicheTemplatesConfig {
  return templatesFileSchema.parse(raw);
}

let cached: NicheTemplatesConfig | null = null;

/** The template file, read and validated once per process. A bad file fails loudly. */
export function nicheTemplates(): NicheTemplatesConfig {
  cached ??= parseNicheTemplates(JSON.parse(readFileSync(TEMPLATE_FILE, 'utf8')));
  return cached;
}

/** The profile text that says what the business is: any of it may name the niche. */
export interface NicheEvidence {
  readonly industry?: string | null;
  readonly businessDescription?: string | null;
  readonly offerings?: string | null;
}

/**
 * The niche a profile describes, or null. Keyword hits are counted per niche and
 * the niche with the most wins; a tie goes to the first in the fixed order, so
 * the same profile always reads the same way. The industry field is the owner's
 * own word for it, so it counts double.
 */
export function detectNiche(
  evidence: NicheEvidence,
  config: NicheTemplatesConfig = nicheTemplates(),
): MonitoringNicheKey | null {
  const industry = (evidence.industry ?? '').toLowerCase();
  const rest = `${evidence.businessDescription ?? ''} ${evidence.offerings ?? ''}`.toLowerCase();
  let best: { niche: MonitoringNicheKey; hits: number } | null = null;
  for (const niche of MONITORING_NICHE_KEYS) {
    const hits = config.niches[niche].keywords.reduce((total, keyword) => {
      const needle = keyword.toLowerCase();
      return total + (industry.includes(needle) ? 2 : 0) + (rest.includes(needle) ? 1 : 0);
    }, 0);
    if (hits > 0 && (best === null || hits > best.hits)) best = { niche, hits };
  }
  return best?.niche ?? null;
}

/** The place a profile names, as one short phrase: "Kyiv, Ukraine" reads as "Kyiv". */
export function cityFromRegion(region: string | null | undefined): string | null {
  const first = (region ?? '').split(/[,;/]/u)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  if (first === '' || first.length > MAX_CITY_LENGTH) return null;
  // The place is put into a question: it must be a name, not a sentence or a link.
  return /^[\p{L}\p{N}][\p{L}\p{N} .'’-]*$/u.test(first) ? first : null;
}

export interface TemplateQuestion {
  readonly templateKey: string;
  readonly text: string;
}

/**
 * The niche's questions in one language, in the order they are listed, with the
 * city filled in. Without a city, the templates that need one are left out.
 */
export function templateQuestions(
  niche: MonitoringNicheKey,
  language: MonitoringMarketLanguage,
  city: string | null,
  config: NicheTemplatesConfig = nicheTemplates(),
): readonly TemplateQuestion[] {
  const templates = config.niches[niche].questions[language];
  return templates.flatMap((template) => {
    const needsCity = template.text.includes(CITY_PLACEHOLDER);
    if (needsCity && city === null) return [];
    return [
      {
        templateKey: `${niche}:${template.key}`,
        text: needsCity ? template.text.replaceAll(CITY_PLACEHOLDER, city ?? '') : template.text,
      },
    ];
  });
}

export function nicheLabel(niche: MonitoringNicheKey, language: MonitoringMarketLanguage): string {
  return nicheTemplates().niches[niche].labels[language];
}
