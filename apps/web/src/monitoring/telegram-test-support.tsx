// What the Telegram link panel tests share: the stubbed API, the panel rendered with a live link,
// and the handles on what it draws.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

import type { TelegramLinkView } from './telegram-api';
import { TelegramLinkPanel, type TelegramLinkStatusView } from './TelegramLinkPanel';
import { telegramCopy } from './telegram-copy';

// The API's own sample is what `POST /monitoring/telegram/link-code` answers.
const SAMPLE_PATH = '../api/src/monitoring/alerts/fixtures/telegram-link.sample.json';
export const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as TelegramLinkView;
export const en = telegramCopy.en;

export const NONE: TelegramLinkStatusView = { configured: true, status: 'none', username: null };
export const LINKED: TelegramLinkStatusView = {
  configured: true,
  status: 'linked',
  username: 'old_chat',
};
export const view = (status: TelegramLinkStatusView): TelegramLinkView => ({
  ...status,
  code: null,
});

export function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

export function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

export interface Call {
  readonly method: string;
  readonly path: string;
}

export interface Script {
  /** Answers to the reads, in order; the last one repeats. */
  readonly reads?: readonly (() => Response)[];
  readonly create?: () => Response;
  readonly revoke?: () => Response;
  readonly disconnect?: () => Response;
}

export const CODE_PATH = '/monitoring/telegram/link-code';

export function stubApi(script: Script): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? 'GET', path: new URL(url).pathname };
      calls.push(call);
      if (call.method === 'POST') return (script.create ?? (() => envelope(sample)))();
      if (call.method === 'DELETE' && call.path === CODE_PATH) {
        return (script.revoke ?? (() => envelope(view(NONE))))();
      }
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

export const reads = (calls: readonly Call[]) =>
  calls.filter((call) => call.method === 'GET').length;
export const requests = (calls: readonly Call[], method: string) =>
  calls.filter((call) => call.method === method).length;

/** The status line: the connection, then the notice when there is one. It takes focus. */
export const statusRegion = () => {
  const region = document.querySelector<HTMLElement>('.telegram-link__status');
  if (region === null) throw new Error('the panel has no status line');
  return region;
};
export const statusText = () => statusRegion().textContent ?? '';
/** The line below the buttons while the panel waits for Start; empty when it is not there. */
export const waitingText = () =>
  document.querySelector('.telegram-link__waiting')?.textContent ?? '';
/** What the live region says to a screen reader. */
export const spokenText = () => screen.getByRole('status').textContent ?? '';
export const pending = () => envelope(view({ ...NONE, status: 'pending' }));

/**
 * The test DOM follows a clicked link the way a browser does, over the network. Telegram must never
 * be contacted from a test, so every link click stops at its default action; the panel's own click
 * handler still runs.
 */
function stayOnPage(event: Event) {
  if ((event.target as Element | null)?.closest?.('a') != null) event.preventDefault();
}

/** The DOM setup of a panel test file; call once at its top level. */
export function useTelegramPanelDom(): void {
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
}

export async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Renders with fake timers at `now`, presses Connect and waits for the deep link. */
export async function renderWithLink(now: string, status: TelegramLinkStatusView, script: Script) {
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
