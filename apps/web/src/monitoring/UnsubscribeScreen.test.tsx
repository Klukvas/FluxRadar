import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import { readUnsubscribeRequest } from './alerts-api';
import { unsubscribeCopy } from './alerts-copy';
import { UnsubscribeScreen } from './UnsubscribeScreen';

const TOKEN = 'k'.repeat(43);
const en = unsubscribeCopy.en;

function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: status < 400, data, error: null }), {
    status,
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
  readonly body: unknown;
}

function stubApi(answer: () => Response = () => envelope({ unsubscribed: true })): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        method: init?.method ?? 'GET',
        path: new URL(url).pathname,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      return answer();
    }),
  );
  return calls;
}

function openLink(search: string) {
  window.history.replaceState(null, '', `/unsubscribe${search}`);
}

const button = () => screen.getByRole('button', { name: en.button });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the link of an email', () => {
  it('reads token and kind from the query', () => {
    expect(readUnsubscribeRequest(`?token=${TOKEN}&kind=digest`)).toEqual({
      token: TOKEN,
      kind: 'digest',
    });
    expect(readUnsubscribeRequest(`?kind=all&token=${TOKEN}`)?.kind).toBe('all');
  });

  it.each([
    ['no token', '?kind=digest'],
    ['no kind', `?token=${TOKEN}`],
    ['a short token', '?token=abc&kind=digest'],
    ['a token with other characters', `?token=${'k'.repeat(42)}!&kind=digest`],
    ['a kind it does not know', `?token=${TOKEN}&kind=everything`],
    ['nothing', ''],
  ])('does not accept %s', (_label, search) => {
    expect(readUnsubscribeRequest(search)).toBeNull();
  });

  it('says the link is not valid, without a button and without a request', () => {
    openLink('?token=abc&kind=digest');
    const calls = stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByRole('heading', { name: en.invalidTitle })).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.button })).toBeNull();
    expect(screen.getByRole('link', { name: en.settingsLink })).toBeTruthy();
    expect(calls).toEqual([]);
  });
});

describe('the page', () => {
  it.each(['digest', 'alerts', 'all'] as const)('names what the %s link turns off', (kind) => {
    openLink(`?token=${TOKEN}&kind=${kind}`);
    stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByRole('heading', { name: en.headings[kind] })).toBeTruthy();
    expect(screen.getByText(en.explanations[kind])).toBeTruthy();
  });

  it('changes nothing by being opened: no request until the button is pressed', () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    const calls = stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(calls).toEqual([]);
  });

  it('posts token and kind as JSON from one button, once', async () => {
    openLink(`?token=${TOKEN}&kind=alerts`);
    const calls = stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(
      screen.getAllByRole('button').filter((entry) => entry.textContent === en.button),
    ).toHaveLength(1);
    fireEvent.click(button());
    expect(await screen.findByRole('heading', { name: en.doneTitle })).toBeTruthy();
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/monitoring/unsubscribe',
        body: { token: TOKEN, kind: 'alerts' },
      },
    ]);
  });

  it('keeps nothing but token and kind in the address until it is done, then drops the token', async () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(Array.from(new URLSearchParams(window.location.search).keys()).sort()).toEqual([
      'kind',
      'token',
    ]);
    expect(window.location.hash).toBe('');
    fireEvent.click(button());
    await screen.findByRole('heading', { name: en.doneTitle });
    expect(window.location.pathname).toBe('/unsubscribe');
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('keeps the address, token included, after a failed attempt so the button can be pressed again', async () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi(() => refusal(500, 'X'));
    render(<UnsubscribeScreen language="en" />);
    fireEvent.click(button());
    await screen.findByRole('alert');
    expect(window.location.search).toContain(TOKEN);
  });

  it.each([
    ['en', 'Unsubscribe | FluxRadar'],
    ['uk', 'Відписка | FluxRadar'],
    ['ru', 'Отписка | FluxRadar'],
  ] as const)(
    'states its language and title in %s, and gives them back when closed',
    (language, title) => {
      openLink(`?token=${TOKEN}&kind=digest`);
      stubApi();
      document.documentElement.lang = 'en';
      document.title = 'FluxRadar home';
      const view = render(<UnsubscribeScreen language={language} />);
      expect(document.documentElement.lang).toBe(language);
      expect(document.title).toBe(title);
      view.unmount();
      expect(document.documentElement.lang).toBe('en');
      expect(document.title).toBe('FluxRadar home');
    },
  );

  it('confirms, says what is off, and points to sign-in for the settings', async () => {
    openLink(`?token=${TOKEN}&kind=all`);
    stubApi();
    render(<UnsubscribeScreen language="en" />);
    fireEvent.click(button());
    expect(await screen.findByText(en.done.all)).toBeTruthy();
    const link = screen.getByRole('link', { name: en.settingsLink });
    expect(link.getAttribute('href')).toBe('/monitoring/notifications');
    expect(link.textContent).toBe('Open notification settings');
    await waitFor(() => expect(document.activeElement?.id).toBe('unsubscribe-title'));
  });

  it('says "all emails" and points to Telegram settings for the all link', () => {
    openLink(`?token=${TOKEN}&kind=all`);
    stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByRole('heading', { name: en.headings.all }).textContent).toContain('all');
    expect(screen.getByText(en.explanations.all).textContent).toContain('Telegram');
    expect(screen.getByText(en.explanations.all).textContent).toContain('notification settings');
  });

  it('never shows an email address', async () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    // Even an answer that carried one would not reach the page.
    stubApi(() => envelope({ unsubscribed: true, kind: 'digest', email: 'owner@example.com' }));
    render(<UnsubscribeScreen language="en" />);
    expect(document.body.textContent).not.toMatch(/@/);
    fireEvent.click(button());
    await screen.findByRole('heading', { name: en.doneTitle });
    expect(document.body.textContent).not.toMatch(/@|owner/);
  });

  it('puts a failure next to the button, keeps the button, and moves focus back to it', async () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    let works = false;
    const calls = stubApi(() => (works ? envelope({ unsubscribed: true }) : refusal(500, 'X')));
    render(<UnsubscribeScreen language="en" />);
    fireEvent.click(button());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.failed);
    await waitFor(() => expect(document.activeElement).toBe(button()));
    works = true;
    fireEvent.click(button());
    expect(await screen.findByRole('heading', { name: en.doneTitle })).toBeTruthy();
    expect(calls).toHaveLength(2);
  });

  it('answers a rate limit in words', async () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi(() => refusal(429, 'RATE_LIMITED'));
    render(<UnsubscribeScreen language="en" />);
    fireEvent.click(button());
    expect((await screen.findByRole('alert')).textContent).toBe(en.rateLimited);
  });

  it('asks browsers to send no referrer while it is open, and stops when it is closed', () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi();
    const view = render(<UnsubscribeScreen language="en" />);
    expect(document.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe(
      'no-referrer',
    );
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toContain(
      'noindex',
    );
    expect(document.querySelectorAll('meta[name="referrer"]')).toHaveLength(1);
    view.unmount();
    expect(document.querySelector('meta[name="referrer"]')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('reuses the referrer tag main.tsx already set, so the document holds exactly one', () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi();
    const earlier = document.createElement('meta');
    earlier.name = 'referrer';
    earlier.content = 'no-referrer';
    document.head.appendChild(earlier);
    const view = render(<UnsubscribeScreen language="en" />);
    expect(document.querySelectorAll('meta[name="referrer"]')).toHaveLength(1);
    expect(document.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe(
      'no-referrer',
    );
    view.unmount();
    // The policy main.tsx set stays for the rest of the page's life.
    expect(document.querySelectorAll('meta[name="referrer"]')).toHaveLength(1);
    expect(document.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe(
      'no-referrer',
    );
    earlier.remove();
  });

  it('offers the three languages and reports the one chosen', () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi();
    const onLanguageChange = vi.fn();
    render(<UnsubscribeScreen language="en" onLanguageChange={onLanguageChange} />);
    expect(screen.getByRole('button', { name: 'English' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Українська' }));
    expect(onLanguageChange).toHaveBeenCalledWith('uk');
  });

  it.each(['uk', 'ru'] as const)('is written in %s', async (language) => {
    openLink(`?token=${TOKEN}&kind=all`);
    stubApi();
    render(<UnsubscribeScreen language={language} />);
    const copy = unsubscribeCopy[language];
    expect(screen.getByRole('heading', { name: copy.headings.all })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: copy.button }));
    expect(await screen.findByText(copy.done.all)).toBeTruthy();
  });
});

describe('in the app', () => {
  it('opens with no session: nothing is read before the button, and no sign-in is asked', async () => {
    openLink(`?token=${TOKEN}&kind=digest`);
    const calls = stubApi();
    render(<App initialLanguage="en" />);
    expect(screen.getByRole('heading', { name: en.headings.digest })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button());
    await screen.findByRole('heading', { name: en.doneTitle });
    // Not the session, not the profiles, not the support status: the one POST.
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /monitoring/unsubscribe',
    ]);
  });
});

describe('touch targets', () => {
  it('are at least 44 px: the page is a monitoring window, whose buttons and links are', () => {
    const base = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-base.css'), 'utf8');
    expect(base).toMatch(/\.monitoring-window \.button,[^{]*\{[^}]*min-height:\s*44px/s);
    openLink(`?token=${TOKEN}&kind=digest`);
    stubApi();
    render(<UnsubscribeScreen language="en" />);
    expect(document.querySelector('.monitoring-window')).not.toBeNull();
    for (const target of document.querySelectorAll('button, a')) {
      expect(target.classList.contains('button')).toBe(true);
    }
  });
});

describe('the unsubscribe page styles', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-alerts.css'), 'utf8');

  it('shows the selected language, not only through aria-pressed', () => {
    expect(css).toMatch(
      /\.unsubscribe-languages \.button\[aria-pressed='true'\] \{[^}]*background: var\(--plat-300\);[^}]*inset 1px 1px[^}]*font-weight: 700;/s,
    );
    expect(css).toMatch(
      /\.unsubscribe-languages \.button\[aria-pressed='true'\]::before \{[^}]*content: '\\2713/,
    );
  });

  it('keeps the selected language filled while the pointer is over it', () => {
    expect(css).toMatch(
      /\.unsubscribe-languages \.button\[aria-pressed='true'\]:hover \{[^}]*background: var\(--plat-300\);[^}]*inset 1px 1px/s,
    );
  });

  it('gives the unsubscribe link a visible focus ring', () => {
    expect(css).toMatch(
      /\.unsubscribe-link:focus-visible \{[^}]*outline: 2px dotted var\(--selection\);[^}]*outline-offset: 1px;/,
    );
  });
});
