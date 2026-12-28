// The life of a link: asked for, opened or not, cancelled, run out; and where focus and the spoken
// words go while it happens.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { telegramCopy } from './telegram-copy';
import { TELEGRAM_POLL_LIMIT_MS, TELEGRAM_POLL_MS, TelegramLinkPanel } from './TelegramLinkPanel';
import {
  CODE_PATH,
  LINKED,
  NONE,
  advance,
  en,
  envelope,
  pending,
  reads,
  refusal,
  renderWithLink,
  requests,
  sample,
  spokenText,
  statusRegion,
  statusText,
  waitingText,
  stubApi,
  useTelegramPanelDom,
  view,
} from './telegram-test-support';

useTelegramPanelDom();

/** To the end of a code nobody clicked here: its timer starts the wait, whose last read follows. */
async function runOut() {
  await advance(TELEGRAM_POLL_LIMIT_MS);
  await advance(10);
}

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
    expect(hint?.textContent).toMatch(
      /^Opens Telegram\. Press Start.* It works once, until \d{2}:\d{2}/,
    );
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
    const before = statusText();
    fireEvent.click(link);
    expect(waitingText()).toBe(en.waiting);
    expect(spokenText()).toBe(en.waiting);
    // Nothing above the buttons changes, so the tap does not move them.
    expect(statusText()).toBe(before);
    const cancel = screen.getByRole('button', { name: en.cancel });
    const waitingLine = screen.getByText(en.waiting, { ignore: '.sr-only' });
    expect(cancel.compareDocumentPosition(waitingLine)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await advance(TELEGRAM_POLL_MS - 1);
    expect(reads(calls)).toBe(0);
    await advance(1);
    expect(reads(calls)).toBe(1);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(2);
    // The status line says it once; there is no second sentence repeating it.
    expect(screen.getAllByText(en.linkedTo('new_chat'), { ignore: '.sr-only' })).toHaveLength(1);
    expect(statusText()).toBe(en.linkedTo('new_chat'));
    expect(onStatusChange).toHaveBeenLastCalledWith({
      configured: true,
      status: 'linked',
      username: 'new_chat',
    });
    await advance(TELEGRAM_POLL_MS * 10);
    expect(reads(calls)).toBe(2);
    expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
  });

  it('keeps the waiting line below the buttons when the language changes mid-wait', async () => {
    vi.useFakeTimers();
    stubApi({ reads: [pending] });
    const { rerender } = render(<TelegramLinkPanel language="en" status={NONE} />);
    fireEvent.click(screen.getByRole('button', { name: en.connect }));
    await advance(0);
    fireEvent.click(screen.getByRole('link', { name: en.openTelegram }));

    rerender(<TelegramLinkPanel language="uk" status={NONE} />);

    expect(waitingText()).toBe(telegramCopy.uk.waiting);
    expect(statusText()).toBe(telegramCopy.uk.notLinkedLead);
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
    expect(statusText()).toContain(en.expired);
    expect(screen.getByRole('button', { name: en.connect })).toBeTruthy();
    await advance(TELEGRAM_POLL_MS * 20);
    expect(reads(calls)).toBe(made);
  });

  it('ends by the code’s 15 minutes, not by comparing its expiry with the browser’s clock', async () => {
    // The sample code expires at 09:45; this browser's clock already says 10:30.
    const { calls, link } = await renderWithLink('2027-01-12T10:30:00Z', NONE, {
      reads: [pending],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_LIMIT_MS - TELEGRAM_POLL_MS);
    expect(waitingText()).toBe(en.waiting);
    await advance(TELEGRAM_POLL_MS);
    expect(statusText()).toContain(en.expired);
    expect(reads(calls)).toBe(TELEGRAM_POLL_LIMIT_MS / TELEGRAM_POLL_MS);
  });

  it('reads once before it retires a link nobody clicked here', async () => {
    const { calls } = await renderWithLink('2027-01-12T09:30:00Z', NONE, { reads: [pending] });
    await advance(TELEGRAM_POLL_LIMIT_MS - 1);
    expect(reads(calls)).toBe(0);
    expect(screen.getByRole('link', { name: en.openTelegram })).toBeTruthy();
    await advance(1);
    await advance(10);
    expect(reads(calls)).toBe(1);
    expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
    expect(statusText()).toContain(en.expired);
  });

  it('finds a chat connected from a link nobody clicked here (middle-click, a phone)', async () => {
    const { onStatusChange } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [() => envelope(view({ configured: true, status: 'linked', username: 'phone' }))],
    });
    await runOut();
    expect(statusText()).toBe(en.linkedTo('phone'));
    // Focus landed on the line, so the live region does not say it a second time.
    expect(document.activeElement).toBe(statusRegion());
    expect(spokenText()).toBe('');
    expect(onStatusChange).toHaveBeenLastCalledWith({
      configured: true,
      status: 'linked',
      username: 'phone',
    });
  });

  it('says the same chat is still connected after a link nobody clicked here', async () => {
    await renderWithLink('2027-01-12T09:30:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
      reads: [() => envelope(view(LINKED))],
    });
    await runOut();
    expect(statusText()).toContain(en.stillLinked('old_chat'));
    expect(statusText()).not.toContain(en.expired);
  });

  it('says how to move when the last read of a linked account gets no answer', async () => {
    const { calls } = await renderWithLink('2027-01-12T09:30:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
      reads: [() => refusal(500, 'X')],
    });
    await runOut();
    expect(reads(calls)).toBe(1);
    expect(statusText()).toBe(`${en.linkedTo('old_chat')}${en.expiredWhileLinked}`);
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
    expect(waitingText()).toBe(en.waiting);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(2);
    expect(statusText()).toBe(en.linkedTo('work_chat'));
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
      const text = statusText();
      expect(text).toContain(en.stillLinked(username));
      expect(text).not.toContain(en.expired);
      // A failed move is not reported as a worked one.
      expect(text).not.toMatch(/alerts now go there/i);
      // The line above already names the chat.
      expect(en.stillLinked(username)).toBe(
        username === null
          ? 'If you pressed Start in another chat, the bot’s reply there says whether alerts moved.'
          : 'No other chat used the link, and it has now expired. Create a new one to move alerts.',
      );
      expect(screen.getByRole('button', { name: en.moveChat })).toBeTruthy();
      expect(screen.getByRole('button', { name: en.disconnect })).toBeTruthy();
      expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
    },
  );

  const LAST_READ = TELEGRAM_POLL_LIMIT_MS / TELEGRAM_POLL_MS;

  it('looks one last time at the deadline, so a chat linked in the last seconds is not lost', async () => {
    // Every read finds nothing but the one at the deadline, which is the final look.
    const answers = Array.from({ length: LAST_READ }, (_, index) =>
      index < LAST_READ - 1
        ? pending
        : () => envelope(view({ configured: true, status: 'linked', username: 'last_second' })),
    );
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, { reads: answers });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS * (LAST_READ - 1));
    expect(reads(calls)).toBe(LAST_READ - 1);
    expect(waitingText()).toBe(en.waiting);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(LAST_READ);
    expect(statusText()).toBe(en.linkedTo('last_second'));
    expect(statusText()).not.toContain(en.expired);
    await advance(TELEGRAM_POLL_MS * 5);
    expect(reads(calls)).toBe(LAST_READ);
  });

  it('still ends with "expired" after the final look finds nothing, and looks only once', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [pending],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS * LAST_READ);
    expect(reads(calls)).toBe(LAST_READ);
    expect(statusText()).toContain(en.expired);
    await advance(TELEGRAM_POLL_MS * 5);
    expect(reads(calls)).toBe(LAST_READ);
  });

  it('still says "expired" when the wait began linked and the chat was disconnected meanwhile', async () => {
    const { link } = await renderWithLink('2027-01-12T09:00:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
      reads: [() => envelope(view({ ...NONE, status: 'unlinked' }))],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_LIMIT_MS + TELEGRAM_POLL_MS);
    expect(statusText()).toContain(en.expired);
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

describe('cancelling the wait', () => {
  const linkedCode = () => envelope({ ...sample, status: 'linked', username: 'old_chat' });

  it('revokes the code, stops waiting and keeps the chat that was connected', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', LINKED, {
      create: linkedCode,
      revoke: () => envelope(view(LINKED)),
      reads: [() => envelope(view(LINKED))],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    await advance(0);
    expect(calls.at(-1)).toEqual({ method: 'DELETE', path: CODE_PATH });
    expect(requests(calls, 'DELETE')).toBe(1);
    expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
    expect(screen.getByRole('button', { name: en.moveChat })).toBeTruthy();
    expect(statusText()).toBe(en.linkedTo('old_chat'));
    await advance(TELEGRAM_POLL_LIMIT_MS * 2);
    expect(reads(calls)).toBe(1);
  });

  it('can be pressed before the link is opened, and offers Connect again', async () => {
    const { calls } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {});
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    await advance(0);
    expect(screen.getByRole('button', { name: en.connect })).toBeTruthy();
    expect(screen.queryByRole('link', { name: en.openTelegram })).toBeNull();
    await advance(TELEGRAM_POLL_LIMIT_MS * 2);
    expect(reads(calls)).toBe(0);
  });

  it('shows the chat that pressed Start before the Cancel arrived', async () => {
    const { onStatusChange } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      revoke: () => envelope(view({ configured: true, status: 'linked', username: 'quick' })),
    });
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    await advance(0);
    expect(statusText()).toBe(en.linkedTo('quick'));
    expect(spokenText()).toBe(en.linkedTo('quick'));
    expect(onStatusChange).toHaveBeenLastCalledWith({
      configured: true,
      status: 'linked',
      username: 'quick',
    });
  });

  it('keeps the link and keeps watching it when the code could not be revoked', async () => {
    const { calls, link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      revoke: () => refusal(500, 'X'),
      reads: [pending],
    });
    fireEvent.click(link);
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    await advance(0);
    expect(screen.getByRole('alert').textContent).toBe(en.genericError);
    expect(screen.getByRole('link', { name: en.openTelegram })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.cancel }));
    await advance(TELEGRAM_POLL_MS);
    expect(reads(calls)).toBe(1);
  });

  it('does not end a wait that was cancelled while its last answer was in flight', async () => {
    let answer: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((done) => (answer = done));
    const { link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [() => slow as unknown as Response],
    });
    fireEvent.click(link);
    await advance(TELEGRAM_POLL_MS);
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    await advance(0);
    answer(envelope(view({ configured: true, status: 'linked', username: 'late' })));
    await advance(TELEGRAM_POLL_LIMIT_MS * 2);
    expect(statusText()).toBe(en.notLinkedLead);
  });
});

describe('focus never falls to the page', () => {
  it('lands on the status line when the chat gets linked, the wait runs out, or it is still the same chat', async () => {
    const linked = await renderWithLink('2027-01-12T09:30:00Z', NONE, {
      reads: [() => envelope(view({ configured: true, status: 'linked', username: 'new_chat' }))],
    });
    expect(document.activeElement).toBe(linked.link);
    fireEvent.click(linked.link);
    await advance(TELEGRAM_POLL_MS);
    expect(document.activeElement).toBe(statusRegion());
    cleanup();

    const expired = await renderWithLink('2027-01-12T09:30:00Z', NONE, { reads: [pending] });
    fireEvent.click(expired.link);
    await advance(TELEGRAM_POLL_LIMIT_MS);
    expect(statusText()).toContain(en.expired);
    expect(document.activeElement).toBe(statusRegion());
    cleanup();

    const same = await renderWithLink('2027-01-12T09:30:00Z', LINKED, {
      create: () => envelope({ ...sample, status: 'linked', username: 'old_chat' }),
      reads: [() => envelope(view(LINKED))],
    });
    fireEvent.click(same.link);
    await advance(TELEGRAM_POLL_LIMIT_MS);
    expect(statusText()).toContain('No other chat used the link');
    expect(document.activeElement).toBe(statusRegion());
  });

  it('lands on the status line when an unopened link expires', async () => {
    await renderWithLink('2027-01-12T09:30:00Z', NONE, {});
    await runOut();
    expect(document.activeElement).toBe(statusRegion());
  });

  it('does not take focus from a control the person is using elsewhere', async () => {
    const { link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, { reads: [pending] });
    fireEvent.click(link);
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    await advance(TELEGRAM_POLL_LIMIT_MS);
    expect(statusText()).toContain(en.expired);
    expect(document.activeElement).toBe(elsewhere);
    // No focus move reads the line, so the live region does.
    expect(spokenText()).toBe(en.expired);
    elsewhere.remove();
  });

  it('leaves focus on the page when it was not inside the panel as the wait ran out', async () => {
    const { link } = await renderWithLink('2027-01-12T09:30:00Z', NONE, { reads: [pending] });
    fireEvent.click(link);
    act(() => link.blur());
    expect(document.activeElement).toBe(document.body);
    await advance(TELEGRAM_POLL_LIMIT_MS);
    expect(statusText()).toContain(en.expired);
    expect(document.activeElement).toBe(document.body);
  });

  it('focuses a line that is not itself a live region, so it is not read twice', async () => {
    await renderWithLink('2027-01-12T09:30:00Z', NONE, {});
    expect(statusRegion().getAttribute('role')).toBeNull();
    expect(statusRegion().getAttribute('aria-live')).toBeNull();
    expect(statusRegion().getAttribute('tabindex')).toBe('-1');
    expect(statusRegion().contains(screen.getByRole('status'))).toBe(false);
    expect(screen.getByRole('status').className).toBe('sr-only');
  });

  it('lands on the status line after Disconnect, and back on the buttons it came from otherwise', async () => {
    stubApi({});
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.keepConnected }));
    fireEvent.click(screen.getByRole('button', { name: en.keepConnected }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    await waitFor(() => expect(screen.getByRole('button', { name: en.connect })).toBeTruthy());
    expect(document.activeElement).toBe(statusRegion());
  });

  it('puts focus back on Disconnect when it fails, and on Connect when a new link fails', async () => {
    stubApi({ disconnect: () => refusal(500, 'X') });
    render(<TelegramLinkPanel language="en" status={LINKED} />);
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    fireEvent.click(screen.getByRole('button', { name: en.disconnect }));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.disconnect }));
    cleanup();

    stubApi({ create: () => refusal(429, 'RATE_LIMITED') });
    render(<TelegramLinkPanel language="en" status={NONE} />);
    fireEvent.click(screen.getByRole('button', { name: en.connect }));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.connect }));
  });

  it('puts focus on Connect after Cancel', async () => {
    await renderWithLink('2027-01-12T09:30:00Z', NONE, {});
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    await advance(0);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.connect }));
  });
});
