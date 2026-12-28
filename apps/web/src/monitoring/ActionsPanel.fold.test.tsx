import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActionItemView, ActionsListResponse } from './actions-api';
import { envelope, refusal, sample, stubApi, withItem, withList } from './actions-test-support';
import { actionDescription, actionsCopy } from './actions-copy';
import { ActionsPanel } from './ActionsPanel';
import { reportsCopy } from './reports-copy';

const en = actionsCopy.en;
const uk = actionsCopy.uk;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a capped open list (M3)', () => {
  /** `count` open warnings with ids act_many_0 ...: the first three stay in view. */
  function manyOpen(count: number, severity: ActionItemView['severity'] = 'warning') {
    return Array.from({ length: count }, (_, index) => ({
      ...withItem('act_robots', {}),
      id: `act_many_${index}`,
      severity,
      params: { findingKind: 'robots-blocks-ai', agents: `bot${index}` },
    }));
  }
  const rowOf = (id: string) => document.getElementById(`action-status-${id}`) as HTMLElement;

  it('shows three open items and folds the rest behind "Show N more open items"', async () => {
    stubApi(withList({ items: manyOpen(7) }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const summary = await screen.findByText('Show 4 more open items');
    const fold = summary.closest('details') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    for (const id of ['act_many_0', 'act_many_1', 'act_many_2']) {
      expect(rowOf(id).closest('details')).toBeNull();
    }
    for (const id of ['act_many_3', 'act_many_6']) expect(rowOf(id).closest('details')).toBe(fold);
    fireEvent.click(summary);
    expect(fold.open).toBe(true);
  });

  it('keeps the ranking: the most severe items fill the view first', async () => {
    const items = [...manyOpen(3, 'info'), ...manyOpen(4, 'critical').map(renamed)];
    function renamed(item: ActionItemView, index: number): ActionItemView {
      return { ...item, id: `act_crit_${index}` };
    }
    stubApi(withList({ items }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const fold = (await screen.findByText('Show 4 more open items')).closest('details');
    expect(rowOf('act_crit_0').closest('details')).toBeNull();
    expect(rowOf('act_crit_2').closest('details')).toBeNull();
    expect(rowOf('act_crit_3').closest('details')).toBe(fold);
    expect(rowOf('act_many_0').closest('details')).toBe(fold);
  });

  it('draws no fold for three open items or fewer', async () => {
    stubApi(withList({ items: manyOpen(3) }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(en.severityHeading('warning', 3));
    expect(screen.queryByText(/^Show \d+ more/)).toBeNull();
  });

  it('puts the count in the right plural in every language', () => {
    expect(en.showMoreSummary(1)).toBe('Show 1 more open item');
    expect(en.showMoreSummary(4)).toBe('Show 4 more open items');
    const forms = (language: 'uk' | 'ru') =>
      [1, 2, 5, 11, 21, 22].map((count) => actionsCopy[language].showMoreSummary(count));
    expect(forms('uk')).toEqual([
      'Показати ще 1 відкритий пункт',
      'Показати ще 2 відкриті пункти',
      'Показати ще 5 відкритих пунктів',
      'Показати ще 11 відкритих пунктів',
      'Показати ще 21 відкритий пункт',
      'Показати ще 22 відкриті пункти',
    ]);
    expect(forms('ru')).toEqual([
      'Показать ещё 1 открытый пункт',
      'Показать ещё 2 открытых пункта',
      'Показать ещё 5 открытых пунктов',
      'Показать ещё 11 открытых пунктов',
      'Показать ещё 21 открытый пункт',
      'Показать ещё 22 открытых пункта',
    ]);
  });

  it('opens the fold before it focuses an item that Reopen sent into it', async () => {
    const reopened = withItem('act_llms', {
      status: 'open',
      doneAt: null,
      openSince: '2027-01-19T10:00:00.000Z',
      impact: null,
    });
    const items = [...manyOpen(3, 'critical'), withItem('act_llms', {})];
    stubApi(withList({ items }), () => envelope(reopened));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: en.commandFor('reopen', 'Consider adding an llms.txt file'),
      }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_llms'));
    const fold = document.activeElement?.closest('details') as HTMLDetailsElement;
    expect(fold.classList.contains('actions__more')).toBe(true);
    expect(fold.open).toBe(true);
    await waitFor(() =>
      expect(document.querySelector('p.sr-only[aria-live="polite"]')?.textContent).toBe(
        'Reopened: Consider adding an llms.txt file',
      ),
    );
  });

  it('marks an item in the fold done, opens the closed list and announces it', async () => {
    const done = {
      ...manyOpen(5)[4]!,
      status: 'done' as const,
      openSince: null,
      doneAt: '2027-01-19T10:00:00.000Z',
    };
    stubApi(withList({ items: manyOpen(5) }), () => envelope(done));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const title = 'Your robots.txt blocks assistant crawlers';
    const buttons = await screen.findAllByRole('button', { name: en.commandFor('done', title) });
    fireEvent.click(buttons[4]!);
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_many_4'));
    const closed = document.activeElement?.closest('details') as HTMLDetailsElement;
    expect(closed.open).toBe(true);
    expect(closed.classList.contains('actions__more')).toBe(false);
    await waitFor(() =>
      expect(document.querySelector('p.sr-only[aria-live="polite"]')?.textContent).toBe(
        `Marked done: ${title}`,
      ),
    );
  });
});

describe('the reload after a stale answer (R1, R2, R3)', () => {
  const robotsTitle = 'Your robots.txt blocks assistant crawlers';
  const liveText = () => document.querySelector('p.sr-only[aria-live="polite"]')?.textContent;

  /** The first list is `first`, every later one `later` (a list, or null for a failing reload). */
  function stubReloads(
    first: ActionsListResponse,
    later: ActionsListResponse | null,
    refuse: Response,
  ) {
    let reads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') !== 'GET') return refuse;
        reads += 1;
        if (reads === 1) return envelope(first);
        return later === null ? refusal(500, 'X') : envelope(later);
      }),
    );
  }

  it('R1: a 404 says the item is gone in the live region and focuses the heading', async () => {
    const without = withList({ items: sample.items.filter((item) => item.id !== 'act_robots') });
    stubReloads(sample, without, refusal(404, 'NOT_FOUND'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    await waitFor(() => expect(liveText()).toBe(en.errors.NOT_FOUND));
    await waitFor(() => expect(document.activeElement?.id).toBe('monitoring-actions'));
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    expect(screen.queryByText(robotsTitle)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('R2: a conflict that moved the item to the closed list opens it, message in view', async () => {
    const moved = withList({
      items: sample.items.map((item) =>
        item.id === 'act_robots'
          ? { ...item, status: 'done' as const, openSince: null, doneAt: '2027-01-19T09:00:00Z' }
          : item,
      ),
    });
    stubReloads(sample, moved, refusal(409, 'ACTION_STATUS_CONFLICT'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_robots'));
    const closed = document.activeElement?.closest('details') as HTMLDetailsElement;
    expect(closed.open).toBe(true);
    expect(closed.classList.contains('actions__more')).toBe(false);
    expect(within(closed).getByRole('alert').textContent).toContain(
      en.errors.ACTION_STATUS_CONFLICT,
    );
  });

  it('R3: a reload that fails keeps the list on screen with a small note, not the load error', async () => {
    stubReloads(sample, null, refusal(409, 'ACTION_STATUS_CONFLICT'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) }),
    );
    await screen.findByText(en.refreshFailed);
    expect(screen.getByText(robotsTitle)).toBeTruthy();
    expect(document.querySelector('.dash-load-error')).toBeNull();
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
    // The conflict message stays with its item.
    expect(screen.getByRole('alert').textContent).toContain(en.errors.ACTION_STATUS_CONFLICT);
    await waitFor(() => expect(liveText()).toBe(en.refreshFailed));
  });
});

describe('a used-up FAQ month (R5)', () => {
  it('removes the FAQ button from the list once the dialog is closed', async () => {
    stubApi(sample, () => refusal(409, 'DRAFT_LIMIT'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const title = 'Add a page that answers: How much do dental implants cost in Kyiv?';
    fireEvent.click(await screen.findByRole('button', { name: en.draftButtonFor('faq', title) }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate draft' }));
    await within(dialog).findByRole('alert');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: en.draftButtonFor('faq', title) })).toBeNull();
    expect(screen.getByRole('button', { name: en.draftButtonFor('schema', title) })).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_question'));
  });
});

describe('a failed FAQ draft that was counted', () => {
  it('lowers the list counter: the last slot used by a failure removes the FAQ button', async () => {
    stubApi(withList({ draftsLeftThisMonth: 1 }), () => refusal(502, 'DRAFT_FAILED'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const title = 'Add a page that answers: How much do dental implants cost in Kyiv?';
    fireEvent.click(await screen.findByRole('button', { name: en.draftButtonFor('faq', title) }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate draft' }));
    await within(dialog).findByRole('alert');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: en.draftButtonFor('faq', title) })).toBeNull();
    expect(screen.getByRole('button', { name: en.draftButtonFor('schema', title) })).toBeTruthy();
  });
});

describe('the dates on an item', () => {
  const statusOf = (id: string) => document.getElementById(`action-status-${id}`)?.textContent;

  it('says "Dismissed on <date>" for a dismissed item, as it says it for a done one', async () => {
    const dismissed = withItem('act_robots', {
      status: 'dismissed',
      openSince: null,
      dismissedAt: '2027-01-20T09:00:00.000Z',
    });
    const doneItem = withItem('act_llms', {
      status: 'done',
      doneAt: '2027-01-20T09:00:00.000Z',
    });
    stubApi(withList({ items: [dismissed, doneItem] }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(/Dismissed on/);
    expect(statusOf('act_robots')).toBe('Dismissed on 20 Jan 2027');
    expect(statusOf('act_llms')).toBe('Marked done on 20 Jan 2027');
  });

  it.each([
    { sent: 'a null date', dismissedAt: null },
    // The API of the previous release, still serving during a deploy.
    { sent: 'no date field', dismissedAt: undefined as unknown as null },
  ])('says just "Dismissed" for $sent, and in uk and ru reads the date too', async (old) => {
    const bare = withItem('act_robots', {
      status: 'dismissed',
      openSince: null,
      dismissedAt: old.dismissedAt,
    });
    stubApi(withList({ items: [bare] }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Dismissed');
    expect(statusOf('act_robots')).toBe('Dismissed');
    expect(actionsCopy.uk.status('dismissed', '20 січ. 2027')).toBe('Відхилено 20 січ. 2027');
    expect(actionsCopy.ru.status('dismissed', '20 янв. 2027')).toBe('Отклонено 20 янв. 2027');
  });

  it('keeps the year mark with its year in the source date, in uk and ru', async () => {
    for (const language of ['uk', 'ru'] as const) {
      const mark = language === 'uk' ? 'р.' : 'г.';
      stubApi(sample);
      const { unmount } = render(<ActionsPanel language={language} siteId="site_1" />);
      await waitFor(() => expect(document.querySelector('.actions__source')).not.toBeNull());
      const sources = [...document.querySelectorAll('.actions__source')].map(
        (node) => node.textContent ?? '',
      );
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) {
        expect(source).toContain(`\u00A0${mark}`);
        expect(source).not.toContain(` ${mark}`);
      }
      unmount();
      cleanup();
    }
  });
});

describe('the copy of the review round (L5)', () => {
  it('counts the days left with a verb that agrees, in uk and ru', () => {
    const item = (daysLeft: number) =>
      withItem('act_robots', {
        kind: 'fix-health',
        params: { findingKind: 'certificate-expiring', daysLeft },
      });
    const detail = (language: 'en' | 'uk' | 'ru', days: number) =>
      actionsCopy[language].detail(item(days));
    expect([1, 2, 5, 11, 21].map((days) => detail('uk', days))).toEqual([
      'Залишився 1 день',
      'Залишилось 2 дні',
      'Залишилось 5 днів',
      'Залишилось 11 днів',
      'Залишився 21 день',
    ]);
    expect([1, 3, 5, 12].map((days) => detail('ru', days))).toEqual([
      'Остался 1 день',
      'Осталось 3 дня',
      'Осталось 5 дней',
      'Осталось 12 дней',
    ]);
    expect(detail('en', 1)).toBe('1 day left');
  });

  it('words the not-yet-seen line and the load error naturally', () => {
    expect(uk.notSeenSince('10 бер.')).toBe('Поки не видно у відповідях з 10 бер.');
    expect(en.loadFailed).toBe('Could not load the list of fixes.');
    expect(uk.loadFailed).toBe('Не вдалося завантажити список виправлень.');
    expect(actionsCopy.ru.loadFailed).toBe('Не удалось загрузить список исправлений.');
  });

  it.each([
    [
      'uk',
      'Джерело: Місячне сканування',
      'місячним скануванням',
      'Знайдено місячним скануванням.',
      'Місячне сканування',
      /щомісячн|скан(ом|у)?(?![а-яіїєґ’])/i,
    ],
    [
      'ru',
      'Источник: Месячное сканирование',
      'месячному сканированию',
      'Найдено месячным сканированием.',
      'Месячное сканирование',
      /ежемесячн|скан(ом|у|а)?(?![а-яё])/i,
    ],
  ] as const)(
    'uses one term for the monthly scan in %s: source, intro, description and limit label',
    (language, source, inIntro, inDescription, inLabel, otherTerm) => {
      const words = actionsCopy[language];
      const description = actionDescription(
        {
          kind: 'fix-scan-issue',
          params: { scanId: 's1', ruleId: 'SEO-TECH-015' },
          status: 'open',
        },
        language,
      );
      const label = reportsCopy[language].requestLimit(50);
      expect(words.source('grant-scan', null)).toBe(source);
      expect(words.intro).toContain(inIntro);
      expect(description).toContain(inDescription);
      expect(label.startsWith(inLabel)).toBe(true);
      const all = [words.source('grant-scan', null), words.intro, description, label].join(' ');
      expect(all).not.toMatch(otherTerm);
    },
  );
});

describe('what jsdom cannot lay out (M1, M2, L4, L7)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-actions.css'), 'utf8');

  it('M1: beats the shared dialog margin and keeps one scroll area with the footer in view', () => {
    // base.css loads last: `.window--dialog` (one class) would win over a lone `.actions-draft`.
    expect(css).not.toMatch(/^\.actions-draft \{/m);
    const rule = /\.window\.actions-draft \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/margin: 0 auto;/);
    expect(rule).toMatch(/overflow: hidden;/);
    const fit = 'max(24px, var(--safe-top) + var(--safe-bottom)) - 24px);';
    // The vh line is a fallback for browsers without dvh; the dvh line right after it wins.
    expect(rule).toContain(`max-height: calc(100vh - ${fit}\n  max-height: calc(100dvh - ${fit}`);
    expect(css).toMatch(/\.actions-draft__body \{[^}]*overflow-y: auto;/);
    expect(css).toMatch(/\.actions-draft__footer \{[^}]*flex: none;/);
  });

  it('M2: the load-error button keeps its words whole and drops under the message', () => {
    expect(css).toMatch(/\.actions \.dash-load-error \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(
      /\.actions \.dash-load-error > \.button \{[^}]*flex: none;[^}]*overflow-wrap: normal;/,
    );
  });

  it('L4: the dismiss button of an item alert is as wide as its words', () => {
    expect(css).toMatch(/\.alert\.actions__error \.button \{[^}]*justify-self: start;/);
  });

  it('L7: the textarea has the same dotted 2px ring as the other controls', () => {
    expect(css).toMatch(
      /\.actions-draft__text:focus-visible \{[^}]*outline: 2px dotted var\(--selection\);/,
    );
  });
});
