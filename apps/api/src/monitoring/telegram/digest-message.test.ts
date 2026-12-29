import { describe, expect, it } from 'vitest';

import {
  buildDigestContent,
  type DigestContent,
  type DigestSiteContent,
} from '../alerts/digest-content.ts';
import { MAX_SITES_IN_DIGEST, renderDigestMessage } from './digest-message.ts';

const LINK = 'https://app.example.com/monitoring';

function site(overrides: Partial<DigestSiteContent> = {}): DigestSiteContent {
  return {
    siteId: 'site-1',
    domain: 'https://smile.example',
    siteUrl: `${LINK}/sites/site-1`,
    headline: {
      kind: 'measured',
      sharePercent: 40,
      deltaPp: 5,
      direction: 'up',
      answered: 20,
      engines: ['ChatGPT'],
      fromWeek: '2026-W52',
      toWeek: '2027-W03',
    },
    best: [{ text: 'QUESTION-CANARY', sharePercent: 50, mentioned: 2, answered: 4 }],
    gained: { count: 2, texts: ['GAINED-CANARY'] },
    lost: { count: 0, texts: [] },
    noMentionCount: 3,
    alerts: [],
    alertsNotListed: 4,
    ...overrides,
  };
}

function content(sites: readonly DigestSiteContent[]): DigestContent {
  return {
    week: '2027-W03',
    weekStart: new Date('2027-01-18T00:00:00Z'),
    weekLastDay: new Date('2027-01-24T00:00:00Z'),
    sites,
    actions: [
      {
        title: 'ACTION-CANARY',
        url: `${LINK}/x`,
        severity: 'info',
        isNewOrChanged: true,
        openSince: null,
      },
    ],
  };
}

describe('the digest message', () => {
  it('gives each site its numbers and one app link, and no question or action text', () => {
    const text = renderDigestMessage('en', content([site()]), LINK);
    expect(text.split('\n')).toEqual([
      'FluxRadar: your weekly digest',
      'January 18, 2027 – January 24, 2027',
      '',
      'smile.example',
      'Mentioned in 40% of answers.',
      '+5 percentage points against the previous week.',
      'Questions that gained a mention: 2',
      'Questions with no mention: 3',
      'Open alerts: 4',
      '',
      'Open the details in FluxRadar:',
      LINK,
      '',
      'Send /stop to turn off Telegram messages.',
    ]);
    expect(text.match(/https?:\/\/\S+/g)).toEqual([LINK]);
    expect(text).not.toContain('CANARY');
  });

  it('says so when there is no share yet, in Ukrainian and Russian too', () => {
    const quiet = content([site({ headline: { kind: 'not-enough-data' }, alertsNotListed: 0 })]);
    expect(renderDigestMessage('uk', quiet, LINK)).toContain('Поки замало даних');
    const ru = renderDigestMessage('ru', quiet, LINK);
    expect(ru).toContain('Пока мало данных');
    expect(ru).not.toContain('Открытые предупреждения');
    // The word the web app uses for an alert.
    const loud = content([site()]);
    expect(renderDigestMessage('uk', loud, LINK)).toContain('Відкриті попередження: 4');
    expect(renderDigestMessage('ru', loud, LINK)).toContain('Открытые предупреждения: 4');
  });

  it('sums up the sites past the limit and stays within one Telegram message', () => {
    const many = Array.from({ length: MAX_SITES_IN_DIGEST + 2 }, (_, index) =>
      site({ domain: `${'long-'.repeat(19)}${index}.example` }),
    );
    const text = renderDigestMessage('ru', content(many), LINK);
    expect(text).toContain('…и ещё сайтов в FluxRadar: 2.');
    expect(text.length).toBeLessThan(4096);
  });
});

describe('directories the answers cited, in Telegram', () => {
  it.each(['en', 'uk', 'ru'] as const)('never reach the message (%s)', (language) => {
    const hosts = ['dentker.test', 'brightteeth.test'];
    const built = buildDigestContent({
      language,
      timeZone: 'UTC',
      week: '2027-W03',
      weekStart: new Date('2027-01-18T00:00:00Z'),
      weekEnd: new Date('2027-01-25T00:00:00Z'),
      frontendOrigin: 'https://app.example.com',
      sites: [],
      actions: hosts.map((domain) => ({
        id: domain,
        siteId: 'site-1',
        domain: 'smile.example',
        kind: 'appear-in-directory',
        severity: 'warning',
        status: 'open',
        params: { origin: 'found-in-answers', domain, directoryName: domain },
        appPath: '/monitoring/sites/site-1',
        createdAt: '2027-01-01T00:00:00Z',
        doneAt: null,
        resolvedAt: null,
        isNewOrChanged: true,
        openSince: null,
      })),
    });

    const text = renderDigestMessage(language, { ...built, sites: [site()] }, LINK);

    for (const host of hosts) expect(text).not.toContain(host);
  });
});
