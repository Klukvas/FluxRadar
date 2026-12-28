import { ACTION_KINDS, type ActionKind } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { actionDescription, actionTitle, type ActionCopyLanguage } from './action-copy.ts';

// The web draws the actions panel from its own copy and the API writes the PDF and the digest from
// this file; a customer sees both for one item. This test loads the web copy by its path (so the
// API build never compiles web code) and holds the two to the same words.
//
// Loading the web copy runs the whole module graph under it (`actions-copy.ts` and what it
// imports, such as `rule-titles.ts` and the i18n helpers) in this Node test, with no DOM: nothing
// in that chain may run browser-only code at the top level (window, document, localStorage) or
// import a stylesheet. If this test fails to load, look for such an import first.

type Status = 'open' | 'done' | 'dismissed' | 'resolved';
interface WebItem {
  readonly kind: ActionKind;
  readonly params: Record<string, string | number>;
  readonly status: Status;
}
interface WebCopyModule {
  readonly actionTitle: (item: Omit<WebItem, 'status'>, language: ActionCopyLanguage) => string;
  readonly actionDescription: (item: WebItem, language: ActionCopyLanguage) => string;
  readonly actionName: (item: Omit<WebItem, 'status'>, language: ActionCopyLanguage) => string;
  readonly actionsCopy: Readonly<
    Record<ActionCopyLanguage, { readonly evidence: (citations: number) => string }>
  >;
}

const WEB_COPY_URL = new URL('../../../../web/src/monitoring/actions-copy.ts', import.meta.url);
const LANGUAGES: readonly ActionCopyLanguage[] = ['en', 'uk', 'ru'];
const STATUSES: readonly Status[] = ['open', 'done', 'dismissed', 'resolved'];

// A scan issue's title comes from each side's rule catalogue (the API reads the Ukrainian titles
// for Russian), so it is not compared here. A directory has no citations: the API's count sentence
// has its own check below.
const SAMPLE: Readonly<Record<ActionKind, Record<string, string | number>>> = {
  'fix-health': { findingKind: 'robots-blocks-ai' },
  'add-llms-txt': {},
  'fix-scan-issue': { scanId: 's1', ruleId: 'SEO-TECH-015' },
  'appear-in-directory': { directoryName: 'Doc.ua', domain: 'doc.ua', citations: 0 },
  'page-for-question': { question: 'How much do dental implants cost?' },
};
const HEALTH_KINDS = [
  'site-unavailable',
  'checker-blocked',
  'robots-blocks-ai',
  'certificate-expiring',
  'certificate-invalid',
  'ttfb-regressed',
  'structured-data-missing',
] as const;

async function loadWebCopy(): Promise<WebCopyModule> {
  return (await import(/* @vite-ignore */ WEB_COPY_URL.href)) as WebCopyModule;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

describe('the API action copy and the web action copy', () => {
  it('say the same title and sentence for every kind, status and language', async () => {
    const web = await loadWebCopy();
    for (const kind of ACTION_KINDS) {
      for (const language of LANGUAGES) {
        const params = SAMPLE[kind];
        if (kind !== 'fix-scan-issue') {
          expect(actionTitle({ kind, params }, language), `${kind}/${language} title`).toBe(
            web.actionTitle({ kind, params }, language),
          );
        }
        for (const status of STATUSES) {
          if (kind === 'fix-scan-issue' && status !== 'open') continue;
          expect(
            actionDescription({ kind, params, status }, language),
            `${kind}/${language}/${status} description`,
          ).toBe(web.actionDescription({ kind, params, status }, language));
        }
      }
    }
  });

  it('say the same for every health finding kind, open and closed', async () => {
    const web = await loadWebCopy();
    for (const findingKind of HEALTH_KINDS) {
      for (const language of LANGUAGES) {
        const params = { findingKind };
        expect(actionTitle({ kind: 'fix-health', params }, language)).toBe(
          web.actionTitle({ kind: 'fix-health', params }, language),
        );
        for (const status of STATUSES) {
          expect(
            actionDescription({ kind: 'fix-health', params, status }, language),
            `${findingKind}/${language}/${status}`,
          ).toBe(web.actionDescription({ kind: 'fix-health', params, status }, language));
        }
      }
    }
  });

  it('name the page of a finding and the host of a found directory alike', async () => {
    const web = await loadWebCopy();
    const items = [
      {
        kind: 'fix-health',
        params: {
          findingKind: 'structured-data-missing',
          url: `https://smile.example/%D1%86/${'long-'.repeat(30)}end?q=1`,
        },
      },
      {
        kind: 'appear-in-directory',
        params: { origin: 'found-in-answers', domain: 'guide.example', directoryName: 'x' },
      },
    ] as const;
    for (const language of LANGUAGES) {
      for (const item of items) {
        expect(actionTitle(item, language)).toBe(web.actionName(item, language));
      }
    }
  });

  it('end a scan issue with the same page', async () => {
    const web = await loadWebCopy();
    const item = {
      kind: 'fix-scan-issue',
      params: { ruleId: 'SEO-TECH-015', targetUrl: 'https://smile.example/a?token=x' },
    } as const;
    // Russian is left out: the API's rule titles are the report's, which has none.
    for (const language of ['en', 'uk'] as const) {
      expect(actionTitle(item, language)).toBe(web.actionName(item, language));
      expect(actionTitle(item, language)).toMatch(/ \(\/a\)$/);
    }
  });

  it('write a dismissed item in the past tense, like a done one, in both', async () => {
    const web = await loadWebCopy();
    const params = { findingKind: 'robots-blocks-ai' };
    for (const language of LANGUAGES) {
      const dismissed = actionDescription(
        { kind: 'fix-health', params, status: 'dismissed' },
        language,
      );
      expect(dismissed).toBe(
        actionDescription({ kind: 'fix-health', params, status: 'done' }, language),
      );
      expect(
        web.actionDescription({ kind: 'fix-health', params, status: 'dismissed' }, language),
      ).toBe(dismissed);
    }
  });

  it('count the answers in the same words, with the plural each language needs', async () => {
    const web = await loadWebCopy();
    for (const language of LANGUAGES) {
      for (const citations of [1, 2, 4, 5, 11, 12, 21, 22, 25]) {
        const sentence = actionDescription(
          {
            kind: 'appear-in-directory',
            params: { directoryName: 'Doc.ua', citations },
            status: 'open',
          },
          language,
        );
        expect(sentence, `${language} ${citations}`).toContain(
          lowerFirst(web.actionsCopy[language].evidence(citations)),
        );
      }
    }
  });

  it('call the robots.txt finding one thing, "assistant crawlers", everywhere', async () => {
    const web = await loadWebCopy();
    const params = { findingKind: 'robots-blocks-ai' };
    const wanted = { en: 'assistant crawlers', uk: 'краулер', ru: 'краулер' } as const;
    for (const language of LANGUAGES) {
      for (const text of [
        actionTitle({ kind: 'fix-health', params }, language),
        web.actionTitle({ kind: 'fix-health', params }, language),
      ]) {
        expect(text).toContain(wanted[language]);
        expect(text).not.toMatch(/\bAI crawlers\b|ШІ-краулер|ИИ-краулер/);
      }
    }
  });

  it('sends a scan issue to the scan’s issues in the account, true in the panel and in the PDF', async () => {
    const web = await loadWebCopy();
    const item = {
      kind: 'fix-scan-issue',
      params: SAMPLE['fix-scan-issue'],
      status: 'open',
    } as const;
    const wanted = {
      en: 'Open the scan’s issues in your account',
      uk: 'Відкрийте проблеми сканування у вашому кабінеті',
      ru: 'Откройте проблемы сканирования в вашем кабинете',
    } as const;
    for (const language of LANGUAGES) {
      expect(actionDescription(item, language)).toContain(wanted[language]);
      expect(web.actionDescription(item, language)).toBe(actionDescription(item, language));
    }
  });
});
