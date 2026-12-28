import { readFileSync } from 'node:fs';

import { siteDashboardResponseSchema } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { buildDigestContent, type DigestSource } from '../monitoring/alerts/digest-content.ts';
import { renderMonitoringDigestEmail } from './monitoring-digest-email.ts';

const TOKEN = 'D'.repeat(43);
const LINKS = {
  siteUrl: 'https://app.example.com/monitoring/sites/site_sample_1',
  settingsUrl: 'https://app.example.com/monitoring/notifications',
  unsubscribePageUrl: `https://app.example.com/unsubscribe?token=${TOKEN}&kind=digest`,
  unsubscribeApiUrl: `https://app.example.com/api/monitoring/unsubscribe?token=${TOKEN}&kind=digest`,
} as const;

function dashboard() {
  return siteDashboardResponseSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../monitoring/dashboard/fixtures/site-dashboard.sample.json', import.meta.url),
        'utf8',
      ),
    ),
  );
}

function source(overrides: Partial<DigestSource> = {}): DigestSource {
  return {
    language: 'en',
    timeZone: 'Europe/Kyiv',
    week: '2027-W03',
    weekStart: new Date('2027-01-18T00:00:00Z'),
    weekEnd: new Date('2027-01-25T00:00:00Z'),
    frontendOrigin: 'https://app.example.com',
    sites: [
      {
        dashboard: dashboard(),
        tallies: [
          { questionId: 'q_sample_1', mentioned: 6, answered: 8 },
          { questionId: 'q_sample_2', mentioned: 0, answered: 8 },
        ],
        alerts: [
          {
            kind: 'certificate-expiring',
            metric: [{ name: 'daysLeft', value: 9 }],
            returned: false,
            openedAt: new Date('2027-01-19T09:00:00Z'),
            heldBack: false,
          },
          {
            kind: 'ttfb-regressed',
            metric: [
              { name: 'ttfbMs', value: 1400 },
              { name: 'medianMs', value: 600 },
            ],
            returned: true,
            openedAt: new Date('2027-01-19T10:00:00Z'),
            heldBack: true,
          },
        ],
      },
    ],
    actions: [],
    ...overrides,
  };
}

function render(overrides: Partial<DigestSource> = {}) {
  const input = source(overrides);
  return renderMonitoringDigestEmail({
    language: input.language,
    timeZone: input.timeZone,
    content: buildDigestContent(input),
    links: LINKS,
  });
}

describe('digest email', () => {
  it.each(['en', 'uk', 'ru'] as const)(
    'renders in %s with engines, n, the week and the change',
    (language) => {
      const email = render({ language });
      expect(email.text).toContain('2027-W03');
      expect(email.text).toContain('ChatGPT, Perplexity');
      expect(email.text).toContain('182');
      expect(email.text).toContain('2026-W53 – 2027-W03');
      expect(email.text).toContain('38%');
      expect(email.html).toContain(`lang="${language}"`);
    },
  );

  it('carries the digest unsubscribe headers and visible links in every body', () => {
    const email = render();
    expect(email.headers['List-Unsubscribe']).toBe(`<${LINKS.unsubscribeApiUrl}>`);
    expect(email.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    for (const body of [email.text, email.html]) {
      expect(body).toContain(`/unsubscribe?token=${TOKEN}&`);
      expect(body).toContain('/monitoring/notifications');
    }
  });

  it('uses the customer question texts, and no answer text, entity names or cited URLs', () => {
    const email = render();
    expect(email.text).toContain('Which dental clinic in Kyiv would you recommend for an implant?');
    for (const body of [email.text, email.html]) {
      for (const canary of [
        'Dentalux',
        'Stomatolog Plus',
        'Dobryi Dentyst',
        'dentalux.example',
        'doc.example',
      ]) {
        expect(body).not.toContain(canary);
      }
    }
  });

  it('shows alert dates in the account time zone, marking the ones the daily cap held back', () => {
    // 2027-01-19T22:30Z is 20 January in Kyiv.
    const late = source();
    const email = render({
      sites: [
        {
          ...late.sites[0]!,
          alerts: [
            {
              kind: 'certificate-invalid',
              metric: [],
              returned: false,
              openedAt: new Date('2027-01-19T22:30:00Z'),
              heldBack: true,
            },
          ],
        },
      ],
    });
    expect(email.text).toContain('January 20, 2027');
    expect(email.text).toContain('not emailed because the daily alert limit was reached');
  });

  it.each([
    {
      language: 'uk',
      section: 'Відкриті попередження:',
      heldBack: '(не надіслано листом через денний ліміт попереджень)',
      settings: 'Налаштування сповіщень',
    },
    {
      language: 'ru',
      section: 'Открытые предупреждения:',
      heldBack: '(не отправлено письмом из-за дневного лимита предупреждений)',
      settings: 'Настройки уведомлений',
    },
  ] as const)('calls an alert by one word ($language)', (expected) => {
    const email = render({ language: expected.language });
    expect(email.text.split('\n')).toContain(expected.section);
    for (const body of [email.text, email.html]) {
      expect(body).toContain(expected.heldBack);
      expect(body).toContain(expected.settings);
      expect(body.replaceAll(expected.settings, '')).not.toMatch(/сповіщен|уведомлен/i);
    }
  });

  it('leaves the actions section out when there are none and prints new and repeated ones', () => {
    expect(render().text).not.toContain('What to do first');
    const email = render({
      actions: [
        {
          id: 'a1',
          siteId: 'site_sample_1',
          domain: 'x',
          kind: 'fix-health',
          severity: 'critical',
          status: 'open',
          params: {},
          appPath: '/monitoring/sites/site_sample_1',
          createdAt: '2027-01-19T00:00:00Z',
          doneAt: null,
          resolvedAt: null,
          isNewOrChanged: false,
          openSince: '2027-01-05T10:00:00Z',
        },
        {
          id: 'a2',
          siteId: 'site_sample_1',
          domain: 'x',
          kind: 'add-llms-txt',
          severity: 'info',
          status: 'open',
          params: {},
          appPath: '/monitoring/sites/site_sample_1',
          createdAt: '2027-01-19T00:00:00Z',
          doneAt: null,
          resolvedAt: null,
          isNewOrChanged: true,
          openSince: null,
        },
      ],
    });
    const lines = email.text
      .split('\n')
      .filter(
        (line) =>
          line.startsWith('- ') &&
          /Fix a problem found by the weekly check|Consider adding an llms\.txt file/.test(line),
      );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Consider adding an llms.txt file (new)');
    expect(lines[1]).toContain(
      'Fix a problem found by the weekly check (open since January 5, 2027)',
    );
  });

  it('says "not enough data" when the headline has none', () => {
    const base = dashboard();
    const email = render({
      sites: [
        {
          dashboard: {
            ...base,
            headline: { ...base.headline, share: null, availability: 'no-data-yet', window: null },
          },
          tallies: [],
          alerts: [],
        },
      ],
    });
    expect(email.text).toContain('Not enough data yet');
  });
});

describe('directories the answers cited, in the email', () => {
  const HOSTS = ['dentker.test', 'brightteeth.test'];
  const actions = HOSTS.map((domain, index) => ({
    id: `dir-${index}`,
    siteId: 'site_sample_1',
    domain: 'smile.example',
    kind: 'appear-in-directory' as const,
    severity: 'warning' as const,
    status: 'open' as const,
    params: { origin: 'found-in-answers', domain, directoryName: domain, citations: 3 },
    appPath: '/monitoring/sites/site_sample_1',
    createdAt: '2027-01-01T00:00:00Z',
    doneAt: null,
    resolvedAt: null,
    isNewOrChanged: false,
    openSince: '2027-01-05T00:00:00Z',
  }));

  it.each([
    ['en', 'Appear on 2 sites the answers often cite', 'Appear on'],
    ['uk', 'З’явіться на 2 сайтах, які відповіді часто цитують', 'З’явіться на'],
    ['ru', 'Появитесь на 2 сайтах, которые ответы часто цитируют', 'Появитесь на'],
  ] as const)('are one line with a count and no host (%s)', (language, line, start) => {
    const input = source({ language, actions });
    const email = renderMonitoringDigestEmail({
      language,
      timeZone: input.timeZone,
      content: buildDigestContent(input),
      links: LINKS,
    });
    expect(email.text.split(line)).toHaveLength(2);
    expect(email.text.split(start)).toHaveLength(2);
    for (const part of [email.subject, email.text, email.html]) {
      for (const host of HOSTS) expect(part).not.toContain(host);
    }
  });
});

describe('the link under a directory line, in the email', () => {
  const cited = (index: number, siteId: string) => ({
    id: `dir-${index}`,
    siteId,
    domain: 'smile.example',
    kind: 'appear-in-directory' as const,
    severity: 'warning' as const,
    status: 'open' as const,
    params: { origin: 'found-in-answers', domain: `directory-${index}.test` },
    appPath: `/monitoring/sites/${siteId}`,
    createdAt: '2027-01-01T00:00:00Z',
    doneAt: null,
    resolvedAt: null,
    isNewOrChanged: false,
    openSince: '2027-01-05T00:00:00Z',
  });

  function emailOf(language: 'en' | 'uk' | 'ru', siteIds: readonly string[]) {
    const input = source({ language, actions: siteIds.map((id, index) => cited(index, id)) });
    return renderMonitoringDigestEmail({
      language,
      timeZone: input.timeZone,
      content: buildDigestContent(input),
      links: LINKS,
    });
  }

  const listUrl = 'https://app.example.com/monitoring';
  const siteUrl = `${listUrl}/sites/site_sample_1`;

  it.each([
    ['en', 'Open your sites in FluxRadar', 'Open this site in FluxRadar'],
    ['uk', 'Відкрити ваші сайти у FluxRadar', 'Відкрити цей сайт у FluxRadar'],
    ['ru', 'Открыть ваши сайты в FluxRadar', 'Открыть этот сайт в FluxRadar'],
  ] as const)('names the site list or one site by where it goes (%s)', (language, many, one) => {
    const folded = emailOf(language, ['site_sample_1', 'site_sample_2']);
    const single = emailOf(language, ['site_sample_1']);

    expect(folded.text.split('\n')).toContain(`${many}: ${listUrl}`);
    expect(folded.text).not.toContain(`${one}: ${listUrl}\n`);
    expect(folded.html).toContain(many);
    expect(single.text).toContain(`${one}: ${siteUrl}`);
    expect(single.text).not.toContain(many);
  });
});

describe('a page address with a query, in the email', () => {
  it('reaches it as a path only', () => {
    const url = 'https://smile.example/prices?token=SECRET-VALUE';
    const action = {
      siteId: 'site_sample_1',
      domain: 'smile.example',
      severity: 'warning' as const,
      status: 'open' as const,
      appPath: '/monitoring/sites/site_sample_1',
      createdAt: '2027-01-01T00:00:00Z',
      doneAt: null,
      resolvedAt: null,
      isNewOrChanged: true,
      openSince: null,
    };
    const input = source({
      actions: [
        {
          ...action,
          id: 'health',
          kind: 'fix-health',
          params: { findingKind: 'structured-data-missing', url },
        },
        {
          ...action,
          id: 'scan',
          kind: 'fix-scan-issue',
          params: { scanId: 's1', ruleId: 'SEO-TECH-015', targetUrl: url },
        },
      ],
    });
    const email = renderMonitoringDigestEmail({
      language: 'en',
      timeZone: input.timeZone,
      content: buildDigestContent(input),
      links: LINKS,
    });
    expect(email.text.match(/\(\/prices\)/g)).toHaveLength(2);
    for (const part of [email.subject, email.text, email.html]) {
      expect(part).not.toContain('SECRET-VALUE');
      expect(part).not.toContain('?token=SECRET');
    }
  });
});
