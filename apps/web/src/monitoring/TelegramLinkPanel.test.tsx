import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TELEGRAM_POLL_LIMIT_MS, TELEGRAM_POLL_MS, TelegramLinkPanel } from './TelegramLinkPanel';
import { telegramCopy } from './telegram-copy';
import {
  LINKED,
  NONE,
  en,
  envelope,
  reads,
  refusal,
  renderWithLink,
  sample,
  spokenText,
  statusRegion,
  statusText,
  stubApi,
  useTelegramPanelDom,
  view,
} from './telegram-test-support';

useTelegramPanelDom();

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

  it('disconnects on the second click, and a failed disconnect keeps the link and says why', async () => {
    const calls = stubApi({});
    const onStatusChange = vi.fn();
    render(<TelegramLinkPanel language="en" status={LINKED} onStatusChange={onStatusChange} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    await act(async () => {});
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    await waitFor(() => expect(screen.getByText(en.notLinkedLead)).toBeTruthy());
    expect(calls).toEqual([{ method: 'DELETE', path: '/monitoring/telegram/link' }]);
    expect(screen.getByRole('button', { name: en.connect })).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.disconnect })).toBeNull();
    expect(statusText()).toBe(`${en.notLinkedLead}${en.disconnected}`);
    // Focus is on that line, so the live region does not repeat it.
    expect(document.activeElement).toBe(statusRegion());
    expect(spokenText()).toBe('');
    expect(onStatusChange).toHaveBeenCalledWith({
      configured: true,
      status: 'unlinked',
      username: null,
    });
    cleanup();
    stubApi({ disconnect: () => refusal(500, 'X') });
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect((await screen.findByRole('alert')).textContent).toBe(en.genericError);
    expect(screen.getByText(en.linkedTo('old_chat'))).toBeTruthy();
  });
});

describe('disconnecting takes two steps', () => {
  it('asks first, naming the chat, and one click changes nothing', async () => {
    const calls = stubApi({});
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect(screen.getByText('Alerts will stop going to @old_chat.')).toBeTruthy();
    expect(screen.getByRole('button', { name: en.keepConnected })).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls).toEqual([]);
    cleanup();
    render(<TelegramLinkPanel language="en" status={{ ...LINKED, username: null }} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect(screen.getByText('Alerts will stop going to this Telegram chat.')).toBeTruthy();
  });

  it('keeps the chat when the question is answered with Keep connected', async () => {
    const calls = stubApi({});
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: en.keepConnected }));
    expect(screen.queryByText(en.disconnectQuestion('old_chat'))).toBeNull();
    expect(screen.getByRole('button', { name: en.disconnect })).toBeTruthy();
    expect(screen.getByText(en.linkedTo('old_chat'))).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('closes the question on Escape, and puts focus back on Disconnect', async () => {
    const calls = stubApi({});
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.keyDown(screen.getByRole('button', { name: en.keepConnected }), { key: 'Enter' });
    expect(screen.getByText(en.disconnectQuestion('old_chat'))).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: en.keepConnected }), { key: 'Escape' });
    expect(screen.queryByText(en.disconnectQuestion('old_chat'))).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.disconnect }));
    await act(async () => {});
    expect(calls).toEqual([]);
  });

  it('drops the error of a failed Disconnect when the chat is kept', async () => {
    stubApi({ disconnect: () => refusal(500, 'X') });
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: en.keepConnected }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('puts Disconnect in a row of its own, apart from Use another chat', () => {
    stubApi({});
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    const move = screen.getByRole('button', { name: en.moveChat });
    const disconnect = screen.getByRole('button', { name: en.disconnect });
    expect(move.closest('.button-row')).not.toBe(disconnect.closest('.button-row'));
  });

  it('says the question in every language', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const copy = telegramCopy[language];
      expect(copy.disconnectQuestion('some_chat')).toContain('@some_chat');
      expect(copy.disconnectQuestion(null)).not.toContain('@');
      expect(copy.keepConnected).not.toBe('');
      expect(copy.cancel).not.toBe('');
    }
  });
});

describe('what is drawn', () => {
  it('has no empty button row in any state', async () => {
    stubApi({});
    const emptyRows = () =>
      [...document.querySelectorAll('.button-row')].filter((row) => row.childElementCount === 0);
    render(<TelegramLinkPanel language="en" status={NONE} />);
    expect(emptyRows()).toHaveLength(0);
    cleanup();
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    expect(emptyRows()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect(emptyRows()).toHaveLength(0);
    cleanup();
    await renderWithLink('2027-01-12T09:30:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
    });
    expect(emptyRows()).toHaveLength(0);
  });

  it('says once that connecting and disconnecting apply right away, in every language', () => {
    stubApi({});
    expect(telegramCopy.en.appliesRightAway).toBe('Connecting and disconnecting apply right away.');
    for (const language of ['en', 'uk', 'ru'] as const) {
      render(<TelegramLinkPanel language={language} status={NONE} />);
      expect(screen.getAllByText(telegramCopy[language].appliesRightAway)).toHaveLength(1);
      cleanup();
    }
  });

  it('does not promise a new tab (a phone opens the app), and writes Start as the button is called', async () => {
    expect(en.openTelegramHint('09:45')).toContain('Opens Telegram. Press Start');
    expect(telegramCopy.uk.openTelegramHint('09:45')).not.toContain('вкладц');
    expect(telegramCopy.ru.openTelegramHint('09:45')).not.toContain('вкладк');
    for (const language of ['uk', 'ru'] as const) {
      const copy = telegramCopy[language];
      const words = [copy.openTelegramHint('09:45'), copy.waiting, copy.stillLinked(null)];
      for (const text of words) {
        expect(text).not.toMatch(/[«»"]/);
      }
      expect(copy.waiting).toContain(language === 'uk' ? 'Start / Почати' : 'Start / Запустить');
    }
    const { link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {});
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('lets a long username wrap at 360 px: the stylesheet sets min-width and overflow-wrap', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-telegram.css'), 'utf8');
    const rule = /\.telegram-link \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/min-width:\s*0;/);
    expect(rule).toMatch(/overflow-wrap:\s*anywhere;/);
  });

  it('marks the focused status line for keyboard users only, without moving anything', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-telegram.css'), 'utf8');
    const resting = /\.telegram-link__status \{([^}]*)\}/.exec(css)?.[1] ?? '';
    const focused = /\.telegram-link__status:focus-visible \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(resting).toMatch(/border:\s*1px solid transparent;/);
    expect(resting).toMatch(/padding:/);
    expect(focused).toMatch(/outline:/);
    expect(focused).not.toMatch(/padding|margin|border:|border-width/);
    // The one other focus rule takes the screen's ring away from mouse users, and nothing else.
    const unringed = '.telegram-link .telegram-link__status:focus:not(:focus-visible)';
    expect(css).toContain(`${unringed} {\n  outline: none;\n}`);
    expect(css.replace(unringed, '')).not.toMatch(/:focus(?!-visible)/);
  });
});

describe('the limits and the words', () => {
  it('polls every 5 seconds for at most 15 minutes', () => {
    expect(TELEGRAM_POLL_MS).toBe(5000);
    expect(TELEGRAM_POLL_LIMIT_MS).toBe(900_000);
  });

  it('has its own words for a link that ran out on a linked account, without naming the chat twice', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const copy = telegramCopy[language];
      expect(copy.stillLinked('some_chat')).not.toContain('@');
      expect(copy.stillLinked(null)).not.toContain('@');
      expect(copy.expiredWhileLinked).not.toBe(copy.expired);
      expect(copy.disconnected).not.toBe('');
      expect(copy.stillLinked(null)).not.toBe(copy.expired);
      expect(copy.stillLinked('some_chat')).not.toBe(copy.stillLinked(null));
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
