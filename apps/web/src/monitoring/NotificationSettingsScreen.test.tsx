import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  filterTimeZones,
  matchingTimeZones,
  offeredBrowserZone,
  timeZoneChoices,
  type NotificationSettingsView,
} from './alerts-api';
import { settingsCopy } from './alerts-copy';
import { NotificationSettingsScreen } from './NotificationSettingsScreen';
import { TELEGRAM_POLL_MS } from './TelegramLinkPanel';
import { telegramCopy } from './telegram-copy';

// The API's own sample is the payload the real route sends; the screen is tested against it.
const SAMPLE_PATH = '../api/src/monitoring/alerts/fixtures/notification-settings.sample.json';
const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as NotificationSettingsView;
const CSS_PATH = resolve(process.cwd(), 'src/styles/monitoring-alerts.css');
const en = settingsCopy.en;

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

/** Answers the read with `view` and each write with `onWrite`; records what was asked. */
function stubApi(view: unknown, onWrite?: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? 'GET',
        path: new URL(url).pathname,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      if (call.method === 'GET') return envelope(view);
      return onWrite?.(call) ?? refusal(500, 'X');
    }),
  );
  return calls;
}

function viewWith(overrides: Partial<NotificationSettingsView>): NotificationSettingsView {
  return { ...sample, ...overrides };
}

async function renderScreen(
  view: unknown = sample,
  language: 'en' | 'uk' | 'ru' = 'en',
  onWrite?: (call: Call) => Response,
) {
  const calls = stubApi(view, onWrite);
  render(<NotificationSettingsScreen language={language} />);
  await screen.findByRole('button', { name: settingsCopy[language].save });
  return calls;
}

function stubBrowserZone(zone: string) {
  const real = Intl.DateTimeFormat;
  // A regular function: the real one is called with `new`, and an arrow cannot be constructed.
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (
    this: unknown,
    ...args: ConstructorParameters<typeof real>
  ) {
    return args.length === 0
      ? ({ resolvedOptions: () => ({ timeZone: zone }) } as unknown as Intl.DateTimeFormat)
      : new real(...args);
  } as unknown as typeof Intl.DateTimeFormat);
}

function stubZoneList(zones: string[]) {
  vi.spyOn(
    Intl as unknown as { supportedValuesOf: () => string[] },
    'supportedValuesOf',
  ).mockReturnValue(zones);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const zoneSelect = () =>
  screen.getByRole('combobox', { name: en.timeZoneLabel }) as HTMLSelectElement;
const saveButton = () => screen.getByRole('button', { name: en.save });

describe('the settings on the sample from the API', () => {
  it('reads the settings of the account', async () => {
    const calls = await renderScreen();
    expect(calls).toEqual([{ method: 'GET', path: '/monitoring/notifications', body: null }]);
  });

  it('shows every stored value', async () => {
    await renderScreen();
    expect(
      (screen.getByRole('checkbox', { name: en.digestLabel }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole('checkbox', { name: en.alertsLabel }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole('checkbox', { name: en.telegramLabel }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole('combobox', { name: en.languageLabel }) as HTMLSelectElement).value,
    ).toBe('uk');
    expect(zoneSelect().value).toBe('Europe/Kyiv');
  });

  it('shows the same screen in Ukrainian and Russian', async () => {
    await renderScreen(sample, 'uk');
    expect(screen.getByRole('heading', { name: settingsCopy.uk.pageTitle })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: settingsCopy.uk.digestLabel })).toBeTruthy();
    cleanup();
    await renderScreen(sample, 'ru');
    expect(screen.getByRole('heading', { name: settingsCopy.ru.pageTitle })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: settingsCopy.ru.digestLabel })).toBeTruthy();
  });
});

describe('Telegram', () => {
  it('is shown when the bot is set up on this server', async () => {
    await renderScreen();
    expect(screen.getByRole('checkbox', { name: en.telegramLabel })).toBeTruthy();
    expect(document.querySelector('[data-block="telegram"]')).not.toBeNull();
    const digest = screen.getByRole('checkbox', { name: en.digestLabel });
    const hint = document.getElementById(digest.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(`${en.digestHint} ${telegramCopy.en.digestNote}`);
  });

  it('is hidden entirely when it is not configured, and the stored choice is still sent unchanged', async () => {
    const view = viewWith({
      telegramAlertsEnabled: true,
      telegram: { configured: false, status: 'none', username: null },
    });
    const calls = await renderScreen(view, 'en', () => envelope(view));
    expect(screen.queryByRole('checkbox', { name: en.telegramLabel })).toBeNull();
    expect(document.querySelector('[data-block="telegram"]')).toBeNull();
    expect(document.body.textContent).not.toContain('Telegram');
    fireEvent.click(saveButton());
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT')).toBe(true));
    expect(calls.find((call) => call.method === 'PUT')?.body).toMatchObject({
      telegramAlertsEnabled: true,
    });
  });

  it('says nothing is sent there while Telegram is not connected', async () => {
    await renderScreen(
      viewWith({ telegram: { configured: true, status: 'none', username: null } }),
    );
    expect(screen.getByText(new RegExp(en.telegramNotLinked))).toBeTruthy();
  });
});

describe('Telegram link panel inside the screen', () => {
  const tg = telegramCopy.en;
  const NOT_CONNECTED = new RegExp(en.telegramNotLinked);
  const noChat = { configured: true, status: 'none', username: null } as const;

  /** Answers the settings read, and each Telegram call with what `script` says; records all. */
  function stubTelegram(view: NotificationSettingsView, script: Record<string, () => unknown>) {
    const calls: { method: string; path: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const call = { method: init?.method ?? 'GET', path: new URL(url).pathname };
        calls.push(call);
        if (call.path === '/monitoring/notifications') return envelope(view);
        const answer = script[`${call.method} ${call.path}`];
        return answer === undefined ? refusal(500, 'X') : envelope(answer());
      }),
    );
    return calls;
  }

  const linkView = (status: string, username: string | null, code: unknown = null) => ({
    configured: true,
    status,
    username,
    code,
  });

  async function openScreen() {
    render(<NotificationSettingsScreen language="en" />);
    await screen.findByRole('button', { name: en.save });
  }

  function stayOnPage(event: Event) {
    if ((event.target as Element | null)?.closest?.('a') != null) event.preventDefault();
  }

  it('reads the link from the settings: one GET of the settings, no GET of the link, no alert', async () => {
    const calls = stubTelegram(viewWith({ telegram: noChat }), {});
    await openScreen();
    expect(screen.getByRole('button', { name: tg.connect })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls).toEqual([{ method: 'GET', path: '/monitoring/notifications' }]);
  });

  it('updates the screen’s Telegram status when the chat is disconnected', async () => {
    const calls = stubTelegram(sample, {
      'DELETE /monitoring/telegram/link': () => linkView('unlinked', null),
    });
    await openScreen();
    expect(screen.queryByText(new RegExp(en.telegramUnlinked))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: tg.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: tg.disconnect }));
    expect(await screen.findByText(new RegExp(en.telegramUnlinked))).toBeTruthy();
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /monitoring/notifications',
      'DELETE /monitoring/telegram/link',
    ]);
  });

  it('updates the screen’s Telegram status when a chat gets linked', async () => {
    document.addEventListener('click', stayOnPage, true);
    const code = {
      deepLink: 'https://t.me/fluxradar_test_bot?start=abc',
      expiresAt: '2027-01-12T09:45:00Z',
    };
    const calls = stubTelegram(viewWith({ telegram: noChat }), {
      'POST /monitoring/telegram/link-code': () => linkView('pending', null, code),
      'GET /monitoring/telegram/link': () => linkView('linked', 'new_chat'),
    });
    await openScreen();
    expect(screen.getByText(NOT_CONNECTED)).toBeTruthy();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-12T09:30:00Z'));
    fireEvent.click(screen.getByRole('button', { name: tg.connect }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('link', { name: tg.openTelegram }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TELEGRAM_POLL_MS);
    });
    document.removeEventListener('click', stayOnPage, true);
    expect(screen.getByText(tg.linkedTo('new_chat'), { ignore: '.sr-only' })).toBeTruthy();
    expect(screen.queryByText(NOT_CONNECTED)).toBeNull();
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /monitoring/notifications',
      'POST /monitoring/telegram/link-code',
      'GET /monitoring/telegram/link',
    ]);
  });

  it('keeps the polling going while the form is edited, whatever the screen re-renders', async () => {
    document.addEventListener('click', stayOnPage, true);
    const code = {
      deepLink: 'https://t.me/fluxradar_test_bot?start=abc',
      expiresAt: '2027-01-12T09:45:00Z',
    };
    const calls = stubTelegram(viewWith({ telegram: noChat }), {
      'POST /monitoring/telegram/link-code': () => linkView('pending', null, code),
      'GET /monitoring/telegram/link': () => linkView('pending', null),
    });
    await openScreen();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-12T09:30:00Z'));
    fireEvent.click(screen.getByRole('button', { name: tg.connect }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('link', { name: tg.openTelegram }));
    for (let beat = 0; beat < 3; beat += 1) {
      fireEvent.click(screen.getByRole('checkbox', { name: en.alertsLabel }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TELEGRAM_POLL_MS);
      });
    }
    document.removeEventListener('click', stayOnPage, true);
    expect(calls.filter((call) => call.path === '/monitoring/telegram/link')).toHaveLength(3);
  });
});

describe('a save that is in flight while the Telegram link changes', () => {
  it('does not take the link the panel learned back: the save answers with the old one', async () => {
    const tg = telegramCopy.en;
    const noChat = { configured: true, status: 'none', username: null } as const;
    const code = {
      deepLink: 'https://t.me/fluxradar_test_bot?start=abc',
      expiresAt: '2027-01-12T09:45:00Z',
    };
    const linkView = (status: string, username: string | null, withCode: unknown = null) => ({
      configured: true,
      status,
      username,
      code: withCode,
    });
    const stored = viewWith({ telegram: noChat });
    let finishSave: () => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const path = new URL(url).pathname;
        if (path === '/monitoring/notifications' && method === 'GET') return envelope(stored);
        if (path === '/monitoring/notifications') {
          // The answer is built now, before the poll below learns of the chat, and sent later.
          const answer = envelope(stored);
          await new Promise<void>((resolveSave) => {
            finishSave = resolveSave;
          });
          return answer;
        }
        if (method === 'POST') return envelope(linkView('pending', null, code));
        return envelope(linkView('linked', 'new_chat'));
      }),
    );
    const stayOnPage = (event: Event) => {
      if ((event.target as Element | null)?.closest?.('a') != null) event.preventDefault();
    };
    document.addEventListener('click', stayOnPage, true);
    render(<NotificationSettingsScreen language="en" />);
    await screen.findByRole('button', { name: en.save });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-12T09:30:00Z'));
    fireEvent.click(screen.getByRole('button', { name: tg.connect }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('link', { name: tg.openTelegram }));
    // The save starts first and is still out when the poll finds the chat.
    fireEvent.click(saveButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TELEGRAM_POLL_MS);
    });
    expect(screen.getByText(tg.linkedTo('new_chat'), { ignore: '.sr-only' })).toBeTruthy();
    await act(async () => {
      finishSave();
      await vi.advanceTimersByTimeAsync(0);
    });
    document.removeEventListener('click', stayOnPage, true);
    vi.useRealTimers();
    expect(screen.getByText(en.saved)).toBeTruthy();
    expect(screen.getByText(tg.linkedTo('new_chat'), { ignore: '.sr-only' })).toBeTruthy();
    expect(screen.queryByText(tg.notLinkedLead)).toBeNull();
  });
});

describe('a save with no change to the link while it was out', () => {
  it('takes the link from the save’s answer: a chat unlinked from Telegram’s side shows', async () => {
    const linked = { configured: true, status: 'linked', username: 'old_chat' } as const;
    await renderScreen(viewWith({ telegram: linked }), 'en', (call) =>
      envelope({
        ...viewWith({ telegram: { configured: true, status: 'unlinked', username: null } }),
        ...(call.body as object),
      }),
    );
    expect(screen.queryByText(new RegExp(en.telegramUnlinked))).toBeNull();
    fireEvent.click(saveButton());
    expect(await screen.findByText(en.saved)).toBeTruthy();
    expect(screen.getByText(new RegExp(en.telegramUnlinked))).toBeTruthy();
    // The panel takes the new status one render after the screen does.
    expect(await screen.findByRole('button', { name: telegramCopy.en.connect })).toBeTruthy();
  });
});

describe('Telegram status words', () => {
  it('says "not connected yet" for a link never made, and "not connected" for a removed one', async () => {
    await renderScreen(
      viewWith({ telegram: { configured: true, status: 'unlinked', username: null } }),
    );
    expect(screen.getByText(new RegExp(en.telegramUnlinked))).toBeTruthy();
    expect(document.body.textContent).not.toContain('not connected yet');
    cleanup();
    await renderScreen(
      viewWith({ telegram: { configured: true, status: 'pending', username: null } }),
    );
    expect(document.body.textContent).toContain('not connected yet');
  });
});

describe('saving', () => {
  it('sends the five editable fields and nothing else, and shows what the server answers', async () => {
    const calls = await renderScreen(sample, 'en', (call) =>
      envelope({ ...sample, ...(call.body as object) }),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: en.digestLabel }));
    fireEvent.change(screen.getByRole('combobox', { name: en.languageLabel }), {
      target: { value: 'ru' },
    });
    fireEvent.click(saveButton());
    expect(await screen.findByText(en.saved)).toBeTruthy();
    const write = calls.find((call) => call.method === 'PUT');
    expect(write?.path).toBe('/monitoring/notifications');
    expect(write?.body).toEqual({
      timezone: 'Europe/Kyiv',
      notificationLanguage: 'ru',
      digestEnabled: false,
      emailAlertsEnabled: true,
      telegramAlertsEnabled: true,
    });
  });

  it('puts focus back on the Save button once the save is over', async () => {
    await renderScreen(sample, 'en', () => envelope(sample));
    fireEvent.click(saveButton());
    await screen.findByText(en.saved);
    await waitFor(() => expect(document.activeElement).toBe(saveButton()));
  });

  it('tells a screen reader the save went through, in a live region', async () => {
    await renderScreen(sample, 'en', () => envelope(sample));
    // The Telegram panel has a live region of its own; the save note is the one by the button.
    const region = saveButton().parentElement?.querySelector('[role="status"]');
    if (region == null) throw new Error('the save note is missing');
    expect(region.textContent).toBe('');
    fireEvent.click(saveButton());
    await waitFor(() => expect(region.textContent).toBe(en.saved));
  });

  it('puts a refused zone next to the zone control, marks it invalid and focuses it', async () => {
    await renderScreen(sample, 'en', () => refusal(400, 'VALIDATION'));
    fireEvent.click(saveButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.timeZoneUnknown);
    expect(zoneSelect().getAttribute('aria-invalid')).toBe('true');
    expect(zoneSelect().getAttribute('aria-describedby')).toContain(alert.id);
    expect(alert.closest('.field')?.contains(zoneSelect())).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(zoneSelect()));
  });

  it('says a 400 that is not a validation refusal in the general words, beside Save', async () => {
    await renderScreen(sample, 'en', () => refusal(400, 'BAD_REQUEST'));
    fireEvent.click(saveButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.genericError);
    expect(zoneSelect().getAttribute('aria-invalid')).toBeNull();
  });

  it('asks to sign in again after a 401', async () => {
    await renderScreen(sample, 'en', () => refusal(401, 'UNAUTHORIZED'));
    fireEvent.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toBe(en.signInAgain);
  });

  it('links the message beside Save to the Save button', async () => {
    await renderScreen(sample, 'en', () => refusal(500, 'X'));
    expect(saveButton().getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(saveButton());
    const alert = await screen.findByRole('alert');
    expect(alert.id).not.toBe('');
    expect(saveButton().getAttribute('aria-describedby')).toBe(alert.id);
  });

  it('puts any other refusal beside the Save button and keeps the typed choices', async () => {
    await renderScreen(sample, 'en', () => refusal(500, 'X'));
    fireEvent.click(screen.getByRole('checkbox', { name: en.alertsLabel }));
    fireEvent.click(saveButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.genericError);
    expect(
      (screen.getByRole('checkbox', { name: en.alertsLabel }) as HTMLInputElement).checked,
    ).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(saveButton()));
    expect(screen.queryByText(en.saved)).toBeNull();
  });

  it('answers a rate limit in words', async () => {
    await renderScreen(sample, 'en', () => refusal(429, 'RATE_LIMITED'));
    fireEvent.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toBe(en.rateLimited);
  });

  it('drops the message and the "saved" note as soon as a control changes', async () => {
    await renderScreen(sample, 'en', () => envelope(sample));
    fireEvent.click(saveButton());
    await screen.findByText(en.saved);
    fireEvent.click(screen.getByRole('checkbox', { name: en.digestLabel }));
    expect(screen.queryByText(en.saved)).toBeNull();
  });
});

describe('the time zone', () => {
  it('keeps UTC selected for an account on UTC and only offers the browser zone, saving nothing until Save', async () => {
    stubBrowserZone('Europe/Kiev');
    stubZoneList(['Europe/Kiev', 'Europe/London', 'UTC']);
    const calls = await renderScreen(viewWith({ timezone: 'UTC' }), 'en', (call) =>
      envelope({ ...sample, ...(call.body as object) }),
    );
    expect(zoneSelect().value).toBe('UTC');
    const offer = screen.getByRole('button', { name: en.useBrowserZone('Europe/Kyiv') });
    expect(offer.textContent).toBe("Use my browser's zone (Europe/Kyiv)");
    fireEvent.click(offer);
    expect(zoneSelect().value).toBe('Europe/Kyiv');
    expect(screen.queryByRole('button', { name: en.useBrowserZone('Europe/Kyiv') })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(zoneSelect()));
    // Offered and chosen, not saved: the only request so far is the read.
    expect(calls.map((call) => call.method)).toEqual(['GET']);
    fireEvent.click(saveButton());
    await screen.findByText(en.saved);
    expect(calls.find((call) => call.method === 'PUT')?.body).toMatchObject({
      timezone: 'Europe/Kyiv',
    });
  });

  it('sends UTC unchanged when an account on UTC saves without using the offer', async () => {
    stubBrowserZone('Europe/Kyiv');
    const calls = await renderScreen(viewWith({ timezone: 'UTC' }), 'en', (call) =>
      envelope({ ...sample, ...(call.body as object) }),
    );
    fireEvent.click(saveButton());
    await screen.findByText(en.saved);
    expect(calls.find((call) => call.method === 'PUT')?.body).toMatchObject({ timezone: 'UTC' });
  });

  it('offers nothing when the browser is on UTC too or cannot say where it is', async () => {
    stubBrowserZone('UTC');
    await renderScreen(viewWith({ timezone: 'UTC' }));
    expect(screen.queryByRole('button', { name: /Use my browser's zone/ })).toBeNull();
    cleanup();
    vi.restoreAllMocks();
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () {
      throw new Error('no Intl');
    } as unknown as typeof Intl.DateTimeFormat);
    await renderScreen(viewWith({ timezone: 'UTC' }));
    expect(screen.queryByRole('button', { name: /Use my browser's zone/ })).toBeNull();
  });

  it('keeps the stored zone of an account that has chosen one, and offers nothing', async () => {
    stubBrowserZone('Asia/Tokyo');
    await renderScreen();
    expect(zoneSelect().value).toBe('Europe/Kyiv');
    expect(screen.queryByRole('button', { name: /Use my browser's zone/ })).toBeNull();
  });

  it.each(['uk', 'ru'] as const)('words the offer in %s', async (language) => {
    stubBrowserZone('Europe/Kyiv');
    await renderScreen(viewWith({ timezone: 'UTC' }), language);
    expect(
      screen.getByRole('button', { name: settingsCopy[language].useBrowserZone('Europe/Kyiv') }),
    ).toBeTruthy();
  });

  it('lists Europe/Kyiv in place of Europe/Kiev', async () => {
    stubZoneList(['Europe/Kiev', 'Europe/London', 'Asia/Tokyo']);
    await renderScreen();
    const names = Array.from(zoneSelect().options).map((option) => option.value);
    expect(names).toContain('Europe/Kyiv');
    expect(names).not.toContain('Europe/Kiev');
  });

  it('shows the stored value when this browser does not list it, never an empty form', async () => {
    stubZoneList(['Europe/London', 'Asia/Tokyo']);
    await renderScreen(viewWith({ timezone: 'Pacific/Kanton' }));
    expect(zoneSelect().value).toBe('Pacific/Kanton');
    expect(Array.from(zoneSelect().options).map((option) => option.value)).toContain(
      'Pacific/Kanton',
    );
  });

  it('shows even a name this browser does not know at all', async () => {
    await renderScreen(viewWith({ timezone: 'Mars/Olympus' }));
    expect(zoneSelect().value).toBe('Mars/Olympus');
  });

  it('is searchable by part of a name, and keeps the chosen zone in the list', async () => {
    stubZoneList(['Europe/Kiev', 'Europe/London', 'Asia/Tokyo', 'America/New_York']);
    await renderScreen();
    fireEvent.change(screen.getByRole('searchbox', { name: en.timeZoneSearchLabel }), {
      target: { value: 'new york' },
    });
    const names = Array.from(zoneSelect().options).map((option) => option.value);
    expect(names).toEqual(['Europe/Kyiv', 'America/New_York']);
    expect(zoneSelect().value).toBe('Europe/Kyiv');
    fireEvent.change(zoneSelect(), { target: { value: 'America/New_York' } });
    expect(zoneSelect().value).toBe('America/New_York');
  });

  it.each([
    ['київ', 'Europe/Kyiv'],
    ['киев', 'Europe/Kyiv'],
    ['варшава', 'Europe/Warsaw'],
    ['Лондон', 'Europe/London'],
  ])('finds a zone by its Ukrainian or Russian name "%s"', async (query, zone) => {
    stubZoneList(['Europe/Kyiv', 'Europe/Warsaw', 'Europe/London', 'Asia/Tokyo']);
    await renderScreen();
    fireEvent.change(screen.getByRole('searchbox', { name: en.timeZoneSearchLabel }), {
      target: { value: query },
    });
    const names = Array.from(zoneSelect().options).map((option) => option.value);
    expect(names).toContain(zone);
    expect(names).not.toContain('Asia/Tokyo');
  });

  it('announces the result count and the no-match hint in a polite live region', async () => {
    await renderScreen();
    const search = screen.getByRole('searchbox', { name: en.timeZoneSearchLabel });
    const region = document.querySelector('.zone-search-status') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('');
    fireEvent.change(search, { target: { value: 'zzzz' } });
    expect(region.textContent).toBe(en.timeZoneNoMatch);
    fireEvent.change(search, { target: { value: 'london' } });
    expect(region.textContent).toBe(en.timeZoneResults(1));
  });

  it('puts the search status right under the search hint, before the zone select', async () => {
    await renderScreen();
    const search = screen.getByRole('searchbox', { name: en.timeZoneSearchLabel });
    const status = document.querySelector('.zone-search-status') as HTMLElement;
    expect(search.parentElement).toBe(status.parentElement);
    expect(status.previousElementSibling?.id).toBe(search.getAttribute('aria-describedby'));
  });

  it('keeps the status line a fixed minimum height in the stylesheet', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-alerts.css'), 'utf8');
    expect(css).toMatch(/\.zone-search-status \{[^}]*min-height: 1\.5em;/s);
  });

  it('says so when nothing matches the search', async () => {
    await renderScreen();
    fireEvent.change(screen.getByRole('searchbox', { name: en.timeZoneSearchLabel }), {
      target: { value: 'zzzz' },
    });
    expect(screen.getByText(en.timeZoneNoMatch)).toBeTruthy();
  });

  it('filters by every typed word', () => {
    const zones = ['America/New_York', 'America/Chicago', 'Europe/London'];
    expect(filterTimeZones(zones, 'america york', 'Europe/London')).toEqual([
      'Europe/London',
      'America/New_York',
    ]);
    expect(filterTimeZones(zones, '  ', 'Europe/London')).toEqual(zones);
  });

  it('offers the browser zone only while the stored zone is UTC and the browser is elsewhere', () => {
    expect(offeredBrowserZone('UTC', 'UTC', 'Europe/Kyiv')).toBe('Europe/Kyiv');
    expect(offeredBrowserZone('UTC', 'Asia/Tokyo', 'Europe/Kyiv')).toBe('Europe/Kyiv');
    expect(offeredBrowserZone('UTC', 'Europe/Kyiv', 'Europe/Kyiv')).toBeNull();
    expect(offeredBrowserZone('UTC', 'UTC', 'UTC')).toBeNull();
    expect(offeredBrowserZone('UTC', 'UTC', null)).toBeNull();
    expect(offeredBrowserZone('Asia/Tokyo', 'Asia/Tokyo', 'Europe/Kyiv')).toBeNull();
  });

  it('always includes UTC and the stored name in the choices', () => {
    const choices = timeZoneChoices('Mars/Olympus');
    expect(choices).toContain('UTC');
    expect(choices).toContain('Mars/Olympus');
  });
});

describe('the time zone search words', () => {
  it.each([
    ['київ', 'Europe/Kyiv'],
    ['киев', 'Europe/Kyiv'],
    ['варшава', 'Europe/Warsaw'],
    ['лондон', 'Europe/London'],
  ])('matches "%s" to its zone without the selected-zone shortcut', (query, zone) => {
    const zones = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/London', 'Asia/Tokyo'];
    expect(matchingTimeZones(zones, query)).toEqual([zone]);
  });

  it('folds ё, apostrophes and hyphens the same way on both sides', () => {
    expect(matchingTimeZones(['America/New_York'], 'нью-йорк')).toEqual(['America/New_York']);
    expect(matchingTimeZones(['Europe/Moscow', 'Europe/Kyiv'], 'КИЕВ')).toEqual(['Europe/Kyiv']);
  });
});

describe('loading', () => {
  it('offers a retry when the load fails, and recovers with focus on the heading', async () => {
    let works = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (works ? envelope(sample) : refusal(502, 'X'))),
    );
    render(<NotificationSettingsScreen language="en" />);
    const failure = await screen.findByRole('alert');
    expect(failure.textContent).toContain(en.loadFailed);
    works = true;
    fireEvent.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByRole('button', { name: en.save })).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'));
  });

  it('answers a rate limit in words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => refusal(429, 'RATE_LIMITED')),
    );
    render(<NotificationSettingsScreen language="en" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadRateLimited);
  });

  it('does not draw the answer of another endpoint as a form', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => envelope({ items: [] })),
    );
    render(<NotificationSettingsScreen language="en" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadFailed);
    expect(screen.queryByRole('button', { name: en.save })).toBeNull();
  });
});

describe('touch targets', () => {
  const css = readFileSync(CSS_PATH, 'utf8');

  it('are at least 44 px for the fields, the checkboxes and the buttons', () => {
    expect(css).toMatch(/\.notify-form \.control\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/\.notify-form \.checkbox\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(
      /\.notify-form \.checkbox input\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px/s,
    );
  });
});
