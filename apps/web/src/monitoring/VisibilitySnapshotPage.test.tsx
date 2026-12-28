import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from '../api';
import { resetPublicPrices } from '../public-prices';
import type { SnapshotState, SnapshotView } from './snapshot-api';
import {
  SNAPSHOT_POLL_LIMIT_MS,
  SNAPSHOT_POLL_MS,
  VisibilitySnapshotPage,
  type VisibilitySnapshotPageProps,
} from './VisibilitySnapshotPage';
import { visibilitySnapshotCopy } from './visibility-snapshot-copy';
import { formatDate } from '../format-date';

const SAMPLE_PATH = '../api/src/monitoring/snapshot/fixtures/snapshot.sample.json';
const { snapshot: completed } = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as { readonly snapshot: SnapshotView };

const copy = visibilitySnapshotCopy.en;
const PROFILES: readonly SiteProfile[] = [
  { id: 'clinic', name: 'Clinic', domain: 'https://clinic.example', language: 'uk' },
  { id: 'shop', name: 'Shop', domain: 'https://shop.pl' },
];
const FRESH: SnapshotState = { emailVerified: true, accountClaimed: false, snapshot: null };

/** A snapshot in another state than the sample's. */
function viewWith(change: Partial<SnapshotView>): SnapshotView {
  return { ...completed, ...change };
}

const ok = (data: unknown, status = 200) =>
  Response.json({ success: true, data, error: null }, { status });
const refused = (status: number, code: string, data: unknown = null) =>
  Response.json({ success: false, data, error: { code, message: 'raw server text' } }, { status });

interface Api {
  readonly state?: () => Response;
  readonly view?: () => Response;
  readonly create?: () => Response | Promise<Response>;
  readonly isOffered?: boolean;
}

function stubApi(api: Api = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input);
    if (pathname === '/billing/prices') {
      const subscriptions = { tiers: [], snapshotAvailable: api.isOffered ?? true };
      return ok({ plans: [], subscriptions });
    }
    if (pathname === '/monitoring/subscription') {
      return ok({ terms: { renewalTermsVersion: 'r1', noticeVersion: 'notice-9' } });
    }
    if (pathname === '/monitoring/snapshot' && init?.method === 'POST') {
      return (api.create ?? (() => ok({ snapshot: viewWith({ status: 'queued' }) }, 202)))();
    }
    if (pathname === '/monitoring/snapshot') return (api.state ?? (() => ok(FRESH)))();
    return (api.view ?? (() => ok({ snapshot: completed })))();
  });
  vi.stubGlobal('fetch', fetchMock);
  const requests = (path: string, method = 'GET') =>
    fetchMock.mock.calls.filter(
      ([input, init]) => new URL(input).pathname === path && (init?.method ?? 'GET') === method,
    );
  return { fetchMock, requests };
}

function show(change: Partial<VisibilitySnapshotPageProps> = {}) {
  const props: VisibilitySnapshotPageProps = {
    language: 'en',
    profiles: PROFILES,
    profilesFailed: false,
    onReloadProfiles: vi.fn(),
    onManageSites: vi.fn(),
    onResendVerification: vi.fn(),
    ...change,
  };
  render(<VisibilitySnapshotPage {...props} />);
  return props;
}

const text = () => document.body.textContent ?? '';
const submitButton = () => screen.getByRole('button', { name: copy.submit });
/** The one live region of the page. */
const announced = () => screen.getByRole('status');
const resultHeading = () => screen.getByRole('heading', { level: 3 });

/** Fills the form and sends it, once the notice version has arrived. */
async function sendForm() {
  fireEvent.click(await screen.findByRole('checkbox', { name: copy.consent }));
  await waitFor(() => expect(submitButton()).toBeEnabled());
  fireEvent.click(submitButton());
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetPublicPrices();
});

describe('who may ask for a snapshot', () => {
  it('asks to confirm the email first and offers to send the link again', async () => {
    stubApi({ state: () => ok({ ...FRESH, emailVerified: false }) });
    const props = show();
    fireEvent.click(await screen.findByRole('button', { name: copy.resend }));
    expect(props.onResendVerification).toHaveBeenCalledOnce();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says the account has had its snapshot and offers the subscription', async () => {
    stubApi({ state: () => ok({ ...FRESH, accountClaimed: true }) });
    show();
    expect(await screen.findByText(copy.used)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.subscribe })).toHaveAttribute(
      'href',
      '/monitoring/subscription',
    );
  });

  it('asks for a site when there is none', async () => {
    stubApi();
    const props = show({ profiles: [] });
    fireEvent.click(await screen.findByRole('button', { name: copy.addSite }));
    expect(props.onManageSites).toHaveBeenCalledOnce();
  });

  it('offers to read the sites again when they could not be loaded', async () => {
    stubApi();
    const props = show({ profiles: [], profilesFailed: true });
    fireEvent.click(await screen.findByRole('button', { name: copy.retry }));
    expect(props.onReloadProfiles).toHaveBeenCalledOnce();
  });

  it.each([
    ['the server has no such address', { state: () => refused(404, 'NOT_FOUND') }],
    ['the offer no longer includes it', { isOffered: false }],
  ])('says it is not available when %s', async (_, api) => {
    stubApi(api);
    show();
    expect(await screen.findByText(copy.unavailable)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.pricingLink })).toHaveAttribute(
      'href',
      '/pricing',
    );
  });

  it('offers a retry when the state cannot be read', async () => {
    let answer = () => refused(500, 'INTERNAL');
    stubApi({ state: () => answer() });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.loadFailed);
    answer = () => ok(FRESH);
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(await screen.findByRole('checkbox', { name: copy.consent })).toBeInTheDocument();
  });
});

describe('the request form', () => {
  it('cannot be sent without the consent', async () => {
    const api = stubApi();
    show();
    await screen.findByRole('checkbox', { name: copy.consent });
    await waitFor(() => expect(api.requests('/monitoring/subscription')).toHaveLength(1));
    expect(submitButton()).toBeDisabled();
    expect(api.requests('/monitoring/snapshot', 'POST')).toHaveLength(0);
  });

  it('offers Polish only for a .pl site', async () => {
    stubApi();
    show();
    await screen.findByRole('checkbox', { name: copy.consent });
    const language = screen.getByRole('combobox', { name: new RegExp(copy.languageLabel) });
    expect(language).toHaveValue('uk');
    expect(language).not.toHaveTextContent('Polish');
    fireEvent.change(screen.getByRole('combobox', { name: copy.siteLabel }), {
      target: { value: 'shop' },
    });
    expect(language).toHaveTextContent('Polish');
  });

  it('sends the site, the language and the consent once, then shows the queued snapshot', async () => {
    const api = stubApi({ view: () => ok({ snapshot: viewWith({ status: 'queued' }) }) });
    show();
    await sendForm();
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(announced()).toHaveTextContent(copy.queued));
    const posts = api.requests('/monitoring/snapshot', 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0]?.[1]?.body))).toEqual({
      siteProfileId: 'clinic',
      marketLanguage: 'uk',
      consent: { providers: ['openai', 'perplexity'], noticeVersion: 'notice-9' },
    });
  });

  it('shows the date of a used domain and nothing else', async () => {
    stubApi({
      create: () => refused(409, 'SNAPSHOT_DOMAIN_USED', { claimedAt: '2027-01-05T09:00:00.000Z' }),
    });
    show();
    await sendForm();
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.domainUsed('5 January 2027'));
    expect(screen.getByRole('link', { name: copy.subscribe })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(text()).not.toContain(completed.brandName);
  });

  it.each([
    [429, 'SNAPSHOT_IP_LIMIT'],
    [429, 'SNAPSHOT_DOMAIN_LIMIT'],
    [503, 'SNAPSHOT_PAUSED'],
    [429, 'RATE_LIMITED'],
    [422, 'PROFILE_INCOMPLETE'],
  ])('explains a %i %s refusal in its own words', async (status, code) => {
    stubApi({ create: () => refused(status, code) });
    show();
    await sendForm();
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.refusals[code]!);
    expect(text()).not.toContain('raw server text');
  });

  it('gives the next UTC midnight for the daily limit', async () => {
    stubApi({ create: () => refused(503, 'SNAPSHOT_DAILY_LIMIT') });
    show();
    await sendForm();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Try again after');
  });

  it('links an incomplete profile to where it is edited', async () => {
    stubApi({ create: () => refused(422, 'PROFILE_INCOMPLETE') });
    const props = show();
    await sendForm();
    fireEvent.click(await screen.findByRole('button', { name: copy.editSite }));
    expect(props.onManageSites).toHaveBeenCalledOnce();
  });

  it('reads the state again when the account turns out to have used its snapshot', async () => {
    let state = FRESH;
    stubApi({
      state: () => ok(state),
      create: () => {
        state = { ...FRESH, accountClaimed: true };
        return refused(409, 'SNAPSHOT_USED');
      },
    });
    show();
    await sendForm();
    expect(await screen.findByText(copy.used)).toBeInTheDocument();
  });
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('an unfinished snapshot', () => {
  const running: SnapshotState = {
    emailVerified: true,
    accountClaimed: true,
    snapshot: viewWith({ status: 'running' }),
  };

  async function startPolling(view: () => Response) {
    vi.useFakeTimers();
    let state = running;
    const api = stubApi({ state: () => ok(state), view });
    show();
    await pass(0);
    expect(screen.getByRole('status')).toHaveTextContent(copy.running);
    const finish = () => {
      state = { ...running, snapshot: completed };
    };
    const polls = () => api.requests(`/monitoring/snapshot/${completed.id}`).length;
    return { finish, polls };
  }

  it('is read every few seconds until it finishes, then not again', async () => {
    let isDone = false;
    const { finish, polls } = await startPolling(() =>
      ok({ snapshot: isDone ? completed : viewWith({ status: 'running' }) }),
    );
    await pass(SNAPSHOT_POLL_MS);
    expect(polls()).toBe(1);
    isDone = true;
    finish();
    await pass(SNAPSHOT_POLL_MS);
    expect(screen.getByRole('table')).toBeInTheDocument();
    await pass(SNAPSHOT_POLL_MS * 4);
    expect(polls()).toBe(2);
  });

  it('keeps asking through a failed read', async () => {
    const { polls } = await startPolling(() => refused(500, 'INTERNAL'));
    await pass(SNAPSHOT_POLL_MS * 3);
    expect(polls()).toBe(3);
  });

  it('stops after fifteen minutes and says to come back', async () => {
    const { polls } = await startPolling(() => ok({ snapshot: viewWith({ status: 'running' }) }));
    expect(screen.queryByRole('button', { name: copy.checkAgain })).toBeNull();
    await pass(SNAPSHOT_POLL_LIMIT_MS);
    expect(screen.getByRole('status')).toHaveTextContent(copy.stillWorking);
    const atStop = polls();
    await pass(SNAPSHOT_POLL_MS * 4);
    expect(polls()).toBe(atStop);
  });

  it('asks again from the Check again button and keeps focus on the result', async () => {
    const { polls } = await startPolling(() => ok({ snapshot: viewWith({ status: 'running' }) }));
    await pass(SNAPSHOT_POLL_LIMIT_MS);
    const atStop = polls();
    fireEvent.click(screen.getByRole('button', { name: copy.checkAgain }));
    await pass(SNAPSHOT_POLL_MS * 2);
    expect(polls()).toBe(atStop + 2);
    expect(screen.queryByRole('button', { name: copy.checkAgain })).toBeNull();
    expect(document.activeElement).toBe(resultHeading());
  });

  it('announces that the snapshot is ready once it finishes', async () => {
    const { finish } = await startPolling(() => ok({ snapshot: completed }));
    expect(announced()).not.toHaveTextContent(copy.ready);
    finish();
    await pass(SNAPSHOT_POLL_MS);
    expect(announced()).toHaveTextContent(copy.ready);
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('says a paused one will continue', async () => {
    stubApi({
      state: () =>
        ok({ ...running, snapshot: viewWith({ status: 'queued', statusReason: 'paused' }) }),
    });
    show();
    await waitFor(() => expect(announced()).toHaveTextContent(copy.paused));
  });
});

describe('a finished snapshot', () => {
  const showState = async (snapshot: SnapshotView, accountClaimed = true) => {
    stubApi({ state: () => ok({ emailVerified: true, accountClaimed, snapshot }) });
    show();
    await screen.findByRole('heading', { name: new RegExp(snapshot.domain) });
  };

  it('shows the counts, the questions, who is named and what is cited', async () => {
    await showState(completed);
    expect(text()).toContain('Mentioned in 4 of 10 ChatGPT answers.');
    expect(text()).toContain('Mentioned in 2 of 10 Perplexity answers.');
    expect(screen.getAllByRole('row')).toHaveLength(completed.questions.length + 1);
    for (const { name } of completed.summary.namedInstead) expect(text()).toContain(name);
    for (const { domain } of completed.summary.citedDomains) expect(text()).toContain(domain);
    expect(text()).toContain('One answer per question and assistant on 20 January 2027.');
    expect(text()).toContain('gpt-6-luna');
    expect(screen.getByRole('link', { name: copy.subscribe })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('counts the questions asked when the daily limit cut it short', async () => {
    const questions = completed.questions.map((question, index) =>
      index < 6
        ? question
        : {
            ...question,
            results: question.results.map((cell) => ({
              ...cell,
              outcome: 'no-answer' as const,
              position: null,
            })),
          },
    );
    await showState(viewWith({ status: 'partial', statusReason: 'budget', questions }));
    expect(text()).toContain(copy.partialBudget(6, 10));
    expect(text()).toContain('Mentioned in 4 of 10 ChatGPT answers.');
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('says some assistants did not answer, and still shows what was found', async () => {
    await showState(viewWith({ status: 'partial', statusReason: 'providers' }));
    expect(text()).toContain(copy.partialProviders);
    expect(text()).toContain('Mentioned in 4 of 10 ChatGPT answers.');
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('heads each row with its question and each section below the result title', async () => {
    await showState(completed);
    for (const { text: question } of completed.questions) {
      expect(screen.getByRole('rowheader', { name: question })).toHaveAttribute('scope', 'row');
    }
    const sections = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(sections).toEqual([copy.questionsTitle, copy.namedTitle, copy.citedTitle]);
  });

  // Nothing changed while the visitor was here, so there is nothing to announce.
  it('announces nothing for a result that was already there', async () => {
    await showState(completed);
    expect(announced()).toBeEmptyDOMElement();
    expect(document.activeElement).not.toBe(resultHeading());
  });

  it('says a failed snapshot that was kept is used', async () => {
    await showState(viewWith({ status: 'failed', statusReason: 'providers' }));
    expect(text()).toContain(copy.failedKept);
    expect(screen.getByRole('link', { name: copy.pricingLink })).toHaveAttribute(
      'href',
      '/pricing',
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  // The API gives the claims back with the failure, so the same day is not a reason to wait.
  it('offers the form again at once after a released failure', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-20T10:01:00.000Z'));
    await showState(viewWith({ status: 'failed', statusReason: 'generation' }), false);
    expect(text()).toContain(copy.failedReleased);
    expect(screen.queryByRole('link', { name: copy.pricingLink })).toBeNull();
    expect(screen.getByRole('checkbox', { name: copy.consent })).toBeInTheDocument();
  });
});

/** The sample with its answers kept for the first `answered` questions only. */
function answeredOnly(answered: number): SnapshotView['questions'] {
  return completed.questions.map((question, index) =>
    index < answered
      ? question
      : {
          ...question,
          results: question.results.map((cell) => ({
            ...cell,
            outcome: 'no-answer' as const,
            position: null,
          })),
        },
  );
}

const CUT_SHORT_SENTENCES = {
  en: {
    failed: 'No answers came back, so this snapshot was not used. You can ask for a new one.',
    open: 'Paused for maintenance. It will continue.',
    released:
      'Free snapshots were paused before any answer came back, so this snapshot was not used. You can ask for a new one once snapshots are back.',
    kept: 'Free snapshots were paused while yours was being asked, and no answer came back. This snapshot is used.',
    partial:
      'Free snapshots were paused while yours was running; answers came back for 6 of 10 questions.',
    died: 'Answers came back for 6 of 10 questions.',
    providers: 'Some assistants did not answer.',
  },
  uk: {
    failed: 'Відповідей не отримано, тож зріз не використано. Можна замовити новий.',
    open: 'Призупинено на обслуговування. Роботу буде продовжено.',
    released:
      'Безкоштовні зрізи призупинили до того, як надійшла хоч одна відповідь, тож цей зріз не використано. Новий можна замовити, коли зрізи знову запрацюють.',
    kept: 'Безкоштовні зрізи призупинили, поки ваш зріз виконувався, і відповідей не надійшло. Цей зріз використано.',
    partial:
      'Безкоштовні зрізи призупинили, поки ваш зріз виконувався; відповіді отримано на 6 із 10 запитань.',
    died: 'Відповіді отримано на 6 із 10 запитань.',
    providers: 'Деякі асистенти не відповіли.',
  },
  ru: {
    failed: 'Ответов не получено, поэтому срез не использован. Можно заказать новый.',
    open: 'Приостановлено на обслуживание. Работа будет продолжена.',
    released:
      'Бесплатные срезы приостановили до того, как пришёл хоть один ответ, поэтому этот срез не использован. Новый можно заказать, когда срезы снова заработают.',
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

describe('keyboard focus around the request', () => {
  it('moves to the result heading once the snapshot is created', async () => {
    let state = FRESH;
    stubApi({
      state: () => ok(state),
      create: () => {
        state = { ...FRESH, accountClaimed: true, snapshot: completed };
        return ok({ snapshot: completed }, 202);
      },
    });
    show();
    // The same region all along: one that is mounted anew with its text is not read out.
    const region = announced();
    await sendForm();
    await waitFor(() => expect(document.activeElement).toBe(resultHeading()));
    expect(announced()).toHaveTextContent(copy.ready);
    expect(announced()).toBe(region);
  });

  // A disabled button drops focus to the page, so while sending it is only marked as such.
  it('leaves the button focusable while the request is on its way', async () => {
    let answer: (response: Response) => void = () => undefined;
    const api = stubApi({ create: () => new Promise((resolve) => (answer = resolve)) });
    show();
    fireEvent.click(await screen.findByRole('checkbox', { name: copy.consent }));
    await waitFor(() => expect(submitButton()).toBeEnabled());
    const button = submitButton();
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveTextContent(copy.submitting);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(api.requests('/monitoring/snapshot', 'POST')).toHaveLength(1);
    await act(async () => answer(refused(429, 'RATE_LIMITED')));
    expect(document.activeElement).toBe(screen.getByRole('alert'));
  });

  it('moves to the page heading when the form is replaced', async () => {
    let state = FRESH;
    stubApi({
      state: () => ok(state),
      create: () => {
        state = { ...FRESH, emailVerified: false };
        return refused(403, 'EMAIL_NOT_VERIFIED');
      },
    });
    const props = show();
    await sendForm();
    fireEvent.click(await screen.findByRole('button', { name: copy.resend }));
    expect(props.onResendVerification).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { name: copy.verifyTitle })).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: copy.pageTitle }));
  });

  // Each retry button goes away with what it retries, so focus leaves it for the heading first.
  const pageHeading = () => screen.getByRole('heading', { name: copy.pageTitle });
  const pressRetry = async () => {
    const button = await screen.findByRole('button', { name: copy.retry });
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(pageHeading());
    return button;
  };

  it('keeps focus on the page when the state is read again', async () => {
    let answers = 0;
    stubApi({ state: () => (answers++ === 0 ? refused(500, 'INTERNAL') : ok(FRESH)) });
    show();
    const button = await pressRetry();
    expect(button).not.toBeInTheDocument();
    expect(await screen.findByRole('checkbox', { name: copy.consent })).toBeInTheDocument();
    expect(document.activeElement).toBe(pageHeading());
  });

  it('keeps focus on the page when the processing notice is read again', async () => {
    const api = stubApi();
    const answer = api.fetchMock.getMockImplementation()!;
    let answers = 0;
    api.fetchMock.mockImplementation(async (input, init) =>
      new URL(input).pathname === '/monitoring/subscription' && answers++ === 0
        ? refused(500, 'INTERNAL')
        : answer(input, init),
    );
    show();
    const button = await pressRetry();
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(document.activeElement).toBe(pageHeading());
  });

  it('keeps focus on the page when the sites are read again', async () => {
    stubApi();
    const props = show({ profiles: [], profilesFailed: true });
    await pressRetry();
    expect(props.onReloadProfiles).toHaveBeenCalledOnce();
  });

  it('offers no second resend button while the workspace banner offers one', async () => {
    stubApi({ state: () => ok({ ...FRESH, emailVerified: false }) });
    show({ hasVerifyBanner: true });
    expect(await screen.findByText(copy.verifyBody)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.resend })).toBeNull();
  });
});

describe('what a refusal says', () => {
  it('explains a request the server did not accept', async () => {
    stubApi({ create: () => refused(400, 'VALIDATION') });
    show();
    await sendForm();
    expect((await screen.findByRole('alert')).textContent).toBe(copy.refusals.VALIDATION);
  });

  it('reads the sites again when the chosen one is gone', async () => {
    stubApi({ create: () => refused(404, 'NOT_FOUND') });
    const props = show();
    await sendForm();
    expect((await screen.findByRole('alert')).textContent).toBe(copy.refusals.NOT_FOUND);
    expect(props.onReloadProfiles).toHaveBeenCalledOnce();
  });

  it('says only the date for a used domain and takes the send button away', async () => {
    stubApi({
      create: () => refused(409, 'SNAPSHOT_DOMAIN_USED', { claimedAt: '2027-01-05T09:00:00.000Z' }),
    });
    show();
    fireEvent.click(await screen.findByRole('checkbox', { name: copy.consent }));
    await waitFor(() => expect(submitButton()).toBeEnabled());
    const page = document.querySelector('.snapshot-screen')!;
    const before = page.textContent ?? '';
    fireEvent.click(submitButton());
    const alert = await screen.findByRole('alert');
    const message = 'This domain already had a free snapshot on 5 January 2027.';
    expect(alert.textContent).toBe(message);
    // Nothing else anywhere on the page: the sentence and the way to subscribe replace the button.
    expect(page.textContent).toBe(before.replace(copy.submit, message + copy.subscribe));
    expect(document.activeElement).toBe(alert);
    expect(screen.queryByRole('button', { name: copy.submit })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: copy.siteLabel }), {
      target: { value: 'shop' },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(submitButton()).toBeInTheDocument();
  });

  it.each([
    ['the Retry-After header', { 'Retry-After': '3600' }, '2027-03-10T11:30:00.000Z'],
    ['the next UTC midnight without it', undefined, '2027-03-11T00:00:00.000Z'],
  ])('gives the daily limit time from %s', async (_source, headers, retryAt) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-10T10:30:00.000Z'));
    const error = { code: 'SNAPSHOT_DAILY_LIMIT', message: 'raw server text' };
    stubApi({
      create: () => Response.json({ success: false, data: null, error }, { status: 503, headers }),
    });
    show();
    await sendForm();
    const time = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(retryAt));
    expect((await screen.findByRole('alert')).textContent).toBe(copy.dailyLimit(time));
  });

  it('says that it is the processing notice that failed to load', async () => {
    const api = stubApi();
    const answer = api.fetchMock.getMockImplementation()!;
    api.fetchMock.mockImplementation(async (input, init) =>
      new URL(input).pathname === '/monitoring/subscription'
        ? refused(500, 'INTERNAL')
        : answer(input, init),
    );
    show();
    expect((await screen.findByRole('alert')).textContent).toBe(copy.noticeFailed);
    expect(screen.getByRole('button', { name: copy.retry })).toBeInTheDocument();
  });

  it('says the notice link opens in a new tab', async () => {
    stubApi();
    show();
    const link = await screen.findByRole('link', { name: /opens in a new tab/ });
    expect(link).toHaveAttribute('target', '_blank');
  });
});

describe.each(['en', 'uk', 'ru'] as const)('sentences with a date in %s', (language) => {
  // Ukrainian and Russian long dates end in «р.» / «г.», which already closes the sentence.
  it('end with one period', () => {
    const wording = visibilitySnapshotCopy[language];
    const date = formatDate('2027-01-05T09:00:00.000Z', language, 'long', 'UTC');
    for (const sentence of [
      wording.domainUsed(date),
      wording.keptUntil(date),
      wording.observation(date),
    ]) {
      expect(sentence).toContain(date);
      expect(sentence).not.toContain('..');
      expect(sentence.endsWith('.')).toBe(true);
    }
  });
});
