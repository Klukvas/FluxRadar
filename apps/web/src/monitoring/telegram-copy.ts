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
  readonly disconnectQuestion: (username: string | null) => string;
  readonly keepConnected: string;
  readonly cancel: string;
  readonly openTelegram: string;
  readonly openTelegramHint: (time: string) => string;
  readonly waiting: string;
  readonly expired: string;
  /** The link ran out and no answer arrived, on an account that already has a chat. */
  readonly expiredWhileLinked: string;
  readonly disconnected: string;
  readonly stillLinked: (username: string | null) => string;
  readonly appliesRightAway: string;
  /** Under the weekly digest checkbox, when the server has a bot. */
  readonly digestNote: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly codeRateLimited: string;
  readonly signInAgain: string;
  readonly genericError: string;
}

export const telegramCopy: Readonly<Record<Language, TelegramCopy>> = {
  en: {
    notLinkedLead: 'Connect a Telegram chat.',
    connect: 'Connect Telegram',
    connecting: 'Creating a link…',
    linkedTo: (username) => `Connected to @${username}.`,
    linkedNoName: 'Connected to a Telegram chat.',
    moveLead: 'Alerts keep going to this chat until you open a new link in another one.',
    moveChat: 'Use another chat',
    disconnect: 'Disconnect',
    disconnecting: 'Disconnecting…',
    disconnectQuestion: (username) =>
      `Alerts will stop going to ${username === null ? 'this Telegram chat' : `@${username}`}.`,
    keepConnected: 'Keep connected',
    cancel: 'Cancel',
    openTelegram: 'Open Telegram',
    openTelegramHint: (time) =>
      `Opens Telegram. Press Start in the bot chat. It works once, until ${time}.`,
    waiting: 'Waiting for you to press Start in Telegram…',
    expired: 'The link has expired. Create a new one to connect.',
    expiredWhileLinked: 'The link has expired. To move alerts to another chat, create a new one.',
    disconnected: 'Disconnected.',
    stillLinked: (username) =>
      username === null
        ? 'If you pressed Start in another chat, the bot’s reply there says whether alerts moved.'
        : 'No other chat used the link, and it has now expired. Create a new one to move alerts.',
    appliesRightAway: 'Connecting and disconnecting apply right away.',
    digestNote:
      'With Telegram connected and the “Telegram messages” switch on, a short version comes there too.',
    loadFailed: 'The Telegram connection could not be loaded.',
    retry: 'Try again',
    codeRateLimited: 'Too many links were created in the last hour. Try again later.',
    signInAgain: 'Your session has ended. Sign in again to continue.',
    genericError: 'That did not work. Try again in a moment.',
  },
  uk: {
    notLinkedLead: 'Підключіть чат у Telegram.',
    connect: 'Підключити Telegram',
    connecting: 'Створюємо посилання…',
    linkedTo: (username) => `Підключено до @${username}.`,
    linkedNoName: 'Підключено до чату в Telegram.',
    moveLead: 'Попередження надходять у цей чат, доки ви не відкриєте нове посилання в іншому.',
    moveChat: 'Використати інший чат',
    disconnect: 'Відключити',
    disconnecting: 'Відключаємо…',
    disconnectQuestion: (username) =>
      `Попередження більше не надходитимуть до ${username === null ? 'цього чату в Telegram' : `@${username}`}.`,
    keepConnected: 'Залишити підключеним',
    cancel: 'Скасувати',
    openTelegram: 'Відкрити Telegram',
    openTelegramHint: (time) =>
      `Відкриє Telegram. Натисніть Start / Почати в чаті з ботом. Посилання спрацює один раз, до ${time}.`,
    waiting: 'Чекаємо, поки ви натиснете Start / Почати в Telegram…',
    expired: 'Строк дії посилання минув. Створіть нове, щоб підключитися.',
    expiredWhileLinked:
      'Строк дії посилання минув. Щоб перенести попередження в інший чат, створіть нове.',
    disconnected: 'Відключено.',
    stillLinked: (username) =>
      username === null
        ? 'Якщо ви натиснули Start / Почати в іншому чаті, відповідь бота там покаже, чи перейшли попередження.'
        : 'Жоден інший чат не скористався посиланням, і строк його дії минув. Створіть нове, щоб перенести попередження.',
    appliesRightAway: 'Підключення й відключення діють одразу.',
    digestNote:
      'Якщо Telegram підключено й перемикач «Повідомлення в Telegram» увімкнено, коротка версія приходить і туди.',
    loadFailed: 'Не вдалося завантажити підключення Telegram.',
    retry: 'Спробувати ще раз',
    codeRateLimited: 'За останню годину створено забагато посилань. Спробуйте пізніше.',
    signInAgain: 'Сеанс завершився. Увійдіть ще раз, щоб продовжити.',
    genericError: 'Не вдалося. Спробуйте ще раз за мить.',
  },
  ru: {
    notLinkedLead: 'Подключите чат в Telegram.',
    connect: 'Подключить Telegram',
    connecting: 'Создаём ссылку…',
    linkedTo: (username) => `Подключено к @${username}.`,
    linkedNoName: 'Подключено к чату в Telegram.',
    moveLead: 'Предупреждения приходят в этот чат, пока вы не откроете новую ссылку в другом.',
    moveChat: 'Использовать другой чат',
    disconnect: 'Отключить',
    disconnecting: 'Отключаем…',
    disconnectQuestion: (username) =>
      `Предупреждения перестанут приходить в ${username === null ? 'этот чат Telegram' : `@${username}`}.`,
    keepConnected: 'Оставить подключённым',
    cancel: 'Отмена',
    openTelegram: 'Открыть Telegram',
    openTelegramHint: (time) =>
      `Откроет Telegram. Нажмите Start / Запустить в чате с ботом. Ссылка сработает один раз, до ${time}.`,
    waiting: 'Ждём, пока вы нажмёте Start / Запустить в Telegram…',
    expired: 'Срок действия ссылки истёк. Создайте новую, чтобы подключиться.',
    expiredWhileLinked:
      'Срок действия ссылки истёк. Чтобы перенести предупреждения в другой чат, создайте новую.',
    disconnected: 'Отключено.',
    stillLinked: (username) =>
      username === null
        ? 'Если вы нажали Start / Запустить в другом чате, ответ бота там покажет, перешли ли предупреждения.'
        : 'Ни один другой чат не воспользовался ссылкой, и срок её действия истёк. Создайте новую, чтобы перенести предупреждения.',
    appliesRightAway: 'Подключение и отключение действуют сразу.',
    digestNote:
      'Если Telegram подключён и переключатель «Сообщения в Telegram» включён, короткая версия приходит и туда.',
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
