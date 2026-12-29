// What the fake provider answers when it is asked for a FAQ draft.
//
// Used only with MONITORING_PROVIDERS=fake, so a local or QA run exercises FAQ drafts, the
// slots and the spend ledger without a key. The answers hold no number, contact or address:
// every missing fact is a placeholder, so they pass the same validator a real answer has to.

import { mockRoutingProvider, type AiProvider, type MockAiFixture } from '@fluxradar/ai';
import type { MonitoringMarketLanguage } from '@fluxradar/contracts';

import type { FaqItem } from './validate.ts';

const ANSWERS: Readonly<Record<MonitoringMarketLanguage, readonly FaqItem[]>> = {
  en: [
    {
      q: 'What services do you offer?',
      a: 'We offer [list of services]. Ask us about the one you need and we will explain how it works.',
    },
    {
      q: 'How much does a visit cost?',
      a: 'Prices start at [price]. The final cost depends on what you need, and we tell you before we start.',
    },
    {
      q: 'How can I book an appointment?',
      a: 'Call us at [phone] or write to [email]. We are open [opening hours].',
    },
  ],
  uk: [
    {
      q: 'Які послуги ви надаєте?',
      a: 'Ми надаємо [перелік послуг]. Запитайте про потрібну послугу, і ми пояснимо, як усе відбувається.',
    },
    {
      q: 'Скільки коштує візит?',
      a: 'Ціни починаються від [ціна]. Остаточна вартість залежить від того, що вам потрібно, і ми повідомимо її заздалегідь.',
    },
    {
      q: 'Як записатися на прийом?',
      a: 'Зателефонуйте нам за номером [телефон] або напишіть на [email]. Ми працюємо [години роботи].',
    },
  ],
  ru: [
    {
      q: 'Какие услуги вы предоставляете?',
      a: 'Мы предоставляем [перечень услуг]. Спросите о нужной услуге, и мы объясним, как всё проходит.',
    },
    {
      q: 'Сколько стоит визит?',
      a: 'Цены начинаются от [цена]. Итоговая стоимость зависит от того, что вам нужно, и мы сообщим её заранее.',
    },
    {
      q: 'Как записаться на приём?',
      a: 'Позвоните нам по номеру [телефон] или напишите на [email]. Мы работаем [часы работы].',
    },
  ],
  pl: [
    {
      q: 'Jakie usługi oferujecie?',
      a: 'Oferujemy [lista usług]. Zapytaj o usługę, której potrzebujesz, a wyjaśnimy, jak przebiega.',
    },
    {
      q: 'Ile kosztuje wizyta?',
      a: 'Ceny zaczynają się od [cena]. Ostateczny koszt zależy od tego, czego potrzebujesz, i podamy go wcześniej.',
    },
    {
      q: 'Jak umówić wizytę?',
      a: 'Zadzwoń pod numer [telefon] lub napisz na [email]. Pracujemy [godziny otwarcia].',
    },
  ],
};

/** The language names buildFaqDraftRequest puts in the question. */
const LANGUAGE_IN_REQUEST: Readonly<Record<MonitoringMarketLanguage, string>> = {
  uk: 'Ukrainian',
  en: 'English',
  ru: 'Russian',
  pl: 'Polish',
};

export function fakeFaqDraftAnswer(language: MonitoringMarketLanguage): readonly FaqItem[] {
  return ANSWERS[language];
}

export function fakeDraftFixtures(): readonly MockAiFixture[] {
  return (Object.keys(ANSWERS) as MonitoringMarketLanguage[]).map((language) => ({
    questionIncludes: `FAQ items in ${LANGUAGE_IN_REQUEST[language]} for`,
    response: {
      status: 'completed',
      output_text: JSON.stringify({ items: ANSWERS[language] }),
    },
  }));
}

/** The fake FAQ provider, answering as the configured draft model so the price table knows it. */
export function fakeDraftProvider(modelId: string): AiProvider {
  return mockRoutingProvider(fakeDraftFixtures(), ['openai'], { modelIds: { openai: modelId } });
}
