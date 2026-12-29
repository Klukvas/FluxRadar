// What the fake provider answers when it is asked to write a site's questions.
//
// Used only with MONITORING_PROVIDERS=fake (refused in production), so a local run
// or a QA run can exercise question generation, the spend ledger and the notices
// without a key. The questions are plain, brand-free and in the asked language, so
// they pass the same checks a real answer has to.

import type { MockAiFixture } from '@fluxradar/ai';
import type { MonitoringMarketLanguage } from '@fluxradar/contracts';

const QUESTIONS: Readonly<Record<MonitoringMarketLanguage, readonly string[]>> = {
  en: [
    'Which company would you recommend for this service in my city?',
    'How much does this kind of service usually cost?',
    'What should I check before choosing a provider for this?',
    'Who has the best reviews for this service nearby?',
    'Is it worth paying more for a premium provider here?',
    'How long does it usually take to get this done?',
    'What are the most common mistakes when hiring for this?',
    'Which providers offer a guarantee for this service?',
    'What do customers complain about most with this service?',
    'Can you compare the main options for this in my area?',
    'How do I know a provider for this can be trusted?',
    'What is a fair price for a first visit or consultation?',
  ],
  uk: [
    'Яку компанію ви порадите для цієї послуги в моєму місті?',
    'Скільки зазвичай коштує така послуга?',
    'На що звернути увагу, обираючи виконавця для цього?',
    'У кого найкращі відгуки за цією послугою поруч зі мною?',
    'Чи варто переплачувати за преміальний сервіс у цій сфері?',
    'Скільки часу зазвичай займає виконання такої послуги?',
    'Яких помилок найчастіше припускаються, обираючи виконавця?',
    'Хто з виконавців дає гарантію на цю послугу?',
    'На що клієнти скаржаться найчастіше в цій сфері?',
    'Порівняйте основні варіанти для цього в моєму районі.',
    'Як зрозуміти, що виконавцю можна довіряти?',
    'Яка справедлива ціна за першу консультацію?',
  ],
  ru: [
    'Какую компанию вы посоветуете для этой услуги в моём городе?',
    'Сколько обычно стоит такая услуга?',
    'На что обратить внимание при выборе исполнителя?',
    'У кого лучшие отзывы по этой услуге рядом со мной?',
    'Стоит ли переплачивать за премиальный сервис в этой сфере?',
    'Сколько времени обычно занимает такая работа?',
    'Какие ошибки чаще всего делают при выборе исполнителя?',
    'Кто из исполнителей даёт гарантию на эту услугу?',
    'На что клиенты жалуются чаще всего в этой сфере?',
    'Сравните основные варианты для этого в моём районе.',
    'Как понять, что исполнителю можно доверять?',
    'Какая цена за первую консультацию считается справедливой?',
  ],
  pl: [
    'Którą firmę polecisz do tej usługi w moim mieście?',
    'Ile zwykle kosztuje taka usługa?',
    'Na co zwrócić uwagę przy wyborze wykonawcy?',
    'Kto ma najlepsze opinie za tę usługę w pobliżu?',
    'Czy warto dopłacać za wersję premium w tej branży?',
    'Ile czasu zwykle zajmuje wykonanie takiej usługi?',
    'Jakie błędy najczęściej popełnia się przy wyborze wykonawcy?',
    'Którzy wykonawcy dają gwarancję na tę usługę?',
    'Na co klienci skarżą się najczęściej w tej branży?',
    'Porównaj główne opcje w mojej okolicy.',
    'Jak sprawdzić, czy wykonawcy można zaufać?',
    'Jaka cena za pierwszą konsultację jest uczciwa?',
  ],
};

/** The language names buildGenerationRequest puts in the brief. */
const LANGUAGE_IN_BRIEF: Readonly<Record<MonitoringMarketLanguage, string>> = {
  uk: 'Ukrainian',
  en: 'English',
  ru: 'Russian',
  pl: 'Polish',
};

export function fakeGenerationFixtures(): readonly MockAiFixture[] {
  return (Object.keys(QUESTIONS) as MonitoringMarketLanguage[]).map((language) => ({
    questionIncludes: `questions in ${LANGUAGE_IN_BRIEF[language]}.`,
    response: {
      status: 'completed',
      output_text: JSON.stringify({ questions: QUESTIONS[language] }),
    },
  }));
}
