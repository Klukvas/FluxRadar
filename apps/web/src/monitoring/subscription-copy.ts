// The words of the subscription screen and its downgrade dialog, in every
// interface language.

import type { Language } from '../i18n';
import type {
  SubscriptionBillingPeriod,
  SubscriptionStatus,
  SubscriptionTier,
} from './subscription-api';

export interface SubscriptionCopy {
  readonly windowTitle: string;
  readonly intro: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly genericError: string;
  /** The server sent a link that is not a Creem page: nothing is opened. */
  readonly unsafeLink: string;
  readonly errors: Readonly<Record<string, string>>;
  readonly unavailable: string;
  readonly plansTitle: string;
  readonly periodLabel: string;
  readonly periodNames: Readonly<Record<SubscriptionBillingPeriod, string>>;
  readonly price: (amount: string, period: SubscriptionBillingPeriod) => string;
  readonly tierLimits: (limits: { sites: number; questions: number; weekly: number }) => string;
  readonly choosePlan: string;
  readonly chosenPlan: string;
  readonly termsTitle: string;
  readonly terms: (amount: string, period: SubscriptionBillingPeriod) => string;
  readonly cancelTerms: string;
  readonly refundTerms: string;
  readonly currencyNote: string;
  readonly expressConsent: string;
  readonly subscribe: string;
  readonly openCheckoutTitle: string;
  readonly openCheckoutBody: (tier: string, period: string) => string;
  readonly continuePayment: string;
  readonly abandonCheckout: string;
  readonly returnedNotice: string;
  readonly currentTitle: string;
  readonly planLine: (tier: SubscriptionTier, period: string) => string;
  readonly statusNames: Readonly<Record<SubscriptionStatus, string>>;
  readonly renewsOn: (date: string, period: SubscriptionBillingPeriod) => string;
  readonly limitsLine: (limits: { sites: number; questions: number }) => string;
  readonly scheduledCancelTitle: string;
  readonly scheduledCancelBody: (date: string) => string;
  readonly resume: string;
  readonly pastDueTitle: string;
  readonly pastDueBody: (date: string) => string;
  readonly pausedBody: string;
  readonly canceledBody: string;
  readonly pendingChange: (tier: string, date: string) => string;
  readonly changeLocked: string;
  readonly changePlanTitle: string;
  readonly changePlanHint: string;
  readonly changePlanAction: string;
  readonly noOtherPlan: string;
  readonly newPlanLabel: string;
  readonly cancelPendingChange: string;
  readonly extraSitesTitle: string;
  readonly extraSitesHint: (monthly: string, yearly: string) => string;
  readonly extraSitesLabel: string;
  readonly extraSitesApply: string;
  readonly extraSitesPending: (units: number) => string;
  readonly cancelAction: string;
  readonly cancelConfirm: (date: string) => string;
  readonly confirmCancel: string;
  readonly keepSubscription: string;
  readonly portalAction: string;
  readonly portalNote: string;
  readonly refundTitle: string;
  readonly refundAutomatic: string;
  readonly refundRequestBody: string;
  readonly refundAnnualBody: string;
  readonly refundAction: string;
  readonly refundConfirm: (automatic: boolean) => string;
  readonly confirmRefund: string;
  readonly refundRequested: string;
  readonly keepDialog: {
    readonly title: string;
    readonly body: (tier: string, limits: { sites: number; questions: number }) => string;
    readonly sitesHeading: string;
    readonly questionsHeading: string;
    readonly counter: (chosen: number, max: number) => string;
    readonly confirm: string;
    readonly cancel: string;
    readonly loading: string;
  };
}

const EN: SubscriptionCopy = {
  windowTitle: 'Subscription',
  intro:
    'Monitoring checks your sites on a schedule and asks the AI assistants about them every week. Pick the plan that fits.',
  loading: 'Loading your subscription…',
  loadFailed: 'Your subscription could not be loaded.',
  retry: 'Try again',
  genericError: 'Something went wrong. Nothing was charged for this step; try again in a moment.',
  unsafeLink:
    'The payment page link did not look right, so it was not opened. Nothing was charged; try again in a moment.',
  errors: {
    SUBSCRIPTION_NOT_AVAILABLE: 'Subscriptions are not available right now. Try again later.',
    SUBSCRIPTION_EXISTS: 'You already have a subscription.',
    CHECKOUT_OPEN: 'A payment is already open. Continue it or cancel it first.',
    PLAN_CHANGE_LOCKED:
      'The plan change is already on its way and cannot be changed before the period ends.',
    PLAN_CHANGE_UNAVAILABLE: 'The plan cannot be changed right now.',
    SAME_PLAN: 'That is already your plan.',
    RESUME_FIRST: 'Resume the subscription first, then change the plan.',
    TERMS_OUTDATED: 'The terms were updated. Reload the page and review them.',
    SUBSCRIPTION_NOT_CANCELLABLE: 'This subscription cannot be cancelled here.',
    SUBSCRIPTION_NOT_RESUMABLE: 'This subscription cannot be resumed.',
    BASE_PLAN_REQUIRED: 'Extra sites need an active Agency plan.',
    ADDON_UNREADABLE: 'Extra sites cannot be changed right now. Try again later.',
    REFUND_NOT_AVAILABLE: 'A refund is not available for this subscription.',
    REFUND_ALREADY_REQUESTED: 'A refund has already been requested.',
    VALIDATION_ERROR: 'Please check your choice and try again.',
    RATE_LIMITED: 'Too many attempts. Wait a minute and try again.',
  },
  unavailable: 'Subscriptions are not open for purchase yet.',
  plansTitle: 'Plans',
  periodLabel: 'Billing period',
  periodNames: { month: 'Monthly', year: 'Yearly' },
  price: (amount, period) => `${amount} per ${period === 'month' ? 'month' : 'year'}`,
  tierLimits: ({ sites, questions, weekly }) =>
    `${sites} ${sites === 1 ? 'site' : 'sites'}, ${questions} questions, ${weekly} asked every week`,
  choosePlan: 'Choose',
  chosenPlan: 'Chosen',
  termsTitle: 'Before you pay',
  terms: (amount, period) =>
    `You pay ${amount} every ${period === 'month' ? 'month' : 'year'}. The subscription renews automatically for the same period until you cancel.`,
  cancelTerms:
    'Cancel any time on this page. You keep access until the end of the period you paid for.',
  refundTerms:
    'Monthly plans: a full refund within 14 days of the first payment. Yearly plans: a refund for the unused time on request.',
  currencyNote: 'Prices are in US dollars. Your bank may show the amount in your local currency.',
  expressConsent:
    'I want monitoring to start right away. I understand that once it has started, a right to withdraw from the purchase that my local law may give me no longer applies.',
  subscribe: 'Continue to payment',
  openCheckoutTitle: 'A payment is waiting',
  openCheckoutBody: (tier, period) =>
    `You started a ${tier} ${period} subscription and have not finished paying.`,
  continuePayment: 'Continue to payment',
  abandonCheckout: 'Cancel this payment',
  returnedNotice:
    'Thank you. We are waiting for the payment to be confirmed, which usually takes under a minute.',
  currentTitle: 'Your subscription',
  planLine: (tier, period) => `${tier}, ${period}`,
  statusNames: {
    incomplete: 'Waiting for payment',
    active: 'Active',
    past_due: 'Payment problem',
    scheduled_cancel: 'Ends at the end of the period',
    canceled: 'Cancelled',
    paused: 'Paused',
  },
  renewsOn: (date, period) =>
    `Renews automatically on ${date}, then every ${period === 'month' ? 'month' : 'year'}.`,
  limitsLine: ({ sites, questions }) =>
    `Up to ${sites} ${sites === 1 ? 'site' : 'sites'} and ${questions} questions.`,
  scheduledCancelTitle: 'Cancelled, still active',
  scheduledCancelBody: (date) =>
    `The subscription will not renew. Monitoring keeps working until ${date}, and then stops. You can resume it before then.`,
  resume: 'Resume subscription',
  pastDueTitle: 'The last payment did not go through',
  pastDueBody: (date) =>
    `Weekly checks continue until ${date}. If the payment is not fixed by then, your sites are paused. Nothing is deleted. Update your payment method to fix it.`,
  pausedBody:
    'The subscription is paused and monitoring has stopped. Your sites and history are kept.',
  canceledBody: 'The subscription has ended. Your sites and history are kept for a while.',
  pendingChange: (tier, date) => `Switches to ${tier} on ${date}.`,
  changeLocked:
    'The change is already scheduled with the payment provider and cannot be altered now.',
  changePlanTitle: 'Change plan',
  changePlanHint:
    'A bigger plan starts right away and you pay the difference for the rest of the period. A smaller plan starts when the current period ends.',
  changePlanAction: 'Change plan',
  noOtherPlan: 'No other plan is open for purchase.',
  newPlanLabel: 'New plan',
  cancelPendingChange: 'Keep the current plan',
  extraSitesTitle: 'Extra sites',
  extraSitesHint: (monthly, yearly) =>
    `Add sites to the Agency plan: ${monthly} per site per month or ${yearly} per site per year, matching your plan.`,
  extraSitesLabel: 'Extra sites in total',
  extraSitesApply: 'Update extra sites',
  extraSitesPending: (units) => `Changes to ${units} extra at the end of the period.`,
  cancelAction: 'Cancel subscription',
  cancelConfirm: (date) =>
    `Cancel the subscription? It will not renew, and monitoring keeps working until ${date}.`,
  confirmCancel: 'Yes, cancel',
  keepSubscription: 'Keep it',
  portalAction: 'Payment method and invoices',
  portalNote: 'Opens the payment provider page where you can update your card and see invoices.',
  refundTitle: 'Refund',
  refundAutomatic:
    'You are inside the 14 days after your first payment. You can get it back in full; the subscription then ends at once.',
  refundRequestBody: 'You can ask for a full refund of this period.',
  refundAnnualBody:
    'For a yearly plan we refund the unused time. Send the request and we will handle it by hand.',
  refundAction: 'Request a refund',
  refundConfirm: (automatic) =>
    automatic
      ? 'Refund the payment in full? The subscription ends at once and monitoring stops.'
      : 'Send the refund request? We will review it and refund the unused time by hand.',
  confirmRefund: 'Yes, refund',
  refundRequested: 'Your refund request is received.',
  keepDialog: {
    title: 'Choose what stays active',
    body: (tier, { sites, questions }) =>
      `${tier} allows ${sites} ${sites === 1 ? 'site' : 'sites'} and ${questions} questions. Pick what stays on. The rest is paused, not deleted.`,
    sitesHeading: 'Sites',
    questionsHeading: 'Questions',
    counter: (chosen, max) => `${chosen} of ${max} chosen`,
    confirm: 'Schedule the change',
    cancel: 'Back',
    loading: 'Loading your sites and questions…',
  },
};

const UK: SubscriptionCopy = {
  windowTitle: 'Підписка',
  intro:
    'Моніторинг перевіряє ваші сайти за розкладом і щотижня ставить про них запитання ШІ-асистентам. Оберіть відповідний тариф.',
  loading: 'Завантажуємо вашу підписку…',
  loadFailed: 'Не вдалося завантажити вашу підписку.',
  retry: 'Спробувати ще раз',
  genericError: 'Щось пішло не так. За цей крок нічого не списано, спробуйте за мить.',
  unsafeLink:
    'Посилання на сторінку оплати виглядало неправильно, тому його не відкрито. Нічого не списано, спробуйте за мить.',
  errors: {
    SUBSCRIPTION_NOT_AVAILABLE: 'Підписки зараз недоступні. Спробуйте пізніше.',
    SUBSCRIPTION_EXISTS: 'У вас уже є підписка.',
    CHECKOUT_OPEN: 'Оплата вже відкрита. Спершу завершіть її або скасуйте.',
    PLAN_CHANGE_LOCKED:
      'Зміна тарифу вже передана платіжній системі, її не можна змінити до кінця періоду.',
    PLAN_CHANGE_UNAVAILABLE: 'Тариф зараз не можна змінити.',
    SAME_PLAN: 'Це вже ваш тариф.',
    RESUME_FIRST: 'Спершу поновіть підписку, потім змінюйте тариф.',
    TERMS_OUTDATED: 'Умови оновилися. Перезавантажте сторінку та ознайомтеся з ними.',
    SUBSCRIPTION_NOT_CANCELLABLE: 'Цю підписку не можна скасувати тут.',
    SUBSCRIPTION_NOT_RESUMABLE: 'Цю підписку не можна поновити.',
    BASE_PLAN_REQUIRED: 'Додаткові сайти потребують активного тарифу Agency.',
    ADDON_UNREADABLE: 'Додаткові сайти зараз не можна змінити. Спробуйте пізніше.',
    REFUND_NOT_AVAILABLE: 'Повернення коштів для цієї підписки недоступне.',
    REFUND_ALREADY_REQUESTED: 'Запит на повернення коштів уже подано.',
    VALIDATION_ERROR: 'Перевірте свій вибір і спробуйте ще раз.',
    RATE_LIMITED: 'Забагато спроб. Зачекайте хвилину й спробуйте знову.',
  },
  unavailable: 'Підписки ще не відкриті для купівлі.',
  plansTitle: 'Тарифи',
  periodLabel: 'Період оплати',
  periodNames: { month: 'Щомісяця', year: 'Щороку' },
  price: (amount, period) => `${amount} за ${period === 'month' ? 'місяць' : 'рік'}`,
  tierLimits: ({ sites, questions, weekly }) =>
    `Сайтів: ${sites}, запитань: ${questions}, щотижня ставимо ${weekly}`,
  choosePlan: 'Обрати',
  chosenPlan: 'Обрано',
  termsTitle: 'Перед оплатою',
  terms: (amount, period) =>
    `Ви платите ${amount} ${period === 'month' ? 'щомісяця' : 'щороку'}. Підписка поновлюється автоматично на той самий період, доки ви її не скасуєте.`,
  cancelTerms:
    'Скасувати можна будь-коли на цій сторінці. Доступ зберігається до кінця оплаченого періоду.',
  refundTerms:
    'Місячні тарифи: повне повернення протягом 14 днів після першої оплати. Річні тарифи: повернення за невикористаний час на ваш запит.',
  currencyNote: 'Ціни вказано в доларах США. Ваш банк може показати суму у вашій місцевій валюті.',
  expressConsent:
    'Я хочу, щоб моніторинг почався одразу. Я розумію, що після початку послуги право відмовитися від покупки, яке може надавати мені місцевий закон, більше не діє.',
  subscribe: 'Перейти до оплати',
  openCheckoutTitle: 'Оплата очікує',
  openCheckoutBody: (tier, period) =>
    `Ви почали оформлення підписки ${tier} (${period}), але не завершили оплату.`,
  continuePayment: 'Перейти до оплати',
  abandonCheckout: 'Скасувати цю оплату',
  returnedNotice: 'Дякуємо. Чекаємо на підтвердження оплати, зазвичай це займає менше хвилини.',
  currentTitle: 'Ваша підписка',
  planLine: (tier, period) => `${tier}, ${period}`,
  statusNames: {
    incomplete: 'Очікує оплати',
    active: 'Активна',
    past_due: 'Проблема з оплатою',
    scheduled_cancel: 'Завершиться наприкінці періоду',
    canceled: 'Скасована',
    paused: 'Призупинена',
  },
  renewsOn: (date, period) =>
    `Автоматичне поновлення ${date}, далі ${period === 'month' ? 'щомісяця' : 'щороку'}.`,
  limitsLine: ({ sites, questions }) => `До ${sites} сайтів і ${questions} запитань.`,
  scheduledCancelTitle: 'Скасована, ще діє',
  scheduledCancelBody: (date) =>
    `Підписка не поновиться. Моніторинг працює до ${date}, потім зупиниться. До цього часу підписку можна поновити.`,
  resume: 'Поновити підписку',
  pastDueTitle: 'Останній платіж не пройшов',
  pastDueBody: (date) =>
    `Щотижневі перевірки тривають до ${date}. Якщо платіж не буде виправлено, сайти призупиняться. Нічого не видаляється. Оновіть спосіб оплати, щоб виправити.`,
  pausedBody: 'Підписку призупинено, моніторинг зупинено. Ваші сайти та історія збережені.',
  canceledBody: 'Підписку завершено. Ваші сайти та історія ще деякий час зберігаються.',
  pendingChange: (tier, date) => `Перехід на ${tier} ${date}.`,
  changeLocked: 'Зміна вже передана платіжній системі, тож її не можна змінити.',
  changePlanTitle: 'Змінити тариф',
  changePlanHint:
    'Більший тариф починається одразу, а різницю ви доплачуєте за решту періоду. Менший тариф починається, коли закінчиться поточний період.',
  changePlanAction: 'Змінити тариф',
  noOtherPlan: 'Інших тарифів для купівлі немає.',
  newPlanLabel: 'Новий тариф',
  cancelPendingChange: 'Залишити поточний тариф',
  extraSitesTitle: 'Додаткові сайти',
  extraSitesHint: (monthly, yearly) =>
    `Додайте сайти до тарифу Agency: ${monthly} за сайт на місяць або ${yearly} за сайт на рік, залежно від вашого тарифу.`,
  extraSitesLabel: 'Усього додаткових сайтів',
  extraSitesApply: 'Оновити додаткові сайти',
  extraSitesPending: (units) => `Зміниться на ${units} додаткових наприкінці періоду.`,
  cancelAction: 'Скасувати підписку',
  cancelConfirm: (date) =>
    `Скасувати підписку? Вона не поновиться, а моніторинг працюватиме до ${date}.`,
  confirmCancel: 'Так, скасувати',
  keepSubscription: 'Залишити',
  portalAction: 'Спосіб оплати та рахунки',
  portalNote:
    'Відкриває сторінку платіжної системи, де можна оновити картку та переглянути рахунки.',
  refundTitle: 'Повернення коштів',
  refundAutomatic:
    'Минуло менше 14 днів після першої оплати. Ви можете повернути її повністю, підписка тоді одразу завершиться.',
  refundRequestBody: 'Ви можете попросити повне повернення за цей період.',
  refundAnnualBody:
    'Для річного тарифу ми повертаємо кошти за невикористаний час. Надішліть запит, ми опрацюємо його вручну.',
  refundAction: 'Запросити повернення',
  refundConfirm: (automatic) =>
    automatic
      ? 'Повернути платіж повністю? Підписка одразу завершиться, моніторинг зупиниться.'
      : 'Надіслати запит на повернення? Ми розглянемо його та вручну повернемо кошти за невикористаний час.',
  confirmRefund: 'Так, повернути',
  refundRequested: 'Запит на повернення коштів отримано.',
  keepDialog: {
    title: 'Оберіть, що залишається активним',
    body: (tier, { sites, questions }) =>
      `Тариф ${tier} дозволяє сайтів: ${sites}, запитань: ${questions}. Оберіть, що залишити. Решта буде призупинена, а не видалена.`,
    sitesHeading: 'Сайти',
    questionsHeading: 'Запитання',
    counter: (chosen, max) => `Обрано ${chosen} з ${max}`,
    confirm: 'Запланувати зміну',
    cancel: 'Назад',
    loading: 'Завантажуємо ваші сайти та запитання…',
  },
};

const RU: SubscriptionCopy = {
  windowTitle: 'Подписка',
  intro:
    'Мониторинг проверяет ваши сайты по расписанию и каждую неделю задаёт о них вопросы ИИ-ассистентам. Выберите подходящий тариф.',
  loading: 'Загружаем вашу подписку…',
  loadFailed: 'Не удалось загрузить вашу подписку.',
  retry: 'Попробовать ещё раз',
  genericError: 'Что-то пошло не так. За этот шаг ничего не списано, попробуйте через минуту.',
  unsafeLink:
    'Ссылка на страницу оплаты выглядела неправильно, поэтому её не открыли. Ничего не списано, попробуйте через минуту.',
  errors: {
    SUBSCRIPTION_NOT_AVAILABLE: 'Подписки сейчас недоступны. Попробуйте позже.',
    SUBSCRIPTION_EXISTS: 'У вас уже есть подписка.',
    CHECKOUT_OPEN: 'Оплата уже открыта. Сначала завершите её или отмените.',
    PLAN_CHANGE_LOCKED:
      'Смена тарифа уже передана платёжной системе, её нельзя изменить до конца периода.',
    PLAN_CHANGE_UNAVAILABLE: 'Тариф сейчас нельзя изменить.',
    SAME_PLAN: 'Это уже ваш тариф.',
    RESUME_FIRST: 'Сначала возобновите подписку, затем меняйте тариф.',
    TERMS_OUTDATED: 'Условия обновились. Перезагрузите страницу и ознакомьтесь с ними.',
    SUBSCRIPTION_NOT_CANCELLABLE: 'Эту подписку нельзя отменить здесь.',
    SUBSCRIPTION_NOT_RESUMABLE: 'Эту подписку нельзя возобновить.',
    BASE_PLAN_REQUIRED: 'Дополнительные сайты требуют активного тарифа Agency.',
    ADDON_UNREADABLE: 'Дополнительные сайты сейчас нельзя изменить. Попробуйте позже.',
    REFUND_NOT_AVAILABLE: 'Возврат средств для этой подписки недоступен.',
    REFUND_ALREADY_REQUESTED: 'Запрос на возврат уже подан.',
    VALIDATION_ERROR: 'Проверьте свой выбор и попробуйте ещё раз.',
    RATE_LIMITED: 'Слишком много попыток. Подождите минуту и попробуйте снова.',
  },
  unavailable: 'Подписки пока не открыты для покупки.',
  plansTitle: 'Тарифы',
  periodLabel: 'Период оплаты',
  periodNames: { month: 'Ежемесячно', year: 'Ежегодно' },
  price: (amount, period) => `${amount} за ${period === 'month' ? 'месяц' : 'год'}`,
  tierLimits: ({ sites, questions, weekly }) =>
    `Сайтов: ${sites}, вопросов: ${questions}, каждую неделю задаём ${weekly}`,
  choosePlan: 'Выбрать',
  chosenPlan: 'Выбрано',
  termsTitle: 'Перед оплатой',
  terms: (amount, period) =>
    `Вы платите ${amount} ${period === 'month' ? 'каждый месяц' : 'каждый год'}. Подписка продлевается автоматически на тот же период, пока вы её не отмените.`,
  cancelTerms:
    'Отменить можно в любой момент на этой странице. Доступ сохраняется до конца оплаченного периода.',
  refundTerms:
    'Месячные тарифы: полный возврат в течение 14 дней после первой оплаты. Годовые тарифы: возврат за неиспользованное время по запросу.',
  currencyNote:
    'Цены указаны в долларах США. Ваш банк может показать сумму в вашей местной валюте.',
  expressConsent:
    'Я хочу, чтобы мониторинг начался сразу. Я понимаю, что после начала услуги право отказаться от покупки, которое может давать мне местный закон, больше не действует.',
  subscribe: 'Перейти к оплате',
  openCheckoutTitle: 'Оплата ожидает',
  openCheckoutBody: (tier, period) =>
    `Вы начали оформление подписки ${tier} (${period}), но не завершили оплату.`,
  continuePayment: 'Перейти к оплате',
  abandonCheckout: 'Отменить эту оплату',
  returnedNotice: 'Спасибо. Ждём подтверждения оплаты, обычно это занимает меньше минуты.',
  currentTitle: 'Ваша подписка',
  planLine: (tier, period) => `${tier}, ${period}`,
  statusNames: {
    incomplete: 'Ожидает оплаты',
    active: 'Активна',
    past_due: 'Проблема с оплатой',
    scheduled_cancel: 'Завершится в конце периода',
    canceled: 'Отменена',
    paused: 'Приостановлена',
  },
  renewsOn: (date, period) =>
    `Автоматическое продление ${date}, затем ${period === 'month' ? 'каждый месяц' : 'каждый год'}.`,
  limitsLine: ({ sites, questions }) => `До ${sites} сайтов и ${questions} вопросов.`,
  scheduledCancelTitle: 'Отменена, ещё действует',
  scheduledCancelBody: (date) =>
    `Подписка не продлится. Мониторинг работает до ${date}, затем остановится. До этого момента подписку можно возобновить.`,
  resume: 'Возобновить подписку',
  pastDueTitle: 'Последний платёж не прошёл',
  pastDueBody: (date) =>
    `Еженедельные проверки продолжаются до ${date}. Если платёж не будет исправлен, сайты приостановятся. Ничего не удаляется. Обновите способ оплаты, чтобы исправить.`,
  pausedBody: 'Подписка приостановлена, мониторинг остановлен. Ваши сайты и история сохранены.',
  canceledBody: 'Подписка завершена. Ваши сайты и история ещё некоторое время хранятся.',
  pendingChange: (tier, date) => `Переход на ${tier} ${date}.`,
  changeLocked: 'Смена уже передана платёжной системе, поэтому её нельзя изменить.',
  changePlanTitle: 'Сменить тариф',
  changePlanHint:
    'Больший тариф начинается сразу, а разницу вы доплачиваете за остаток периода. Меньший тариф начинается, когда закончится текущий период.',
  changePlanAction: 'Сменить тариф',
  noOtherPlan: 'Других тарифов для покупки нет.',
  newPlanLabel: 'Новый тариф',
  cancelPendingChange: 'Оставить текущий тариф',
  extraSitesTitle: 'Дополнительные сайты',
  extraSitesHint: (monthly, yearly) =>
    `Добавьте сайты к тарифу Agency: ${monthly} за сайт в месяц или ${yearly} за сайт в год, в зависимости от вашего тарифа.`,
  extraSitesLabel: 'Всего дополнительных сайтов',
  extraSitesApply: 'Обновить дополнительные сайты',
  extraSitesPending: (units) => `Изменится на ${units} дополнительных в конце периода.`,
  cancelAction: 'Отменить подписку',
  cancelConfirm: (date) =>
    `Отменить подписку? Она не продлится, а мониторинг будет работать до ${date}.`,
  confirmCancel: 'Да, отменить',
  keepSubscription: 'Оставить',
  portalAction: 'Способ оплаты и счета',
  portalNote: 'Открывает страницу платёжной системы, где можно обновить карту и посмотреть счета.',
  refundTitle: 'Возврат средств',
  refundAutomatic:
    'С первой оплаты прошло меньше 14 дней. Вы можете вернуть её полностью, подписка тогда сразу завершится.',
  refundRequestBody: 'Вы можете попросить полный возврат за этот период.',
  refundAnnualBody:
    'Для годового тарифа мы возвращаем деньги за неиспользованное время. Отправьте запрос, мы обработаем его вручную.',
  refundAction: 'Запросить возврат',
  refundConfirm: (automatic) =>
    automatic
      ? 'Вернуть платёж полностью? Подписка сразу завершится, мониторинг остановится.'
      : 'Отправить запрос на возврат? Мы рассмотрим его и вручную вернём деньги за неиспользованное время.',
  confirmRefund: 'Да, вернуть',
  refundRequested: 'Запрос на возврат получен.',
  keepDialog: {
    title: 'Выберите, что останется активным',
    body: (tier, { sites, questions }) =>
      `Тариф ${tier} допускает сайтов: ${sites}, вопросов: ${questions}. Выберите, что оставить. Остальное будет приостановлено, а не удалено.`,
    sitesHeading: 'Сайты',
    questionsHeading: 'Вопросы',
    counter: (chosen, max) => `Выбрано ${chosen} из ${max}`,
    confirm: 'Запланировать смену',
    cancel: 'Назад',
    loading: 'Загружаем ваши сайты и вопросы…',
  },
};

export const subscriptionCopy: Readonly<Record<Language, SubscriptionCopy>> = {
  en: EN,
  uk: UK,
  ru: RU,
};
