// The note under the digest switch names the Telegram switch as the settings screen shows it.

import { describe, expect, it } from 'vitest';

import { settingsCopy } from './alerts-copy';
import { telegramCopy } from './telegram-copy';

describe('the digest note names the Telegram switch', () => {
  it.each([
    [
      'en',
      'With Telegram connected and the “Telegram messages” switch on, a short version comes there too.',
    ],
    [
      'uk',
      'Якщо Telegram підключено й перемикач «Повідомлення в Telegram» увімкнено, коротка версія приходить і туди.',
    ],
    [
      'ru',
      'Если Telegram подключён и переключатель «Сообщения в Telegram» включён, короткая версия приходит и туда.',
    ],
  ] as const)('%s', (language, note) => {
    expect(telegramCopy[language].digestNote).toBe(note);
    expect(note).toContain(settingsCopy[language].telegramLabel);
  });
});
