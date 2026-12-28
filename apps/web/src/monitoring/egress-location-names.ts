// The egress location a response time was measured from, in the interface's language.
//
// The API sends the label the health run recorded, in English. The API's
// monitoring-alert-email-location.ts holds the same table for emails and messages; its test
// keeps the two together.

import type { Language } from '../i18n';

export const EGRESS_LOCATION_NAMES: Readonly<Record<string, Readonly<Record<Language, string>>>> = {
  'Ukraine, Kyiv': { en: 'Ukraine, Kyiv', uk: 'Україна, Київ', ru: 'Украина, Киев' },
  'United States, Mesa (Arizona)': {
    en: 'United States, Mesa (Arizona)',
    uk: 'США, Меса (Аризона)',
    ru: 'США, Меса (Аризона)',
  },
  'United Kingdom, London': {
    en: 'United Kingdom, London',
    uk: 'Велика Британія, Лондон',
    ru: 'Великобритания, Лондон',
  },
  'Canada, Montreal': {
    en: 'Canada, Montreal',
    uk: 'Канада, Монреаль',
    ru: 'Канада, Монреаль',
  },
  'FluxRadar server': {
    en: 'the FluxRadar server',
    uk: 'сервер FluxRadar',
    ru: 'сервер FluxRadar',
  },
  'local fixture': {
    en: 'a local fixture',
    uk: 'локальна тестова копія',
    ru: 'локальная тестовая копия',
  },
};
