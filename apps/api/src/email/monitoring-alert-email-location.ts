// The egress location a response time was measured from, as the alert words name it (D7).
//
// The health run records the location as one English label. Only the labels listed here are
// ever printed, so a stored value cannot put a name or an address into a message. The web's
// egress-location-names.ts holds the same table (its parity test keeps them together).

import { EGRESS_LOCATIONS } from '../integrations/crawl-egress-locations.ts';
import type { EmailLanguage } from './monitoring-alert-email.ts';

type Names = Readonly<Record<EmailLanguage, string>>;

const RUSSIAN_NAMES: Readonly<Record<string, string>> = {
  'Ukraine, Kyiv': 'Украина, Киев',
  'United States, Mesa (Arizona)': 'США, Меса (Аризона)',
  'United Kingdom, London': 'Великобритания, Лондон',
  'Canada, Montreal': 'Канада, Монреаль',
};

const NAMES: ReadonlyMap<string, Names> = new Map([
  ...EGRESS_LOCATIONS.map(({ label }): [string, Names] => [
    label.en,
    { en: label.en, uk: label.uk, ru: RUSSIAN_NAMES[label.en] ?? label.en },
  ]),
  // The two labels the health job records when no egress location is configured.
  [
    'FluxRadar server',
    { en: 'the FluxRadar server', uk: 'сервер FluxRadar', ru: 'сервер FluxRadar' },
  ],
  [
    'local fixture',
    { en: 'a local fixture', uk: 'локальна тестова копія', ru: 'локальная тестовая копия' },
  ],
]);

/** The location in the reader's language, or null when none or an unknown one was recorded. */
export function egressLocationName(
  recorded: number | string | null,
  language: EmailLanguage,
): string | null {
  return typeof recorded === 'string' ? (NAMES.get(recorded)?.[language] ?? null) : null;
}
