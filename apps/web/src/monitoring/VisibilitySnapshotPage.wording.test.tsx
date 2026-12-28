// The sentences of the free snapshot screen that must say exactly this, in each language.

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetPublicPrices } from '../public-prices';
import type { SnapshotView } from './snapshot-api';
import {
  answeredOnly,
  completed,
  ok,
  refused,
  show,
  stubApi,
  viewWith,
} from './snapshot-page-test-support';
import { visibilitySnapshotCopy } from './visibility-snapshot-copy';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPublicPrices();
});

const CUT_SHORT_SENTENCES = {
  en: {
    failed: 'No answers came back, so this snapshot was not used. You can ask for a new one.',
    failedKept:
      'No answers came back. This snapshot is used: the assistants had already been asked.',
    budget:
      'Our daily limit for free snapshots was reached before any answer came back, so this snapshot was not used. You can ask for a new one after 00:00 UTC.',
    open: 'Paused for maintenance. It will continue.',
    released:
      'Free snapshots were paused before any answer came back, so this snapshot was not used. You can ask for a new one.',
    kept: 'Free snapshots were paused while yours was running, and no answer came back. This snapshot is used.',
    partial:
      'Free snapshots were paused while yours was running; answers came back for 6 of 10 questions.',
    died: 'Answers came back for 6 of 10 questions.',
    providers: 'Some assistants did not answer.',
  },
  uk: {
    failed: 'Відповідей не отримано, тож зріз не використано. Можна замовити новий.',
    failedKept: 'Відповідей не отримано. Цей зріз використано: асистентам уже надіслали запитання.',
    budget:
      'Наш денний ліміт безкоштовних зрізів вичерпався до того, як надійшла хоч одна відповідь, тож цей зріз не використано. Новий можна замовити після 00:00 UTC.',
    open: 'Призупинено на обслуговування. Роботу буде продовжено.',
    released:
      'Безкоштовні зрізи призупинили до того, як надійшла хоч одна відповідь, тож цей зріз не використано. Можна замовити новий.',
    kept: 'Безкоштовні зрізи призупинили, поки ваш зріз виконувався, і відповідей не надійшло. Цей зріз використано.',
    partial:
      'Безкоштовні зрізи призупинили, поки ваш зріз виконувався; відповіді отримано на 6 із 10 запитань.',
    died: 'Відповіді отримано на 6 із 10 запитань.',
    providers: 'Деякі асистенти не відповіли.',
  },
  ru: {
    failed: 'Ответов не получено, поэтому срез не использован. Можно заказать новый.',
    failedKept: 'Ответов не получено. Этот срез использован: ассистентам уже отправили вопросы.',
    budget:
      'Наш дневной лимит бесплатных срезов был исчерпан до того, как пришёл хоть один ответ, поэтому этот срез не использован. Новый можно заказать после 00:00 UTC.',
    open: 'Приостановлено на обслуживание. Работа будет продолжена.',
    released:
      'Бесплатные срезы приостановили до того, как пришёл хоть один ответ, поэтому этот срез не использован. Можно заказать новый.',
    kept: 'Бесплатные срезы приостановили, пока ваш срез выполнялся, и ответов не пришло. Этот срез использован.',
    partial:
      'Бесплатные срезы приостановили, пока ваш срез выполнялся; ответы получены на 6 из 10 вопросов.',
    died: 'Ответы получены на 6 из 10 вопросов.',
    providers: 'Некоторые ассистенты не ответили.',
  },
} as const;

describe.each(['en', 'uk', 'ru'] as const)('a snapshot cut short, in %s', (language) => {
  const said = CUT_SHORT_SENTENCES[language];

  /** Everything the page says about where the snapshot stands. */
  async function linesFor(snapshot: SnapshotView, accountClaimed = true) {
    stubApi({ state: () => ok({ emailVerified: true, accountClaimed, snapshot }) });
    show({ language });
    const heading = await screen.findByRole('heading', { name: new RegExp(snapshot.domain) });
    const lines: string[] = [];
    let next = heading.nextElementSibling;
    while (next instanceof HTMLParagraphElement) {
      lines.push(next.textContent ?? '');
      next = next.nextElementSibling;
    }
    return lines;
  }

  it('says a failure with no answer was not used and offers the form', async () => {
    const snapshot = viewWith({
      status: 'failed',
      statusReason: 'providers',
      questions: answeredOnly(0),
    });
    await expect(linesFor(snapshot, false)).resolves.toEqual([said.failed]);
    const consent = visibilitySnapshotCopy[language].consent;
    expect(screen.getByRole('checkbox', { name: consent })).toBeInTheDocument();
  });

  it.each(['providers', 'budget', 'generation'] as const)(
    'says a kept one with no answer had been asked, whatever stopped it (%s)',
    async (statusReason) => {
      const snapshot = viewWith({ status: 'failed', statusReason, questions: answeredOnly(0) });
      const lines = await linesFor(snapshot, true);
      expect(lines).toEqual([said.failedKept]);
      expect(screen.queryByRole('checkbox')).toBeNull();
    },
  );

  // The daily limit refuses a new one until midnight, so that is what the line says.
  it('says the daily limit stopped a released one and still offers the form', async () => {
    const snapshot = viewWith({
      status: 'failed',
      statusReason: 'budget',
      questions: answeredOnly(0),
    });
    await expect(linesFor(snapshot, false)).resolves.toEqual([said.budget]);
    const consent = visibilitySnapshotCopy[language].consent;
    expect(screen.getByRole('checkbox', { name: consent })).toBeInTheDocument();
  });

  it('says an unfinished one is paused and will continue', async () => {
    const snapshot = viewWith({ status: 'running', statusReason: 'paused' });
    await expect(linesFor(snapshot)).resolves.toEqual([said.open]);
  });

  it.each([
    ['released', false],
    ['kept', true],
  ] as const)('says a paused one with no answer was %s', async (claim, accountClaimed) => {
    const snapshot = viewWith({
      status: 'failed',
      statusReason: 'paused',
      questions: answeredOnly(0),
    });
    await expect(linesFor(snapshot, accountClaimed)).resolves.toEqual([said[claim]]);
    expect(screen.queryByRole('table')).toBeNull();
    // A new one may be asked for at once, or not at all.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(accountClaimed ? 0 : 1);
  });

  it.each([
    ['partial', 'it was paused midway', 'paused', 6],
    ['died', 'its job ended before every question was answered', 'providers', 6],
    ['providers', 'every question got some answer', 'providers', 10],
  ] as const)('says the %s line and shows the results when %s', async (line, _, reason, count) => {
    const snapshot = viewWith({
      status: 'partial',
      statusReason: reason,
      questions: answeredOnly(count),
    });
    await expect(linesFor(snapshot)).resolves.toEqual([said[line]]);
    expect(screen.getAllByRole('row')).toHaveLength(completed.questions.length + 1);
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(3);
  });
});

// The limits count every attempt of the last 30 days, answered or not.
describe.each([
  [
    'en',
    'This network has used up its free snapshots for now. Try again in a few weeks. Attempts that got no answers count too.',
    'This domain and its subdomains have used up their free snapshots for now. Try again in a few weeks. Attempts that got no answers count too.',
  ],
  [
    'uk',
    'З цієї мережі безкоштовні зрізи поки що вичерпано. Спробуйте через кілька тижнів. Спроби без відповідей теж враховуються.',
    'Для цього домену та його піддоменів безкоштовні зрізи поки що вичерпано. Спробуйте через кілька тижнів. Спроби без відповідей теж враховуються.',
  ],
  [
    'ru',
    'Из этой сети бесплатные срезы пока исчерпаны. Попробуйте через несколько недель. Попытки без ответов тоже учитываются.',
    'Для этого домена и его поддоменов бесплатные срезы пока исчерпаны. Попробуйте через несколько недель. Попытки без ответов тоже учитываются.',
  ],
] as const)('the limit refusals in %s', (language, fromNetwork, forDomain) => {
  it.each([
    ['SNAPSHOT_IP_LIMIT', fromNetwork],
    ['SNAPSHOT_DOMAIN_LIMIT', forDomain],
  ])('say for %s that attempts without answers count', async (code, message) => {
    stubApi({ create: () => refused(429, code) });
    show({ language });
    const wording = visibilitySnapshotCopy[language];
    fireEvent.click(await screen.findByRole('checkbox', { name: wording.consent }));
    const send = screen.getByRole('button', { name: wording.submit });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });
});
