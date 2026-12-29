import { describe, expect, it } from 'vitest';

import {
  describeAlert,
  formatDateInZone,
  plainText,
  renderMonitoringAlertEmail,
  type AlertEmailInput,
} from './monitoring-alert-email.ts';

const TOKEN = 'T'.repeat(43);
const LINKS = {
  siteUrl: 'https://app.example.com/monitoring/sites/site-1',
  settingsUrl: 'https://app.example.com/monitoring/notifications',
  unsubscribePageUrl: `https://app.example.com/unsubscribe?token=${TOKEN}&kind=alerts`,
  unsubscribeApiUrl: `https://app.example.com/api/monitoring/unsubscribe?token=${TOKEN}&kind=alerts`,
} as const;

function input(overrides: Partial<AlertEmailInput> = {}): AlertEmailInput {
  return {
    language: 'en',
    domain: 'clinic.example',
    openedAt: new Date('2027-01-12T22:30:00Z'),
    timeZone: 'UTC',
    alerts: [
      { kind: 'certificate-expiring', metric: [{ name: 'daysLeft', value: 9 }], returned: false },
    ],
    links: LINKS,
    ...overrides,
  };
}

describe('alert email', () => {
  it.each(['en', 'uk', 'ru'] as const)('says the metric in %s and links the app', (language) => {
    const email = renderMonitoringAlertEmail(input({ language }));
    expect(email.text).toContain('9');
    expect(email.text).toContain(LINKS.siteUrl);
    expect(email.html).toContain('lang="' + language + '"');
    expect(email.subject).toContain('clinic.example');
  });

  it('writes the same alert differently per language', () => {
    const texts = (['en', 'uk', 'ru'] as const).map((language) =>
      describeAlert(input().alerts[0]!, language),
    );
    expect(new Set(texts).size).toBe(3);
    expect(texts[1]).toMatch(/[іїєґ]|через/);
    expect(texts[2]).toMatch(/истекает/);
  });

  it('carries the one-click unsubscribe headers with token and kind', () => {
    const { headers } = renderMonitoringAlertEmail(input());
    expect(headers).toEqual({
      'List-Unsubscribe': `<${LINKS.unsubscribeApiUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(headers['List-Unsubscribe']).toContain(`token=${TOKEN}&kind=alerts`);
  });

  it.each(['en', 'uk', 'ru'] as const)(
    'has a visible unsubscribe link and a settings link in text and html (%s)',
    (language) => {
      const email = renderMonitoringAlertEmail(input({ language }));
      for (const body of [email.text, email.html]) {
        expect(body).toContain('/unsubscribe?token=');
        expect(body).toContain('/monitoring/notifications');
      }
      expect(email.html).toMatch(/<a href="[^"]*\/unsubscribe\?token=[^"]*kind=alerts"/);
      // Visible, not a header only: the link sits in the body.
      expect(email.html.replace(/<[^>]+>/g, '')).toMatch(/nsubscribe|Відписатися|Отписаться/);
    },
  );

  // The web, the bot and the digest say "попередження / предупреждения"; "сповіщення /
  // уведомления" is left for the notification settings only.
  it.each([
    {
      language: 'uk',
      subject: 'FluxRadar: нові попередження для clinic.example',
      heading: 'Нові попередження про ваш сайт',
      unsubscribe: 'Відписатися від листів-попереджень',
      settings: 'Налаштування сповіщень',
    },
    {
      language: 'ru',
      subject: 'FluxRadar: новые предупреждения для clinic.example',
      heading: 'Новые предупреждения о вашем сайте',
      unsubscribe: 'Отписаться от писем-предупреждений',
      settings: 'Настройки уведомлений',
    },
  ] as const)('calls an alert by one word ($language)', (expected) => {
    const email = renderMonitoringAlertEmail(input({ language: expected.language }));
    expect(email.subject).toBe(expected.subject);
    expect(email.text.split('\n')[0]).toBe(expected.heading);
    expect(email.html).toContain(expected.heading);
    for (const body of [email.text, email.html]) {
      expect(body).toContain(expected.unsubscribe);
      expect(body).toContain(expected.settings);
      expect(body.replaceAll(expected.settings, '')).not.toMatch(/сповіщен|уведомлен/i);
    }
  });

  it('lists several alerts of one run in one email', () => {
    const email = renderMonitoringAlertEmail(
      input({
        alerts: [
          { kind: 'site-unavailable', metric: [], returned: false },
          {
            kind: 'robots-blocks-ai',
            metric: [{ name: 'agents', value: 'GPTBot, PerplexityBot' }],
            returned: true,
          },
          {
            kind: 'ttfb-regressed',
            metric: [
              { name: 'ttfbMs', value: 1450 },
              { name: 'medianMs', value: 620 },
            ],
            returned: false,
          },
        ],
      }),
    );
    const bullets = email.text.split('\n').filter((line) => line.startsWith('- '));
    expect(bullets).toHaveLength(3);
    expect(email.text).toContain('GPTBot, PerplexityBot');
    expect(email.text).toContain('came back');
    expect(email.text).toContain('1450 ms');
    expect(email.text).toContain('620 ms');
  });

  it.each([
    ['en', 'was unavailable to our weekly check (HTTP 503)'],
    ['uk', 'був недоступний для нашої щотижневої перевірки (HTTP 503)'],
    ['ru', 'был недоступен для нашей еженедельной проверки (HTTP 503)'],
  ] as const)(
    'says a site that answered with an error status was unavailable (%s)',
    (language, phrase) => {
      const text = describeAlert(
        { kind: 'site-unavailable', metric: [{ name: 'httpStatus', value: 503 }], returned: false },
        language,
      );
      expect(text).toContain(phrase);
      expect(text).not.toContain('did not answer');
    },
  );

  it('says a site with no status did not answer', () => {
    expect(
      describeAlert({ kind: 'site-unavailable', metric: [], returned: false }, 'en'),
    ).toContain('did not answer our weekly check.');
  });

  it('says the check was blocked, never that the site is down, for checker-blocked', () => {
    const text = describeAlert(
      { kind: 'checker-blocked', metric: [{ name: 'httpStatus', value: 403 }], returned: false },
      'en',
    );
    expect(text).toContain('Our weekly check was blocked (HTTP 403)');
    expect(text).toContain('Visitors may be fine');
    expect(text).not.toMatch(/down|unavailable|did not answer/i);
  });

  it('shows the date in the account time zone', () => {
    // 22:30 UTC on 12 January is already 13 January in Kyiv, and still the 12th in New York.
    expect(renderMonitoringAlertEmail(input({ timeZone: 'Europe/Kyiv' })).text).toContain(
      'January 13, 2027',
    );
    expect(renderMonitoringAlertEmail(input({ timeZone: 'America/New_York' })).text).toContain(
      'January 12, 2027',
    );
    expect(formatDateInZone(new Date('2027-01-12T22:30:00Z'), 'en', 'Not/AZone')).toContain(
      'January 12, 2027',
    );
  });

  it('carries no answer text, entity names or cited URLs, and prints nothing hostile from data', () => {
    const email = renderMonitoringAlertEmail(
      input({
        alerts: [
          {
            kind: 'robots-blocks-ai',
            metric: [
              {
                name: 'agents',
                value:
                  'GPTBot, <script>alert(1)</script>, Competitor Dental, https://rival.example/page',
              },
              {
                name: 'answerText',
                value: 'The best clinic is Rival Dental at https://rival.example',
              },
            ],
            returned: false,
          },
        ],
      }),
    );
    for (const body of [email.text, email.html, email.subject]) {
      expect(body).not.toContain('<script>');
      expect(body).not.toContain('Rival');
      expect(body).not.toContain('Competitor');
      expect(body).not.toContain('rival.example');
    }
    expect(email.text).toContain('GPTBot');
  });

  it('escapes the domain in html and strips control characters', () => {
    const email = renderMonitoringAlertEmail(
      input({ domain: 'a.example\r\nBcc: x@evil.example<b>' }),
    );
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.html).not.toContain('<b>');
    expect(plainText('a\u202eb\u0000c   d', 20)).toBe('a b c d');
    expect(plainText('a\u200bb\u200ec\u200fd\u2066e', 20)).toBe('a b c d e');
    // Counted and cut in code points: never half of a character.
    expect(plainText('ab\u{1F9B7}cd', 4)).toBe('ab\u{1F9B7}\u2026');
    expect(plainText('ab\u{1F9B7}c', 4)).toBe('ab\u{1F9B7}c');
  });
});

describe('text with joined characters', () => {
  it('keeps a family emoji in a digest title whole', () => {
    const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
    const title = `Answer the question about ${family} visits`;
    expect(plainText(title, 200)).toBe(title);
    expect(plainText('\u0645\u06cc\u200c\u062e', 20)).toBe('\u0645\u06cc\u200c\u062e');
  });
});

describe('the date that ends the opening sentence', () => {
  it.each([
    ['en', 'clinic.example, January 12, 2027. Our weekly health check found:'],
    ['uk', 'clinic.example, 12 січня 2027 р. Наша щотижнева перевірка знайшла:'],
    ['ru', 'clinic.example, 12 января 2027 г. Наша еженедельная проверка нашла:'],
  ] as const)('carries one full stop (%s)', (language, intro) => {
    const email = renderMonitoringAlertEmail(input({ language }));
    expect(email.text.split('\n')[2]).toBe(intro);
    expect(email.text).not.toContain('..');
    expect(email.html).not.toMatch(/[рг]\.\./);
  });
});

describe('the slow-response alert', () => {
  const slow = (egressLocation?: string) => ({
    kind: 'ttfb-regressed',
    metric: [
      { name: 'ttfbMs', value: 1450 },
      { name: 'medianMs', value: 620 },
      ...(egressLocation === undefined ? [] : [{ name: 'egressLocation', value: egressLocation }]),
    ],
    returned: false,
  });

  it.each([
    ['en', 'measured weekly from Ukraine, Kyiv.'],
    ['uk', 'вимірюється щотижня (точка вимірювання: Україна, Київ).'],
    ['ru', 'измеряется еженедельно (точка измерения: Украина, Киев).'],
  ] as const)('names where the time was measured from (%s)', (language, ending) => {
    expect(describeAlert(slow('Ukraine, Kyiv'), language).endsWith(ending)).toBe(true);
  });

  it('names the FluxRadar server when no location is configured', () => {
    expect(describeAlert(slow('FluxRadar server'), 'en')).toMatch(
      /measured weekly from the FluxRadar server\.$/,
    );
  });

  it('names no place when none, or one it does not know, was recorded', () => {
    for (const alert of [slow(), slow('https://evil.example')]) {
      expect(describeAlert(alert, 'en')).toMatch(/measured weekly\.$/);
      expect(describeAlert(alert, 'uk')).toMatch(/вимірюється щотижня\.$/);
      expect(describeAlert(alert, 'ru')).toMatch(/измеряется еженедельно\.$/);
    }
  });
});
