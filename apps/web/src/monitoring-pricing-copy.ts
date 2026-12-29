// The monitoring pricing block, in each interface language. No money is written here:
// every price, limit and count comes from the offer the server sends.

import type { Language } from './i18n';
import type { SubscriptionBillingPeriod } from './monitoring/subscription-api';
import type { MonitoringTierOffer } from './use-monitoring-offers';

export interface MonitoringPricingCopy {
  readonly heading: string;
  readonly lead: string;
  readonly periodLabel: string;
  readonly periodNames: Readonly<Record<SubscriptionBillingPeriod, string>>;
  readonly periodUnit: Readonly<Record<SubscriptionBillingPeriod, string>>;
  readonly monthlyEquivalent: (amount: string) => string;
  readonly twoMonthsFree: string;
  readonly sites: (count: number) => string;
  readonly questions: (count: number) => string;
  readonly weekly: (count: number) => string;
  readonly monthlyRotation: (count: number) => string;
  readonly claude: (count: number) => string;
  readonly competitors: (count: number) => string;
  readonly scan: (plan: MonitoringTierOffer['scanPlan']) => string;
  readonly report: Readonly<Record<MonitoringTierOffer['report'], string>>;
  readonly extraSite: (amount: string, period: SubscriptionBillingPeriod) => string;
  readonly choose: (tier: string) => string;
  readonly currencyNote: string;
  readonly termsTitle: string;
  readonly renews: string;
  readonly refundMonthly: string;
  readonly refundAnnual: string;
  readonly upgrade: string;
  readonly downgrade: string;
  readonly cancel: string;
  readonly snapshot: string;
  readonly snapshotLink: string;
  readonly termsLink: string;
  readonly howItWorks: string;
}

export const monitoringPricingCopy: Readonly<Record<Language, MonitoringPricingCopy>> = {
  en: {
    heading: 'AI visibility monitoring',
    lead: 'Why ChatGPT does not recommend your business, and what to fix.',
    periodLabel: 'Billing period',
    periodNames: { month: 'Monthly', year: 'Yearly' },
    periodUnit: { month: 'per month', year: 'per year' },
    monthlyEquivalent: (amount) => `about ${amount} per month`,
    twoMonthsFree: '2 months free',
    sites: (count) => `Sites: ${count}`,
    questions: (count) => `Tracked questions: ${count}`,
    weekly: (count) =>
      `Every week: ChatGPT and Perplexity with web search, Gemini from model knowledge with no search. Questions each week: ${count}`,
    monthlyRotation: (count) => `Every month: the remaining questions (${count})`,
    claude: (count) => `Every month: Claude with web search, priority questions: ${count}`,
    competitors: (count) => `Competitors per site: up to ${count}`,
    scan: (plan) =>
      `A monthly ${plan} scan of each site, with its own limit of AI assistant requests`,
    report: {
      none: 'No PDF report',
      pdf: 'Monthly PDF report',
      'branded-pdf': 'Monthly PDF report with your branding',
    },
    extraSite: (amount, period) =>
      `Extra site: ${amount} per ${period === 'month' ? 'month' : 'year'}`,
    choose: (tier) => `Choose ${tier}`,
    currencyNote:
      'Prices are set in USD. Your bank or the payment page may show the amount in your currency.',
    termsTitle: 'Payment terms',
    renews: 'The subscription renews automatically until you cancel.',
    refundMonthly:
      'Monthly plans: a full refund within 14 days of the first payment, on your first subscription only.',
    refundAnnual:
      'Yearly plans: on request, a pro-rata refund for the unused part of the year; the subscription ends when the refund is made.',
    upgrade: 'A bigger plan starts at once and you pay the prorated difference.',
    downgrade:
      'A smaller plan starts from the next billing period. Sites and questions over its limits are paused, not deleted.',
    cancel: 'Cancel any time: you keep access until the end of the paid period.',
    snapshot:
      'Before subscribing you can take one free visibility snapshot: 10 questions to ChatGPT and Perplexity, not saved into monitoring.',
    snapshotLink: 'Get a free snapshot',
    termsLink: 'Terms of paid services',
    howItWorks: 'How monitoring works',
  },
  uk: {
    heading: 'Моніторинг видимості в ШІ',
    lead: 'Чому ChatGPT не рекомендує ваш бізнес і що виправити.',
    periodLabel: 'Період оплати',
    periodNames: { month: 'Помісячна оплата', year: 'Річна оплата' },
    periodUnit: { month: 'на місяць', year: 'на рік' },
    monthlyEquivalent: (amount) => `це приблизно ${amount} на місяць`,
    twoMonthsFree: '2 місяці безкоштовно',
    sites: (count) => `Сайтів: ${count}`,
    questions: (count) => `Запитань у моніторингу: ${count}`,
    weekly: (count) =>
      `Щотижня: ChatGPT і Perplexity з пошуком в інтернеті, Gemini зі знань моделі без пошуку. Запитань щотижня: ${count}`,
    monthlyRotation: (count) => `Щомісяця: решта запитань (${count})`,
    claude: (count) => `Щомісяця: Claude з пошуком в інтернеті, пріоритетних запитань: ${count}`,
    competitors: (count) => `Конкурентів на сайт: до ${count}`,
    scan: (plan) =>
      `Щомісяця перевірка ${plan} кожного сайту з власним лімітом запитів до ШІ-асистентів`,
    report: {
      none: 'Без PDF-звіту',
      pdf: 'Щомісячний PDF-звіт',
      'branded-pdf': 'Щомісячний PDF-звіт з вашим брендингом',
    },
    extraSite: (amount, period) =>
      `Додатковий сайт: ${amount} ${period === 'month' ? 'на місяць' : 'на рік'}`,
    choose: (tier) => `Обрати ${tier}`,
    currencyNote:
      'Ціни встановлені в доларах США. Банк або сторінка оплати можуть показати суму у вашій валюті.',
    termsTitle: 'Умови оплати',
    renews: 'Підписка поновлюється автоматично, доки ви її не скасуєте.',
    refundMonthly:
      'Місячні тарифи: повне повернення протягом 14 днів після першої оплати, лише для першої підписки.',
    refundAnnual:
      'Річні тарифи: на ваш запит — пропорційне повернення за невикористану частину року; підписка завершується, щойно кошти повернуто.',
    upgrade: 'Більший тариф починається одразу, а різницю за решту періоду ви доплачуєте.',
    downgrade:
      'Менший тариф починається з наступного періоду. Сайти й запитання понад його ліміти ставляться на паузу, а не видаляються.',
    cancel: 'Скасувати можна будь-коли: доступ зберігається до кінця оплаченого періоду.',
    snapshot:
      'До підписки можна отримати один безкоштовний зріз видимості: 10 запитань до ChatGPT і Perplexity, без збереження в моніторинг.',
    snapshotLink: 'Отримати безкоштовний зріз',
    termsLink: 'Умови платних послуг',
    howItWorks: 'Як працює моніторинг',
  },
  ru: {
    heading: 'Мониторинг видимости в ИИ',
    lead: 'Почему ChatGPT не рекомендует ваш бизнес и что исправить.',
    periodLabel: 'Период оплаты',
    periodNames: { month: 'Помесячная оплата', year: 'Годовая оплата' },
    periodUnit: { month: 'в месяц', year: 'в год' },
    monthlyEquivalent: (amount) => `это примерно ${amount} в месяц`,
    twoMonthsFree: '2 месяца бесплатно',
    sites: (count) => `Сайтов: ${count}`,
    questions: (count) => `Вопросов в мониторинге: ${count}`,
    weekly: (count) =>
      `Каждую неделю: ChatGPT и Perplexity с поиском в интернете, Gemini из знаний модели без поиска. Вопросов еженедельно: ${count}`,
    monthlyRotation: (count) => `Каждый месяц: остальные вопросы (${count})`,
    claude: (count) =>
      `Каждый месяц: Claude с поиском в интернете, приоритетных вопросов: ${count}`,
    competitors: (count) => `Конкурентов на сайт: до ${count}`,
    scan: (plan) =>
      `Каждый месяц проверка ${plan} каждого сайта со своим лимитом запросов к ИИ-ассистентам`,
    report: {
      none: 'Без PDF-отчёта',
      pdf: 'Ежемесячный PDF-отчёт',
      'branded-pdf': 'Ежемесячный PDF-отчёт с вашим брендингом',
    },
    extraSite: (amount, period) =>
      `Дополнительный сайт: ${amount} ${period === 'month' ? 'в месяц' : 'в год'}`,
    choose: (tier) => `Выбрать ${tier}`,
    currencyNote:
      'Цены установлены в долларах США. Банк или страница оплаты могут показать сумму в вашей валюте.',
    termsTitle: 'Условия оплаты',
    renews: 'Подписка продлевается автоматически, пока вы её не отмените.',
    refundMonthly:
      'Месячные тарифы: полный возврат в течение 14 дней после первой оплаты, только для первой подписки.',
    refundAnnual:
      'Годовые тарифы: по запросу — пропорциональный возврат за неиспользованную часть года; подписка заканчивается, как только деньги возвращены.',
    upgrade: 'Больший тариф начинается сразу, а разницу за остаток периода вы доплачиваете.',
    downgrade:
      'Меньший тариф начинается со следующего периода. Сайты и вопросы сверх его лимитов ставятся на паузу, а не удаляются.',
    cancel: 'Отменить можно в любой момент: доступ сохраняется до конца оплаченного периода.',
    snapshot:
      'До подписки можно получить один бесплатный срез видимости: 10 вопросов к ChatGPT и Perplexity, без сохранения в мониторинг.',
    snapshotLink: 'Получить бесплатный срез',
    termsLink: 'Условия платных услуг',
    howItWorks: 'Как работает мониторинг',
  },
};
