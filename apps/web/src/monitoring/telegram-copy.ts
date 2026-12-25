// The words of the Telegram link panel, in every interface language. The panel sits inside the
// Telegram block of the notification settings, so it uses the same word for an alert as that
// block does ("попередження" / "предупреждения").

import { INTL_LOCALES, type Language } from '../i18n';

export interface TelegramCopy {
  readonly notLinkedLead: string;
  readonly connect: string;
  readonly connecting: string;
  readonly linkedTo: (username: string) => string;
  readonly linkedNoName: string;
  readonly moveLead: string;
  readonly moveChat: string;
  readonly disconnect: string;
  readonly disconnecting: string;
  readonly openTelegram: string;
  readonly openTelegramHint: (time: string) => string;
  readonly waiting: string;
  readonly linkedNow: string;
  readonly expired: string;
  readonly stillLinked: (username: string | null) => string;
  readonly disconnected: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly codeRateLimited: string;
  readonly signInAgain: string;
  readonly genericError: string;
}

export const telegramCopy: Readonly<Record<Language, TelegramCopy>> = {
  en: {
    notLinkedLead: 'Connect a Telegram chat to get the same alerts there.',
    connect: 'Connect Telegram',
    connecting: 'Creating a link…',
    linkedTo: (username) => `Connected to @${username}.`,
    linkedNoName: 'Connected to a Telegram chat.',
    moveLead: 'Alerts keep going to this chat until you open a new link in another one.',
    moveChat: 'Use another chat',
    disconnect: 'Disconnect',
    disconnecting: 'Disconnecting…',
    openTelegram: 'Open Telegram',
    openTelegramHint: (time) =>
      `Open the link and press Start in the bot chat. It works once, until ${time}.`,
    waiting: 'Waiting for you to press Start in Telegram…',
    linkedNow: 'Telegram is connected.',
    expired: 'The link has expired. Create a new one to connect.',
    stillLinked: (username) =>
      `Still connected to ${username === null ? 'a Telegram chat' : `@${username}`}. If you pressed Start in another chat, alerts now go there.`,
    disconnected: 'Telegram is disconnected. Nothing more is sent there.',
    loadFailed: 'The Telegram connection could not be loaded.',
    retry: 'Try again',
    codeRateLimited: 'Too many links were created in the last hour. Try again later.',
    signInAgain: 'Your session has ended. Sign in again to continue.',
    genericError: 'That did not work. Try again in a moment.',
  },
  uk: {
    notLinkedLead: 'Підключіть чат у Telegram, щоб отримувати там ті самі попередження.',
    connect: 'Підключити Telegram',
    connecting: 'Створюємо посилання…',
    linkedTo: (username) => `Підключено до @${username}.`,
    linkedNoName: 'Підключено до чату в Telegram.',
    moveLead: 'Попередження надходять у цей чат, доки ви не відкриєте нове посилання в іншому.',
    moveChat: 'Використати інший чат',
    disconnect: 'Відключити',
    disconnecting: 'Відключаємо…',
    openTelegram: 'Відкрити Telegram',
    openTelegramHint: (time) =>
      `Відкрийте посилання й натисніть «Start» у чаті з ботом. Воно спрацює один раз, до ${time}.`,
    waiting: 'Чекаємо, поки ви натиснете «Start» у Telegram…',
    linkedNow: 'Telegram підключено.',
    expired: 'Строк дії посилання минув. Створіть нове, щоб підключитися.',
    stillLinked: (username) =>
      `Досі підключено до ${username === null ? 'чату в Telegram' : `@${username}`}. Якщо ви натиснули «Start» в іншому чаті, попередження тепер надходять туди.`,
    disconnected: 'Telegram відключено. Туди більше нічого не надсилається.',
    loadFailed: 'Не вдалося завантажити підключення Telegram.',
    retry: 'Спробувати ще раз',
    codeRateLimited: 'За останню годину створено забагато посилань. Спробуйте пізніше.',
    signInAgain: 'Сеанс завершився. Увійдіть ще раз, щоб продовжити.',
    genericError: 'Не вдалося. Спробуйте ще раз за мить.',
  },
  ru: {
    notLinkedLead: 'Подключите чат в Telegram, чтобы получать там те же предупреждения.',
    connect: 'Подключить Telegram',
    connecting: 'Создаём ссылку…',
    linkedTo: (username) => `Подключено к @${username}.`,
    linkedNoName: 'Подключено к чату в Telegram.',
    moveLead: 'Предупреждения приходят в этот чат, пока вы не откроете новую ссылку в другом.',
    moveChat: 'Использовать другой чат',
    disconnect: 'Отключить',
    disconnecting: 'Отключаем…',
    openTelegram: 'Открыть Telegram',
    openTelegramHint: (time) =>
      `Откройте ссылку и нажмите «Start» в чате с ботом. Она сработает один раз, до ${time}.`,
    waiting: 'Ждём, пока вы нажмёте «Start» в Telegram…',
    linkedNow: 'Telegram подключён.',
    expired: 'Срок действия ссылки истёк. Создайте новую, чтобы подключиться.',
    stillLinked: (username) =>
      `По-прежнему подключено к ${username === null ? 'чату в Telegram' : `@${username}`}. Если вы нажали «Start» в другом чате, предупреждения теперь приходят туда.`,
    disconnected: 'Telegram отключён. Туда больше ничего не отправляется.',
    loadFailed: 'Не удалось загрузить подключение Telegram.',
    retry: 'Попробовать ещё раз',
    codeRateLimited: 'За последний час создано слишком много ссылок. Попробуйте позже.',
    signInAgain: 'Сеанс завершился. Войдите снова, чтобы продолжить.',
    genericError: 'Не получилось. Попробуйте ещё раз через минуту.',
  },
};

/** The time a link stops working, as the reader's clock shows it. */
export function formatExpiryTime(value: string, language: Language): string {
  return new Date(value).toLocaleTimeString(INTL_LOCALES[language], {
    hour: '2-digit',
    minute: '2-digit',
  });
}
