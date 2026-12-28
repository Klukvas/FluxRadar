// The words that say what an unsubscribe leaves on. A Telegram digest stops with the digest switch,
// Telegram alerts do not, and the switch that does stop them is named as the settings screen
// labels it.

import { describe, expect, it } from 'vitest';

import { settingsCopy, unsubscribeCopy } from './alerts-copy';

describe('the Telegram words of the notification copy', () => {
  it.each([
    [
      'en',
      'Telegram messages',
      'The weekly digest is turned off, by email and in Telegram.',
      'The weekly digest (email and Telegram) and alert emails are turned off. Telegram messages for alerts are not changed.',
      'You will stop getting the weekly digest (by email and in Telegram) and the alert emails. Telegram alerts are separate: you can change them with the “Telegram messages” switch in your notification settings.',
    ],
    [
      'uk',
      'Повідомлення в Telegram',
      'Щотижневий дайджест вимкнено: і листом, і в Telegram.',
      'Щотижневий дайджест (листом і в Telegram) і листи-попередження вимкнено. Повідомлення в Telegram про попередження не змінено.',
      'Ви перестанете отримувати щотижневий дайджест (листом і в Telegram) і листи-попередження. Попередження в Telegram окремі: їх можна змінити перемикачем «Повідомлення в Telegram» у налаштуваннях сповіщень.',
    ],
    [
      'ru',
      'Сообщения в Telegram',
      'Еженедельный дайджест выключен: и письмом, и в Telegram.',
      'Еженедельный дайджест (письмом и в Telegram) и письма-предупреждения выключены. Сообщения в Telegram о предупреждениях не изменены.',
      'Вы перестанете получать еженедельный дайджест (письмом и в Telegram) и письма-предупреждения. Предупреждения в Telegram отдельные: их можно изменить переключателем «Сообщения в Telegram» в настройках уведомлений.',
    ],
  ] as const)('reads as written in %s', (language, label, doneDigest, doneAll, explainAll) => {
    expect(settingsCopy[language].telegramLabel).toBe(label);
    expect(unsubscribeCopy[language].done.digest).toBe(doneDigest);
    expect(unsubscribeCopy[language].done.all).toBe(doneAll);
    expect(unsubscribeCopy[language].explanations.all).toBe(explainAll);
  });
});
