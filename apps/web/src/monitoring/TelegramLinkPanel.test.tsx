import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TelegramLinkView } from './telegram-api';
import {
  TELEGRAM_POLL_LIMIT_MS,
  TELEGRAM_POLL_MS,
  TelegramLinkPanel,
  type TelegramLinkStatusView,
} from './TelegramLinkPanel';
import { telegramCopy } from './telegram-copy';

// The API's own sample is what `POST /monitoring/telegram/link-code` answers.
const SAMPLE_PATH = '../api/src/monitoring/alerts/fixtures/telegram-link.sample.json';
const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as TelegramLinkView;
const en = telegramCopy.en;

const NONE: TelegramLinkStatusView = { configured: true, status: 'none', username: null };
const LINKED: TelegramLinkStatusView = { configured: true, status: 'linked', username: 'old_chat' };
const view = (status: TelegramLinkStatusView): TelegramLinkView => ({ ...status, code: null });

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

interface Call {
  readonly method: string;
  readonly path: string;
}

interface Script {
  /** Answers to the reads, in order; the last one repeats. */
  readonly reads?: readonly (() => Response)[];
  readonly create?: () => Response;
  readonly disconnect?: () => Response;
}

function stubApi(script: Script): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? 'GET', path: new URL(url).pathname };
      calls.push(call);
      if (call.method === 'POST') return (script.create ?? (() => envelope(sample)))();
      if (call.method === 'DELETE') {
        return (script.disconnect ?? (() => envelope(view({ ...NONE, status: 'unlinked' }))))();
      }
      const reads = script.reads ?? [() => envelope(view(NONE))];
      const readsSoFar = calls.filter((one) => one.method === 'GET').length;
      const answer = reads[Math.min(readsSoFar, reads.length) - 1] ?? reads[reads.length - 1];
      return (answer ?? (() => envelope(view(NONE))))();
    }),
  );
  return calls;
}

const reads = (calls: readonly Call[]) => calls.filter((call) => call.method === 'GET').length;

/**
 * The test DOM follows a clicked link the way a browser does, over the network. Telegram must never
 * be contacted from a test, so every link click stops at its default action; the panel's own click
 * handler still runs.
 */
function stayOnPage(event: Event) {
  if ((event.target as Element | null)?.closest?.('a') != null) event.preventDefault();
}

beforeEach(() => {
  document.addEventListener('click', stayOnPage, true);
});

afterEach(() => {
  document.removeEventListener('click', stayOnPage, true);
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Renders with fake timers at `now`, presses Connect and waits for the deep link. */
async function renderWithLink(now: string, status: TelegramLinkStatusView, script: Script) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  const calls = stubApi(script);
  const onStatusChange = vi.fn();
  render(<TelegramLinkPanel language="en" status={status} onStatusChange={onStatusChange} />);
  fireEvent.click(
    screen.getByRole('button', { name: status.status === 'linked' ? en.moveChat : en.connect }),
  );
  await advance(0);
  return { calls, onStatusChange, link: screen.getByRole('link', { name: en.openTelegram }) };
}

describe('when there is no bot on the server', () => {
  it('draws nothing, from the screen’s status or from its own read', async () => {
    stubApi({
      reads: [() => envelope({ configured: false, status: 'none', username: null, code: null })],
    });
    const handed = render(
      <TelegramLinkPanel
        language="en"
        status={{ configured: false, status: 'none', username: null }}
      />,
    );
    expect(handed.container.innerHTML).toBe('');
    cleanup();
    const calls = stubApi({
      reads: [() => envelope({ configured: false, status: 'none', username: null, code: null })],
    });
    const read = render(<TelegramLinkPanel language="en" />);
    await waitFor(() => expect(reads(calls)).toBe(1));
    expect(read.container.innerHTML).toBe('');
  });
});

describe('the status', () => {
  it('reads the link itself when the screen hands in none, and not when it does', async () => {
    const calls = stubApi({});
    render(<TelegramLinkPanel language="en" />);
    expect(await screen.findByRole('button', { name: en.connect })).toBeTruthy();
    expect(calls).toEqual([{ method: 'GET', path: '/monitoring/telegram/link' }]);
    cleanup();
    const quiet = stubApi({});
    render(<TelegramLinkPanel language="en" status={NONE} />);
    expect(screen.getByText(en.notLinkedLead)).toBeTruthy();
    expect(quiet).toEqual([]);
  });

  it('names the linked chat and offers Disconnect', () => {
    stubApi({});
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    expect(screen.getByText(en.linkedTo('old_chat'))).toBeTruthy();
    expect(screen.getByRole('button', { name: en.disconnect })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.moveChat })).toBeTruthy();
    cleanup();
    render(<TelegramLinkPanel language="en" status={{ ...LINKED, username: null }} />);
    expect(screen.getByText(en.linkedNoName)).toBeTruthy();
  });

  it('says it could not load, inline, and tries again on request', async () => {
    let fail = true;
    const calls = stubApi({ reads: [() => (fail ? refusal(500, 'X') : envelope(view(LINKED)))] });
    render(<TelegramLinkPanel language="en" />);
    expect((await screen.findByRole('alert')).textContent).toBe(en.loadFailed);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByText(en.linkedTo('old_chat'))).toBeTruthy();
    expect(reads(calls)).toBe(2);
  });

  it('is written in every interface language', () => {
    stubApi({});
    for (const language of ['en', 'uk', 'ru'] as const) {
      render(<TelegramLinkPanel language={language} status={LINKED} />);
      expect(screen.getByRole('button', { name: telegramCopy[language].disconnect })).toBeTruthy();
      expect(screen.getByText(telegramCopy[language].linkedTo('old_chat'))).toBeTruthy();
      cleanup();
    }
    expect(new Set(Object.values(telegramCopy).map((copy) => copy.connect)).size).toBe(3);
  });
});

describe('connecting', () => {
  it('shows the sample’s deep link, opening safely in a new tab, with its expiry, and focuses it', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {});
    expect(calls).toEqual([{ method: 'POST', path: '/monitoring/telegram/link-code' }]);
    expect(link.getAttribute('href')).toBe(sample.code?.deepLink);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.className).toContain('button');
    expect(document.activeElement).toBe(link);
    const hint = document.getElementById(link.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toMatch(/It works once, until \d{2}:\d{2}/);
    expect(screen.queryByRole('button', { name: en.connect })).toBeNull();
  });

  it('polls every 5 s once the link is opened, and stops the moment the chat is linked', async () => {
    const { calls, onStatusChange, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [
        () => envelope(view({ ...NONE, status: 'pending' })),
        () => envelope(view({ configured: true, status: 'linked', username: 'new_chat' })),
      ],
    });
    await advance(TELEGRAM_POLL_MS * 3);
    expect(reads(calls)).toBe(0);
    fireEvent.click(link);
    expect(screen.getByRole('status').textContent).toBe(en.waiting);
    await advance(TELEGRAM_POLL_MS - 1);
    expect(reads(calls)).toBe(0);
    await advance(1);
    expect(reads(calls)).toBe(1);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(2);
    expect(screen.getByText(en.linkedTo('new_chat'))).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(en.linkedNow);
    expect(onStatusChange).toHaveBeenLastCalledWith({
      configured: true,
      status: 'linked',
      username: 'new_chat',
    });
    await advance(TELEGRAM_POLL_MS * 10);
    expect(reads(calls)).toBe(2);
    expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
  });

  it('polls for at most 15 minutes, then says the link expired', async () => {
    // The sample code lives until 09:45, so from 09:00 the 15-minute limit comes first.
    const { calls, link } = await renderWithLink('2027-01-12T09:00:00Z', NONE, {
      reads: [() => envelope(view({ ...NONE, status: 'pending' }))],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_LIMIT_MS + TELEGRAM_POLL_MS);
    const made = reads(calls);
    expect(made).toBeLessThanOrEqual(TELEGRAM_POLL_LIMIT_MS / TELEGRAM_POLL_MS);
    expect(made).toBeGreaterThan(170);
    expect(screen.getByRole('status').textContent).toBe(en.expired);
    expect(screen.getByRole('button', { name: en.connect })).toBeTruthy();
    await advance(TELEGRAM_POLL_MS * 20);
    expect(reads(calls)).toBe(made);
  });

  it('never polls past the link’s own expiry', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:44:00Z', NONE, {
      reads: [() => envelope(view({ ...NONE, status: 'pending' }))],
    });
    fireEvent.click(link);
    await advance(5 * 60 * 1000);
    expect(reads(calls)).toBeLessThanOrEqual(12);
    expect(screen.getByRole('status').textContent).toBe(en.expired);
  });

  it('retires a link nobody opened when it expires', async () => {
    const { calls } = await renderWithLink('2027-01-12T09:44:00Z', NONE, {});
    await advance(60 * 1000);
    expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(en.expired);
    expect(reads(calls)).toBe(0);
  });

  it('stops polling when the panel goes away', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [() => envelope(view({ ...NONE, status: 'pending' }))],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(1);
    cleanup();
    await advance(TELEGRAM_POLL_MS * 10);
    expect(reads(calls)).toBe(1);
  });

  it('keeps a linked chat while a new link is out, and waits for a different chat', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
      reads: [
        () => envelope(view(LINKED)),
        () => envelope(view({ ...LINKED, username: 'work_chat' })),
      ],
    });
    expect(screen.getByText(new RegExp(en.moveLead))).toBeTruthy();
    expect(screen.getByRole('button', { name: en.disconnect })).toBeTruthy();
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS);
    expect(screen.getByRole('status').textContent).toBe(en.waiting);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(2);
    expect(screen.getByText(en.linkedTo('work_chat'))).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(en.linkedNow);
  });

  it.each([
    ['the same Telegram username', 'old_chat'],
    ['no username at all', null],
  ])(
    'does not call a link "expired" when %s pressed Start in the chat that was already linked',
    async (_name, username) => {
      // The server consumed the code and the bot said "connected", but the answer never changes.
      const already = { ...LINKED, username };
      const { calls, link } = await renderWithLink('2027-01-12T09:00:00Z', already, {
        create: () => envelope({ ...sample, status: 'linked', username }),
        reads: [() => envelope(view(already))],
      });
      fireEvent.click(link);
      await advance(TELEGRAM_POLL_LIMIT_MS + TELEGRAM_POLL_MS);
      expect(reads(calls)).toBeGreaterThan(170);
      const notice = screen.getByRole('status').textContent;
      expect(notice).toBe(en.stillLinked(username));
      expect(notice).not.toBe(en.expired);
      expect(notice).toContain(username === null ? 'a Telegram chat' : `@${username}`);
      if (username === null) expect(notice).not.toContain('@');
      expect(screen.getByRole('button', { name: en.moveChat })).toBeTruthy();
      expect(screen.getByRole('button', { name: en.disconnect })).toBeTruthy();
      expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
    },
  );

  it('still says "expired" when the wait began linked and the chat was disconnected meanwhile', async () => {
    const { link } = await renderWithLink('2027-01-12T09:00:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
      reads: [() => envelope(view({ ...NONE, status: 'unlinked' }))],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_LIMIT_MS + TELEGRAM_POLL_MS);
    expect(screen.getByRole('status').textContent).toBe(en.expired);
  });

  it('stops polling and asks to sign in again after a 401', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [() => refusal(401, 'UNAUTHORIZED')],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS * 4);
    expect(reads(calls)).toBe(1);
    expect(screen.getByRole('alert').textContent).toBe(en.signInAgain);
  });
});

describe('refusals', () => {
  it('says a rate limit on new links inline, next to the button it is about', async () => {
    stubApi({ create: () => refusal(429, 'RATE_LIMITED') });
    render(<TelegramLinkPanel language="en" status={NONE} />);
    fireEvent.click(screen.getByRole('button', { name: en.connect }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.codeRateLimited);
    expect(screen.getByRole('button', { name: en.connect }).getAttribute('aria-describedby')).toBe(
      alert.id,
    );
  });

  it('shows no link when the answer’s link would not open Telegram', async () => {
    for (const deepLink of [
      'javascript:alert(1)',
      'https://evil.example/?start=x',
      'http://t.me/bot?start=x',
    ]) {
      stubApi({ create: () => envelope({ ...sample, code: { ...sample.code, deepLink } }) });
      render(<TelegramLinkPanel language="en" status={NONE} />);
      fireEvent.click(screen.getByRole('button', { name: en.connect }));
      expect((await screen.findByRole('alert')).textContent).toBe(en.genericError);
      expect(screen.queryByRole('link')).toBeNull();
      cleanup();
    }
  });

  it('disconnects, and says so; a failed disconnect keeps the link and says why', async () => {
    const calls = stubApi({});
    const onStatusChange = vi.fn();
    render(<TelegramLinkPanel language="en" status={LINKED} onStatusChange={onStatusChange} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect(await screen.findByText(en.disconnected)).toBeTruthy();
    expect(calls).toEqual([{ method: 'DELETE', path: '/monitoring/telegram/link' }]);
    expect(screen.getByRole('button', { name: en.connect })).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.disconnect })).toBeNull();
    expect(onStatusChange).toHaveBeenCalledWith({
      configured: true,
      status: 'unlinked',
      username: null,
    });
    cleanup();
    stubApi({ disconnect: () => refusal(500, 'X') });
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.genericError);
    expect(screen.getByText(en.linkedTo('old_chat'))).toBeTruthy();
  });
});

describe('the limits and the words', () => {
  it('polls every 5 seconds for at most 15 minutes', () => {
    expect(TELEGRAM_POLL_MS).toBe(5000);
    expect(TELEGRAM_POLL_LIMIT_MS).toBe(900_000);
  });

  it('says "still connected" in every language, with the chat name only when there is one', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const copy = telegramCopy[language];
      expect(copy.stillLinked('some_chat')).toContain('@some_chat');
      expect(copy.stillLinked(null)).not.toContain('@');
      expect(copy.stillLinked(null)).not.toBe(copy.expired);
    }
    expect(Object.values(telegramCopy).every((copy) => !('newLink' in copy))).toBe(true);
  });
});

describe('a status that arrives after the panel is on screen', () => {
  it('draws the panel once the screen hands in a configured status, and follows later changes', () => {
    stubApi({});
    const gone = { configured: false, status: 'none', username: null } as const;
    const { container, rerender } = render(<TelegramLinkPanel language="en" status={gone} />);
    expect(container.innerHTML).toBe('');
    rerender(<TelegramLinkPanel language="en" status={LINKED} />);
    expect(screen.getByText(en.linkedTo('old_chat'))).toBeTruthy();
    rerender(<TelegramLinkPanel language="en" status={{ ...LINKED, username: 'work_chat' }} />);
    expect(screen.getByText(en.linkedTo('work_chat'))).toBeTruthy();
    rerender(<TelegramLinkPanel language="en" status={{ ...NONE, status: 'unlinked' }} />);
    expect(screen.getByText(en.notLinkedLead)).toBeTruthy();
  });

  it('stops reading the link itself once a status is handed in', async () => {
    const calls = stubApi({ reads: [() => envelope(view(NONE))] });
    const { rerender } = render(<TelegramLinkPanel language="en" />);
    rerender(<TelegramLinkPanel language="en" status={LINKED} />);
    expect(await screen.findByText(en.linkedTo('old_chat'))).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    // The read begun at mount may have gone out, but its answer must not replace the screen's.
    expect(reads(calls)).toBeLessThanOrEqual(1);
    expect(screen.getByText(en.linkedTo('old_chat'))).toBeTruthy();
  });
});
