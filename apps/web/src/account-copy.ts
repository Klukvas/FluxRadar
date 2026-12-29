import type { Language } from './i18n';

/** The same floor `packages/contracts` enforces on every password. */
export const PASSWORD_MIN_LENGTH = 8;

export type AccountCopy = {
  readonly navLabel: string;
  readonly windowTitle: string;
  readonly heading: string;
  readonly lead: string;
  readonly email: {
    readonly heading: string;
    readonly address: string;
    readonly status: string;
    readonly verified: string;
    readonly unverified: string;
    readonly unverifiedBody: string;
    readonly deliveryUnavailable: string;
    readonly deliveryFailed: string;
    readonly resend: string;
    readonly resending: string;
    readonly resent: (email: string) => string;
  };
  readonly banner: {
    readonly body: (email: string) => string;
    readonly pending: (email: string) => string;
    readonly resend: string;
    readonly dismiss: string;
    /** The banner's own Hide, which says how long hiding lasts. */
    readonly dismissSession: string;
    /**
     * The compact version a phone shows; the full sentence stays in the DOM for
     * screen readers.
     *
     * It carries the reason, not only the ask. Clamped to one line it read
     * "Confirm your email." and nothing else, so the one fact that makes the
     * banner worth acting on — the password-reset link goes only there — was
     * invisible on exactly the screen where the banner is most in the way. Two
     * lines at 360px is the budget (narrow-screens.css clamps it), in English
     * and in Ukrainian, so these stay short.
     */
    readonly short: {
      readonly confirm: string;
      readonly deliveryUnavailable: string;
      readonly deliveryFailed: string;
    };
  };
  readonly password: {
    readonly heading: string;
    readonly lead: string;
    readonly current: string;
    readonly next: string;
    readonly confirm: string;
    readonly hint: string;
    readonly submit: string;
    readonly saving: string;
    readonly tooShort: string;
    readonly mismatch: string;
    readonly wrongCurrent: string;
    readonly changed: string;
  };
  readonly purchases: {
    readonly heading: string;
    readonly lead: string;
    readonly empty: string;
    readonly date: string;
    readonly site: string;
    readonly plan: string;
    readonly amount: string;
    readonly status: string;
    readonly report: string;
    readonly open: string;
    readonly accessUntil: (date: string) => string;
    readonly statuses: Readonly<Record<string, string>>;
    readonly loadFailed: string;
    readonly retry: string;
  };
  readonly emails: {
    readonly heading: string;
    readonly lead: (email: string) => string;
    readonly items: readonly string[];
  };
  readonly deletion: {
    readonly heading: string;
    readonly body: string;
    readonly provider: string;
    readonly confirmLabel: (email: string) => string;
    readonly submit: string;
    readonly deleting: string;
    readonly deleted: string;
    /** Shown when the monitoring subscription could not be cancelled, so nothing was deleted. */
    readonly hasSubscription: string;
    /** Shown when an unfinished checkout refuses the deletion: finish it, or wait until it expires. */
    readonly hasOpenCheckout: string;
    /** Shown beside the delete button while monitoring is offered: deleting ends a subscription at once. */
    readonly subscriptionNotice: string;
    /** The link in a refusal that is about the subscription, to the screen where it is dealt with. */
    readonly openSubscription: string;
    readonly dismiss: string;
  };
};

export const accountCopy: Record<Language, AccountCopy> = {
  en: {
    navLabel: 'Account',
    windowTitle: 'FluxRadar — Account',
    heading: 'Your account',
    lead: 'Your email, password, purchases and the emails FluxRadar sends you.',
    email: {
      heading: 'Email',
      address: 'Address',
      status: 'Status',
      verified: 'Confirmed',
      unverified: 'Not confirmed',
      unverifiedBody: 'Confirm your address so password and security emails reach you.',
      deliveryUnavailable:
        'Email is not configured in this workspace yet, so no confirmation link was sent.',
      deliveryFailed: 'The confirmation email could not be delivered. Try again later.',
      resend: 'Send the confirmation email again',
      resending: 'Sending…',
      resent: (email) =>
        `A confirmation request for ${email} was accepted. The link is valid for 24 hours if delivery is available.`,
    },
    banner: {
      // The reason, not just the ask: the link that resets a forgotten password
      // goes to this address and nowhere else, so an address with a typo in it
      // is one nothing can reach. Payments are not a reason any more — Creem
      // mails the receipt, and Purchases shows the rest.
      body: (email) =>
        `Confirm your email: we sent a link to ${email}. The link that resets a forgotten password goes only there — confirming is how we know the address works.`,
      pending: (email) =>
        `Confirm your email at ${email}. The link that resets a forgotten password goes only there. Check your inbox or ask for a new link.`,
      resend: 'Send again',
      dismiss: 'Hide',
      // Says what it does: sessionStorage, so it comes back on the next visit.
      dismissSession: 'Hide until my next visit',
      short: {
        confirm: 'Confirm your email — the link that resets a forgotten password goes only there.',
        deliveryUnavailable: 'No confirmation email was sent: email is not set up here yet.',
        deliveryFailed: 'The confirmation email did not arrive. Try sending it again.',
      },
    },
    password: {
      heading: 'Password',
      lead: 'Changing the password signs you out on every other device.',
      current: 'Current password',
      next: 'New password',
      confirm: 'Repeat the new password',
      hint: `At least ${PASSWORD_MIN_LENGTH} characters.`,
      submit: 'Change password',
      saving: 'Saving…',
      tooShort: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
      mismatch: 'The two new passwords are different.',
      wrongCurrent: 'The current password is not correct.',
      changed: 'Password changed. Other devices were signed out.',
    },
    purchases: {
      heading: 'Purchases',
      lead: 'Every report you paid for. The free homepage check is not a purchase and is not listed.',
      empty: 'No purchases yet.',
      date: 'Date',
      site: 'Site',
      plan: 'Plan',
      amount: 'Amount',
      status: 'Payment',
      report: 'Report',
      open: 'Open',
      accessUntil: (date) => `New scans until ${date}`,
      statuses: { paid: 'Paid', Refunded: 'Refunded', Disputed: 'Disputed' },
      loadFailed: 'Purchases could not be loaded. Try again in a moment.',
      retry: 'Try again',
    },
    emails: {
      heading: 'Emails we send',
      lead: (email) =>
        `FluxRadar writes to ${email} about your account only — payments and refunds appear in Purchases, and a scan's own progress stays in the app:`,
      items: [
        'the link that confirms this address',
        'the password-reset link you ask for',
        'the sign-in link you ask for',
        'a sign-in link to each report you buy',
      ],
    },
    deletion: {
      heading: 'Delete account',
      body: 'Deleting the account removes your sites, every report and export, your purchase history in FluxRadar, connected Google and Bing accounts, your report branding and every session. It cannot be undone.',
      provider:
        'The payment provider keeps its own order records and receipts, as the law requires.',
      confirmLabel: (email) => `Type ${email} to confirm`,
      submit: 'Delete my account',
      deleting: 'Deleting…',
      deleted: 'Your account and its data were deleted.',
      hasSubscription:
        'Your monitoring subscription could not be cancelled right now, so nothing was deleted. Try again in a moment.',
      hasOpenCheckout:
        'You have an unfinished checkout, so nothing was deleted. Finish it or wait for it to expire (up to 24 hours), then delete the account.',
      subscriptionNotice:
        'If you have a monitoring subscription, it is cancelled immediately when the account is deleted. The time you already paid for is lost and is not refunded.',
      openSubscription: 'Open subscription',
      dismiss: 'Close',
    },
  },
  uk: {
    navLabel: 'Акаунт',
    windowTitle: 'FluxRadar — Акаунт',
    heading: 'Ваш акаунт',
    lead: 'Ваш email, пароль, покупки та листи, які надсилає FluxRadar.',
    email: {
      heading: 'Email',
      address: 'Адреса',
      status: 'Статус',
      verified: 'Підтверджено',
      unverified: 'Не підтверджено',
      unverifiedBody: 'Підтвердьте адресу, щоб до вас доходили листи про пароль і безпеку.',
      deliveryUnavailable:
        'Email у цьому робочому середовищі ще не налаштований, тому посилання для підтвердження не надіслано.',
      deliveryFailed: 'Не вдалося доставити лист для підтвердження. Спробуйте пізніше.',
      resend: 'Надіслати лист підтвердження ще раз',
      resending: 'Надсилаємо…',
      resent: (email) =>
        `Запит на підтвердження для ${email} прийнято. Посилання дійсне 24 години, якщо доставка доступна.`,
    },
    banner: {
      body: (email) =>
        `Підтвердьте email: ми надіслали посилання на ${email}. Посилання для відновлення забутого пароля приходить лише туди — підтвердження показує нам, що адреса працює.`,
      pending: (email) =>
        `Підтвердьте email ${email}. Посилання для відновлення забутого пароля приходить лише туди. Перевірте пошту або попросіть нове посилання.`,
      resend: 'Надіслати ще раз',
      dismiss: 'Сховати',
      dismissSession: 'Сховати до наступного візиту',
      short: {
        confirm: 'Підтвердьте email — лист для відновлення пароля приходить лише туди.',
        deliveryUnavailable: 'Лист не надіслано: email тут ще не налаштований.',
        deliveryFailed: 'Лист не дійшов. Спробуйте надіслати ще раз.',
      },
    },
    password: {
      heading: 'Пароль',
      lead: 'Після зміни пароля ви вийдете з акаунта на всіх інших пристроях.',
      current: 'Поточний пароль',
      next: 'Новий пароль',
      confirm: 'Повторіть новий пароль',
      hint: `Щонайменше ${PASSWORD_MIN_LENGTH} символів.`,
      submit: 'Змінити пароль',
      saving: 'Зберігаємо…',
      tooShort: `Використайте щонайменше ${PASSWORD_MIN_LENGTH} символів.`,
      mismatch: 'Нові паролі не збігаються.',
      wrongCurrent: 'Поточний пароль неправильний.',
      changed: 'Пароль змінено. Інші пристрої вийшли з акаунта.',
    },
    purchases: {
      heading: 'Покупки',
      lead: 'Усі звіти, за які ви заплатили. Безкоштовна перевірка головної — не покупка, тому її тут немає.',
      empty: 'Покупок ще немає.',
      date: 'Дата',
      site: 'Сайт',
      plan: 'Тариф',
      amount: 'Сума',
      status: 'Оплата',
      report: 'Звіт',
      open: 'Відкрити',
      accessUntil: (date) => `Нові перевірки до ${date}`,
      statuses: { paid: 'Оплачено', Refunded: 'Повернено', Disputed: 'Оскаржено' },
      loadFailed: 'Не вдалося завантажити покупки. Спробуйте за мить.',
      retry: 'Спробувати ще раз',
    },
    emails: {
      heading: 'Які листи ми надсилаємо',
      lead: (email) =>
        `FluxRadar пише на ${email} лише про акаунт — оплати й повернення видно в «Покупках», а хід самої перевірки — у застосунку:`,
      items: [
        'посилання, яке підтверджує цю адресу',
        'посилання для зміни пароля, коли ви його запросили',
        'посилання для входу, коли ви його запросили',
        'посилання для входу до кожного звіту, який ви купили',
      ],
    },
    deletion: {
      heading: 'Видалити акаунт',
      body: 'Видалення акаунта прибирає ваші сайти, усі звіти й експорти, історію покупок у FluxRadar, підключені акаунти Google і Bing, оформлення звітів та всі сесії. Цю дію не можна скасувати.',
      provider:
        'Платіжний провайдер зберігає власні записи замовлень і чеки, як того вимагає закон.',
      confirmLabel: (email) => `Введіть ${email}, щоб підтвердити`,
      submit: 'Видалити мій акаунт',
      deleting: 'Видаляємо…',
      deleted: 'Ваш акаунт і його дані видалено.',
      hasSubscription:
        'Підписку на моніторинг зараз не вдалося скасувати, тому нічого не видалено. Спробуйте за мить.',
      hasOpenCheckout:
        'У вас є незавершена оплата, тому нічого не видалено. Завершіть її або зачекайте, поки вона спливе (до 24 годин), а потім видаліть акаунт.',
      subscriptionNotice:
        'Якщо у вас є підписка на моніторинг, її буде одразу скасовано під час видалення акаунта. Уже оплачений час втрачається й не повертається.',
      openSubscription: 'Відкрити підписку',
      dismiss: 'Закрити',
    },
  },
  ru: {
    navLabel: 'Аккаунт',
    windowTitle: 'FluxRadar / Аккаунт',
    heading: 'Ваш аккаунт',
    lead: 'Ваш email, пароль, покупки и письма, которые отправляет FluxRadar.',
    email: {
      heading: 'Email',
      address: 'Адрес',
      status: 'Статус',
      verified: 'Подтверждён',
      unverified: 'Не подтверждён',
      unverifiedBody: 'Подтвердите адрес, чтобы до вас доходили письма о пароле и безопасности.',
      deliveryUnavailable:
        'Email в этой рабочей среде ещё не настроен, поэтому ссылка для подтверждения не отправлена.',
      deliveryFailed: 'Не удалось доставить письмо для подтверждения. Попробуйте позже.',
      resend: 'Отправить письмо подтверждения ещё раз',
      resending: 'Отправляем…',
      resent: (email) =>
        `Запрос на подтверждение для ${email} принят. Ссылка действительна 24 часа, если доставка доступна.`,
    },
    banner: {
      body: (email) =>
        `Подтвердите email: мы отправили ссылку на ${email}. Ссылка для восстановления забытого пароля приходит только туда, и подтверждение показывает нам, что адрес работает.`,
      pending: (email) =>
        `Подтвердите email ${email}. Ссылка для восстановления забытого пароля приходит только туда. Проверьте почту или попросите новую ссылку.`,
      resend: 'Отправить ещё раз',
      dismiss: 'Скрыть',
      dismissSession: 'Скрыть до следующего визита',
      short: {
        confirm: 'Подтвердите email: письмо для восстановления пароля приходит только туда.',
        deliveryUnavailable: 'Письмо не отправлено: email здесь ещё не настроен.',
        deliveryFailed: 'Письмо не дошло. Попробуйте отправить ещё раз.',
      },
    },
    password: {
      heading: 'Пароль',
      lead: 'После смены пароля вы выйдете из аккаунта на всех остальных устройствах.',
      current: 'Текущий пароль',
      next: 'Новый пароль',
      confirm: 'Повторите новый пароль',
      hint: `Хотя бы ${PASSWORD_MIN_LENGTH} символов.`,
      submit: 'Изменить пароль',
      saving: 'Сохраняем…',
      tooShort: `Используйте хотя бы ${PASSWORD_MIN_LENGTH} символов.`,
      mismatch: 'Новые пароли не совпадают.',
      wrongCurrent: 'Текущий пароль неправильный.',
      changed: 'Пароль изменён. Остальные устройства вышли из аккаунта.',
    },
    purchases: {
      heading: 'Покупки',
      lead: 'Все отчёты, за которые вы заплатили. Проверка главной страницы по тарифу Free покупкой не является, поэтому её здесь нет.',
      empty: 'Покупок пока нет.',
      date: 'Дата',
      site: 'Сайт',
      plan: 'Тариф',
      amount: 'Сумма',
      status: 'Оплата',
      report: 'Отчёт',
      open: 'Открыть',
      accessUntil: (date) => `Новые проверки до ${date}`,
      statuses: { paid: 'Оплачено', Refunded: 'Возвращено', Disputed: 'Оспорено' },
      loadFailed: 'Не удалось загрузить покупки. Попробуйте через мгновение.',
      retry: 'Попробовать ещё раз',
    },
    emails: {
      heading: 'Какие письма мы отправляем',
      lead: (email) =>
        `FluxRadar пишет на ${email} только об аккаунте: оплаты и возвраты видны в «Покупках», а ход самой проверки виден в приложении:`,
      items: [
        'ссылка, которая подтверждает этот адрес',
        'ссылка для смены пароля, когда вы её запросили',
        'ссылка для входа, когда вы её запросили',
        'ссылка для входа к каждому купленному отчёту',
      ],
    },
    deletion: {
      heading: 'Удалить аккаунт',
      body: 'Удаление аккаунта убирает ваши сайты, все отчёты и экспорты, историю покупок в FluxRadar, подключённые аккаунты Google и Bing, оформление отчётов и все сессии. Это действие нельзя отменить.',
      provider:
        'Платёжный провайдер хранит собственные записи заказов и чеки, как того требует закон.',
      confirmLabel: (email) => `Введите ${email}, чтобы подтвердить`,
      submit: 'Удалить мой аккаунт',
      deleting: 'Удаляем…',
      deleted: 'Ваш аккаунт и его данные удалены.',
      hasSubscription:
        'Подписку на мониторинг сейчас не удалось отменить, поэтому ничего не удалено. Попробуйте через минуту.',
      hasOpenCheckout:
        'У вас есть незавершённая оплата, поэтому ничего не удалено. Завершите её или дождитесь, пока она истечёт (до 24 часов), а затем удалите аккаунт.',
      subscriptionNotice:
        'Если у вас есть подписка на мониторинг, она будет сразу отменена при удалении аккаунта. Уже оплаченное время теряется и не возвращается.',
      openSubscription: 'Открыть подписку',
      dismiss: 'Закрыть',
    },
  },
};
