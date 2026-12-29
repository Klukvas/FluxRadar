// The words of /pricing. The `monitoring*` entries and the two below them replace the
// one-time wording once the page also sells the monitoring subscription.
export const pricingPageCopy = {
  en: {
    title: 'One-time website audit pricing',
    // No longer than `title`, so that swapping it in does not add a line to the heading.
    monitoringTitle: 'Audit and monitoring pricing',
    monitoringDocumentTitle: 'Pricing: website audits and AI visibility monitoring | FluxRadar',
    monitoringDescription:
      'Compare the one-time Basic and Complete website audits and the AI visibility monitoring subscription: prices, checks, limits and reports.',
    reportsPaymentTrust:
      'Basic and Complete reports: one-time payment via Creem. Cards, Apple Pay or Google Pay where available. Your report is usually ready in a few minutes. Large sites take longer.',
    // `question` must match the one in the FAQ's `buying` section exactly. The FAQ has no
    // monitoring block, so `faqLastParagraph` takes the place of the last paragraph there.
    monitoringSubscription: {
      question: 'Is this a subscription?',
      answer: [
        'The Basic and Complete reports are not: each purchase is one scan of one website, nothing renews, and the scan starts only after the payment provider confirms the payment to our server.',
        'Monitoring is a subscription: it renews automatically until you cancel. You can cancel any time and keep access until the end of the paid period; refunds and plan changes are under “Payment terms” in the monitoring block.',
      ],
      faqLastParagraph:
        'Monitoring is a subscription: it renews automatically until you cancel. You can cancel any time and keep access until the end of the paid period; refunds and plan changes are under “Payment terms” on the Pricing page.',
    },
    link: 'Audit pricing',
  },
  uk: {
    title: 'Ціни на аудит сайту',
    monitoringTitle: 'Аудит і моніторинг',
    monitoringDocumentTitle: 'Ціни: аудит сайту та моніторинг видимості в ШІ | FluxRadar',
    monitoringDescription:
      'Порівняйте разові звіти Basic і Complete та підписку на моніторинг видимості в ШІ: ціни, перевірки, ліміти й доступ до звітів.',
    reportsPaymentTrust:
      'Звіти Basic і Complete: разова оплата через Creem. Картка, Apple Pay або Google Pay за наявності. Звіт зазвичай готовий за кілька хвилин. Великі сайти перевіряємо довше.',
    monitoringSubscription: {
      question: 'Це підписка?',
      answer: [
        'Звіти Basic і Complete — не підписка: кожна покупка — це одна перевірка одного сайту, нічого не поновлюється, а перевірка стартує лише після підтвердження оплати платіжним провайдером на нашому сервері.',
        'Моніторинг — це підписка: вона поновлюється автоматично, доки ви її не скасуєте. Скасувати можна будь-коли, а доступ зберігається до кінця оплаченого періоду; повернення коштів і зміну тарифу описано в «Умовах оплати» в блоці моніторингу.',
      ],
      faqLastParagraph:
        'Моніторинг — це підписка: вона поновлюється автоматично, доки ви її не скасуєте. Скасувати можна будь-коли, а доступ зберігається до кінця оплаченого періоду; повернення коштів і зміну тарифу описано в «Умовах оплати» на сторінці цін.',
    },
    link: 'Ціни на аудит',
  },
  ru: {
    title: 'Цены на аудит сайта',
    monitoringTitle: 'Аудит и мониторинг',
    monitoringDocumentTitle: 'Цены: аудит сайта и мониторинг видимости в ИИ | FluxRadar',
    monitoringDescription:
      'Сравните разовые отчёты Basic и Complete и подписку на мониторинг видимости в ИИ: цены, проверки, лимиты и доступ к отчётам.',
    reportsPaymentTrust:
      'Отчёты Basic и Complete: разовая оплата через Creem. Карта, Apple Pay или Google Pay при наличии. Отчёт обычно готов за несколько минут. Проверка больших сайтов занимает больше времени.',
    monitoringSubscription: {
      question: 'Это подписка?',
      answer: [
        'Отчёты Basic и Complete подпиской не являются: каждая покупка даёт одну проверку одного сайта, ничего не продлевается, а проверка стартует только после подтверждения оплаты платёжным провайдером на нашем сервере.',
        'Мониторинг оформляется подпиской: она продлевается автоматически, пока вы её не отмените. Отменить можно в любой момент, а доступ сохраняется до конца оплаченного периода; возвраты и смена тарифа описаны в «Условиях оплаты» в блоке мониторинга.',
      ],
      faqLastParagraph:
        'Мониторинг оформляется подпиской: она продлевается автоматически, пока вы её не отмените. Отменить можно в любой момент, а доступ сохраняется до конца оплаченного периода; возвраты и смена тарифа описаны в «Условиях оплаты» на странице цен.',
    },
    link: 'Цены на аудит',
  },
};
