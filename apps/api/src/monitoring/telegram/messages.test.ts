import { describe, expect, it } from 'vitest';

import {
  MAX_ALERTS_IN_MESSAGE,
  languageOfCode,
  renderAlertMessage,
  renderBotReply,
  stopFooter,
  type AlertMessageInput,
} from './messages.ts';

const SITE_URL = 'https://app.example.com/monitoring/sites/site-1';

const input = (overrides: Partial<AlertMessageInput> = {}): AlertMessageInput => ({
  language: 'en',
  domain: 'smile.example',
  openedAt: new Date('2027-01-20T10:00:00Z'),
  timeZone: 'Europe/Kyiv',
  alerts: [
    { kind: 'certificate-expiring', metric: [{ name: 'daysLeft', value: 9 }], returned: false },
    { kind: 'site-unavailable', metric: [{ name: 'httpStatus', value: 503 }], returned: true },
  ],
  siteUrl: SITE_URL,
  ...overrides,
});

const URL_PATTERN = /https?:\/\/\S+/g;

describe('the alert message', () => {
  it('lists every alert of the run in English, with the date and the one app link', () => {
    const text = renderAlertMessage(input());
    expect(text.split('\n')).toEqual([
      'FluxRadar: new alerts for smile.example',
      'January 20, 2027. Our weekly health check found:',
      '• The TLS certificate of your site expires in 9 days.',
      '• Your site was unavailable to our weekly check (HTTP 503). This problem was fixed before and came back.',
      '',
      'Open your site in FluxRadar:',
      SITE_URL,
      '',
      'Send /stop to turn off Telegram messages.',
    ]);
  });

  it('is written in Ukrainian and Russian', () => {
    const uk = renderAlertMessage(input({ language: 'uk' }));
    expect(uk).toContain('FluxRadar: нові попередження для smile.example');
    expect(uk).toContain('TLS-сертифікат вашого сайту спливає через 9 дн.');
    expect(uk).toContain('Надішліть /stop');
    const ru = renderAlertMessage(input({ language: 'ru' }));
    expect(ru).toContain('FluxRadar: новые предупреждения для smile.example');
    expect(ru).toContain('TLS-сертификат вашего сайта истекает через 9 дн.');
    expect(ru).toContain('Отправьте /stop');
  });

  it.each([
    ['uk', '20 січня 2027 р. Наша щотижнева перевірка знайшла:'],
    ['ru', '20 января 2027 г. Наша еженедельная проверка нашла:'],
  ] as const)('ends the date sentence with one full stop (%s)', (language, intro) => {
    const text = renderAlertMessage(input({ language }));
    expect(text.split('\n')[1]).toBe(intro);
    expect(text).not.toContain('..');
  });

  it('names where a slow response was measured from', () => {
    const slow = {
      kind: 'ttfb-regressed',
      metric: [{ name: 'egressLocation', value: 'Ukraine, Kyiv' }],
      returned: false,
    };
    expect(renderAlertMessage(input({ alerts: [slow] }))).toContain(
      'measured weekly from Ukraine, Kyiv.',
    );
  });

  it('is plain text: markup characters are not escaped or interpreted, and no other URL appears', () => {
    const text = renderAlertMessage(
      input({
        domain: '<b>evil</b>.example\u202e',
        alerts: [
          {
            kind: 'robots-blocks-ai',
            metric: [
              { name: 'agents', value: 'GPTBot https://cited.example/page Acme-Competitor' },
            ],
            returned: false,
          },
        ],
      }),
    );
    expect(text).toContain('<b>evil</b>.example');
    expect(text).not.toContain('&lt;');
    expect(text).not.toContain('\u202e');
    expect(text).not.toContain('cited.example');
    expect(text).not.toContain('Acme-Competitor');
    expect(text.match(URL_PATTERN)).toEqual([SITE_URL]);
  });

  it('is one message per run however many alerts it had', () => {
    const alerts = Array.from({ length: MAX_ALERTS_IN_MESSAGE + 3 }, () => ({
      kind: 'certificate-invalid',
      metric: [],
      returned: false,
    }));
    const text = renderAlertMessage(input({ alerts }));
    expect(text.match(/^• /gm)).toHaveLength(MAX_ALERTS_IN_MESSAGE);
    expect(text).toContain('…and 3 more.');
    expect(text.length).toBeLessThan(4096);
  });
});

describe('bot replies', () => {
  it('exist in every language for every reply', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      for (const reply of ['linked', 'invalid-code', 'stopped', 'not-linked'] as const) {
        expect(renderBotReply(reply, language).length).toBeGreaterThan(10);
      }
    }
    expect(renderBotReply('invalid-code', 'en')).toContain('not valid or has expired');
  });

  it.each([
    [
      'en',
      'FluxRadar: this chat is connected. Alerts and a weekly digest about your sites will come here. Send /stop to disconnect.',
      'Telegram messages are off for this chat. You can connect again in FluxRadar notification settings.',
      'Send /stop to turn off Telegram messages.',
    ],
    [
      'uk',
      'FluxRadar: цей чат підключено. Сюди надходитимуть попередження та щотижневий дайджест про ваші сайти. Надішліть /stop, щоб відключити.',
      'Повідомлення в Telegram для цього чату вимкнено. Підключити знову можна в налаштуваннях сповіщень FluxRadar.',
      'Надішліть /stop, щоб вимкнути повідомлення в Telegram.',
    ],
    [
      'ru',
      'FluxRadar: этот чат подключён. Сюда будут приходить предупреждения и еженедельный дайджест о ваших сайтах. Отправьте /stop, чтобы отключить.',
      'Сообщения в Telegram для этого чата выключены. Подключить снова можно в настройках уведомлений FluxRadar.',
      'Отправьте /stop, чтобы выключить сообщения в Telegram.',
    ],
  ] as const)(
    'say in %s what the chat gets and how to stop it',
    (language, linked, stopped, footer) => {
      expect(renderBotReply('linked', language)).toBe(linked);
      expect(renderBotReply('stopped', language)).toBe(stopped);
      expect(stopFooter(language)).toBe(footer);
      expect(renderAlertMessage(input({ language })).split('\n').at(-1)).toBe(footer);
    },
  );

  it('read a chat language code, falling back to English', () => {
    expect(languageOfCode('uk')).toBe('uk');
    expect(languageOfCode('ru-RU')).toBe('ru');
    expect(languageOfCode('pl')).toBe('en');
    expect(languageOfCode(undefined)).toBe('en');
  });
});

describe('the crawler wording', () => {
  it('says "assistant crawlers" for a robots.txt block, in every language', () => {
    const alerts = [{ kind: 'robots-blocks-ai', metric: [], returned: false }];
    const texts = (['en', 'uk', 'ru'] as const).map((language) =>
      renderAlertMessage(input({ language, alerts })),
    );
    expect(texts[0]).toContain('Your robots.txt blocks assistant crawlers.');
    expect(texts[1]).toContain('Ваш robots.txt блокує краулери асистентів.');
    expect(texts[2]).toContain('Ваш robots.txt блокирует краулеры ассистентов.');
    expect(texts.join('\n')).not.toMatch(/AI crawler|ШІ-краулер|ИИ-краулер/);
  });
});
