// The one-sentence method statement: under the cabinet's dashboard heading, and at the
// top of the methodology block.

import type { Language } from '../i18n';

export interface MethodNoteCopy {
  readonly statement: string;
  readonly link: string;
}

export const methodNoteCopy: Readonly<Record<Language, MethodNoteCopy>> = {
  en: {
    statement:
      'We ask your questions through the official APIs of AI assistants with web search, without personalisation, from the EU. We show the trend and the share of mentions, not an exact copy of what a particular person sees.',
    link: 'How we measure',
  },
  uk: {
    statement:
      'Ми ставимо ваші запитання через офіційні API асистентів ШІ з пошуком в інтернеті, без персоналізації, з ЄС. Ми показуємо тренд і частку згадок, а не точну копію того, що бачить конкретна людина.',
    link: 'Як ми вимірюємо',
  },
  ru: {
    statement:
      'Мы задаём ваши вопросы через официальные API ИИ-ассистентов с поиском в интернете, без персонализации, из ЕС. Мы показываем тренд и долю упоминаний, а не точную копию того, что видит конкретный человек.',
    link: 'Как мы измеряем',
  },
};
