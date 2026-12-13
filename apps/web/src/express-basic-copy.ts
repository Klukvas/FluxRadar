// The words of the Basic dialog a visitor opens from the pricing cards.

import type { Language } from './i18n';

export interface ExpressBasicCopy {
  readonly title: string;
  readonly lead: (price: string) => string;
  readonly close: string;
  readonly loadingOffer: string;
  readonly knownUnavailable: string;
  readonly openScanForm: string;
  readonly unavailable: string;
  readonly createAccount: string;
  readonly siteLabel: string;
  readonly sitePlaceholder: string;
  readonly invalidSite: string;
  readonly emailLabel: string;
  readonly invalidEmail: string;
  readonly accountNote: string;
  readonly continue: string;
  readonly continuing: string;
  readonly emailTaken: string;
  readonly sendLink: string;
  readonly linkSent: string;
  readonly linkFailed: string;
  readonly signIn: string;
  readonly changeEmail: string;
  readonly businessLabel: string;
  readonly businessHint: string;
  readonly businessReading: string;
  readonly businessRequired: string;
  readonly siteChecking: string;
  readonly checkAgain: string;
  /** Word for word the button the purchase terms quote (`purchaseTermsPrefix`). */
  readonly pay: (price: string) => string;
  readonly paying: string;
  readonly rateLimited: string;
  readonly accountFailed: string;
  readonly siteFailed: string;
  readonly payFailed: string;
}

export const expressBasicCopy: Record<Language, ExpressBasicCopy> = {
  en: {
    title: 'Basic report',
    lead: (price) => `${price} for one report on one site. No subscription.`,
    close: 'Close',
    loadingOffer: 'Checking that Basic can be bought right now…',
    unavailable:
      'Basic cannot be bought from this page right now. Create an account and buy it from there.',
    knownUnavailable: 'Basic checkout is unavailable here right now.',
    openScanForm: 'Open the scan form',
    createAccount: 'Create an account',
    siteLabel: 'Your website',
    sitePlaceholder: 'yoursite.com',
    invalidSite: 'Enter a public website address, like yoursite.com.',
    emailLabel: 'Email for the report',
    invalidEmail: 'Enter a valid email address.',
    accountNote:
      'We create an account for this email so you can come back to your report. After you pay, we email you a link that signs you in.',
    continue: 'Continue',
    continuing: 'Saving…',
    emailTaken:
      'There is already an account for this email. Sign in to buy Basic from it, or get a sign-in link by email.',
    sendLink: 'Email me a sign-in link',
    linkSent: 'If the address has an account, a sign-in link is on its way. It works for one hour.',
    linkFailed: 'The link could not be sent. Try again in a minute.',
    signIn: 'Sign in',
    changeEmail: 'Use another email',
    businessLabel: 'What does your business do?',
    businessHint:
      'One or two lines about what you sell and to whom. The report checks how AI assistants describe this.',
    businessReading: 'Reading your site to fill this in…',
    businessRequired: 'Tell us in a few words what the business does.',
    siteChecking: 'Checking that our crawler can open your site…',
    checkAgain: 'Check again',
    pay: (price) => `Pay ${price} and start`,
    paying: 'Opening the payment page…',
    rateLimited: 'Too many attempts from here. Try again in an hour.',
    accountFailed: 'The account could not be created. Try again.',
    siteFailed: 'The site could not be saved. Check the address and try again.',
    payFailed: 'The payment page could not be opened. Try again.',
  },
  uk: {
    title: 'Звіт Basic',
    lead: (price) => `${price} за один звіт про один сайт. Без підписки.`,
    close: 'Закрити',
    loadingOffer: 'Перевіряємо, чи можна зараз купити Basic…',
    unavailable:
      'Зараз Basic не можна купити з цієї сторінки. Створіть акаунт і купіть його звідти.',
    knownUnavailable: 'Зараз оплатити Basic тут неможливо.',
    openScanForm: 'Відкрити форму сканування',
    createAccount: 'Створити акаунт',
    siteLabel: 'Ваш сайт',
    sitePlaceholder: 'yoursite.com',
    invalidSite: 'Введіть адресу публічного сайту, наприклад yoursite.com.',
    emailLabel: 'Email для звіту',
    invalidEmail: 'Введіть правильну адресу email.',
    accountNote:
      'Ми створимо акаунт на цей email, щоб ви могли повернутися до звіту. Після оплати надішлемо лист із посиланням для входу.',
    continue: 'Далі',
    continuing: 'Зберігаємо…',
    emailTaken:
      'На цей email уже є акаунт. Увійдіть, щоб купити Basic із нього, або отримайте посилання для входу поштою.',
    sendLink: 'Надіслати посилання для входу',
    linkSent: 'Якщо на цю адресу є акаунт, посилання для входу вже в дорозі. Воно діє одну годину.',
    linkFailed: 'Не вдалося надіслати посилання. Спробуйте ще раз за хвилину.',
    signIn: 'Увійти',
    changeEmail: 'Вказати інший email',
    businessLabel: 'Чим займається ваш бізнес?',
    businessHint:
      'Один-два рядки про те, що ви продаєте і кому. Звіт перевіряє, як вас описують AI-асистенти.',
    businessReading: 'Читаємо ваш сайт, щоб заповнити це поле…',
    businessRequired: 'Напишіть кількома словами, чим займається бізнес.',
    siteChecking: 'Перевіряємо, чи може наш краулер відкрити ваш сайт…',
    checkAgain: 'Перевірити ще раз',
    pay: (price) => `Оплатити ${price} і запустити`,
    paying: 'Відкриваємо сторінку оплати…',
    rateLimited: 'Забагато спроб звідси. Спробуйте ще раз за годину.',
    accountFailed: 'Не вдалося створити акаунт. Спробуйте ще раз.',
    siteFailed: 'Не вдалося зберегти сайт. Перевірте адресу і спробуйте ще раз.',
    payFailed: 'Не вдалося відкрити сторінку оплати. Спробуйте ще раз.',
  },
  ru: {
    title: 'Отчёт Basic',
    lead: (price) => `${price} за один отчёт об одном сайте. Без подписки.`,
    close: 'Закрыть',
    loadingOffer: 'Проверяем, можно ли сейчас купить Basic…',
    unavailable:
      'Сейчас Basic нельзя купить с этой страницы. Создайте аккаунт и купите его оттуда.',
    knownUnavailable: 'Сейчас оплатить Basic здесь невозможно.',
    openScanForm: 'Открыть форму сканирования',
    createAccount: 'Создать аккаунт',
    siteLabel: 'Ваш сайт',
    sitePlaceholder: 'yoursite.com',
    invalidSite: 'Введите адрес публичного сайта, например yoursite.com.',
    emailLabel: 'Email для отчёта',
    invalidEmail: 'Введите правильный адрес email.',
    accountNote:
      'Мы создадим аккаунт на этот email, чтобы вы могли вернуться к отчёту. После оплаты пришлём письмо со ссылкой для входа.',
    continue: 'Далее',
    continuing: 'Сохраняем…',
    emailTaken:
      'На этот email уже есть аккаунт. Войдите, чтобы купить Basic из него, или получите ссылку для входа по почте.',
    sendLink: 'Прислать ссылку для входа',
    linkSent:
      'Если на этот адрес есть аккаунт, ссылка для входа уже в пути. Она действует один час.',
    linkFailed: 'Не удалось отправить ссылку. Попробуйте ещё раз через минуту.',
    signIn: 'Войти',
    changeEmail: 'Указать другой email',
    businessLabel: 'Чем занимается ваш бизнес?',
    businessHint:
      'Одна-две строки о том, что вы продаёте и кому. Отчёт проверяет, как вас описывают AI-ассистенты.',
    businessReading: 'Читаем ваш сайт, чтобы заполнить это поле…',
    businessRequired: 'Напишите в нескольких словах, чем занимается бизнес.',
    siteChecking: 'Проверяем, может ли наш краулер открыть ваш сайт…',
    checkAgain: 'Проверить ещё раз',
    pay: (price) => `Оплатить ${price} и запустить`,
    paying: 'Открываем страницу оплаты…',
    rateLimited: 'Слишком много попыток отсюда. Попробуйте ещё раз через час.',
    accountFailed: 'Не удалось создать аккаунт. Попробуйте ещё раз.',
    siteFailed: 'Не удалось сохранить сайт. Проверьте адрес и попробуйте ещё раз.',
    payFailed: 'Не удалось открыть страницу оплаты. Попробуйте ещё раз.',
  },
};
