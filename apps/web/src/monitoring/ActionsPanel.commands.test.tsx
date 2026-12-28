// What the panel's buttons do: a read-only list, Done, Dismiss, Reopen and the drafts.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { envelope, refusal, sample, stubApi, withItem, withList } from './actions-test-support';
import { actionsCopy } from './actions-copy';
import { ActionsPanel } from './ActionsPanel';
import { dashboardCopy } from './dashboard-copy';

const en = actionsCopy.en;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('writable = false', () => {
  it('hides Done, Dismiss, Reopen and the draft buttons, and keeps the items readable', async () => {
    stubApi(withList({ writable: false }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Your robots.txt blocks assistant crawlers');
    expect(screen.queryByRole('button', { name: /^(Done|Dismiss|Reopen|Draft)/ })).toBeNull();
    // Nothing is a control, and the scan issue is read as text.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText(en.scanPointer(dashboardCopy.en.reportsLink))).toBeTruthy();
  });

  it('says in one sentence above the list why there are no buttons (L6)', async () => {
    stubApi(withList({ writable: false }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const note = await screen.findByText(en.readOnlyNote);
    expect(note.compareDocumentPosition(document.querySelector('ul') as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(en.readOnlyNote).toMatch(/active subscription/);
    for (const language of ['uk', 'ru'] as const) {
      expect(actionsCopy[language].readOnlyNote.length).toBeGreaterThan(20);
    }
  });

  it('says nothing about it when the list can be changed or is empty', async () => {
    stubApi(sample);
    const { unmount } = render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Your robots.txt blocks assistant crawlers');
    expect(screen.queryByText(en.readOnlyNote)).toBeNull();
    unmount();
    stubApi(withList({ writable: false, items: [] }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(en.emptyTitle);
    expect(screen.queryByText(en.readOnlyNote)).toBeNull();
  });

  it('shows the buttons when it is writable', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Your robots.txt blocks assistant crawlers');
    expect(
      screen.getByRole('button', {
        name: en.commandFor('done', 'Your robots.txt blocks assistant crawlers'),
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: en.commandFor('dismiss', 'Your robots.txt blocks assistant crawlers'),
      }),
    ).toBeTruthy();
    // A done item can be reopened, a fixed one cannot.
    expect(
      screen.getByRole('button', {
        name: en.commandFor('reopen', 'Consider adding an llms.txt file'),
      }),
    ).toBeTruthy();
  });
});

describe('Done, Dismiss and Reopen', () => {
  const robotsTitle = 'Your robots.txt blocks assistant crawlers';

  it('marks done on the server, moves the item behind the disclosure and focuses its status line', async () => {
    const calls = stubApi(sample, () =>
      envelope(
        withItem('act_robots', {
          status: 'done',
          openSince: null,
          doneAt: '2027-01-19T10:00:00.000Z',
        }),
      ),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_robots'));
    expect(calls.at(-1)).toEqual({
      method: 'POST',
      path: '/monitoring/sites/site_1/actions/act_robots/done',
    });
    const status = document.activeElement as HTMLElement;
    expect(status.textContent).toBe('Marked done on 19 Jan 2027');
    const details = status.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    expect(screen.getByText(en.severityHeading('critical', 1))).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector('p.sr-only[aria-live="polite"]')?.textContent).toBe(
        `Marked done: ${robotsTitle}`,
      ),
    );
  });

  it('clears the live region before it says the same sentence again (N7)', async () => {
    // The answer keeps the item open, so the same button says the same sentence twice.
    stubApi(sample, () => envelope(withItem('act_robots', {})));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const region = document.querySelector('p.sr-only[aria-live="polite"]') as HTMLElement;
    const seen: string[] = [];
    new MutationObserver(() => seen.push(region.textContent ?? '')).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    const done = () => screen.findByRole('button', { name: en.commandFor('done', robotsTitle) });
    const said = `Marked done: ${robotsTitle}`;
    fireEvent.click(await done());
    await waitFor(() => expect(region.textContent).toBe(said));
    fireEvent.click(await done());
    await waitFor(() => expect(seen.filter((text) => text === said)).toHaveLength(2));
    expect(seen).toContain('');
    expect(seen.indexOf('', seen.indexOf(said))).toBeGreaterThan(seen.indexOf(said));
  });

  it('dismisses and focuses the status line, which reads "Dismissed"', async () => {
    const calls = stubApi(sample, () =>
      envelope(withItem('act_robots', { status: 'dismissed', openSince: null })),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_robots'));
    expect(calls.at(-1)?.path).toBe('/monitoring/sites/site_1/actions/act_robots/dismiss');
    expect(document.activeElement?.textContent).toBe('Dismissed');
  });

  it('reopens a done item and focuses its status line in the open group', async () => {
    const calls = stubApi(sample, () =>
      envelope(
        withItem('act_llms', {
          status: 'open',
          doneAt: null,
          openSince: '2027-01-19T10:00:00.000Z',
          impact: null,
        }),
      ),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: en.commandFor('reopen', 'Consider adding an llms.txt file'),
      }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_llms'));
    expect(calls.at(-1)?.path).toBe('/monitoring/sites/site_1/actions/act_llms/reopen');
    // Five open items now: the reopened one ranks last, so it sits in the opened "Show more" fold.
    const fold = document.activeElement?.closest('details') as HTMLDetailsElement;
    expect(fold.classList.contains('actions__more')).toBe(true);
    expect(fold.open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Open since 19 Jan 2027');
  });

  it('keeps the item where it was, says why and loads the list once more on a conflict (N3)', async () => {
    const calls = stubApi(sample, () => refusal(409, 'ACTION_STATUS_CONFLICT'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const button = await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) });
    fireEvent.click(button);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.errors.ACTION_STATUS_CONFLICT);
    expect(en.errors.ACTION_STATUS_CONFLICT).toMatch(/reloaded/);
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement?.id).toBe('action-done-act_robots'));
    expect(alert.closest('li')?.querySelector('.actions__title')?.textContent).toBe(robotsTitle);
    fireEvent.click(within(alert).getByRole('button', { name: en.dismissError }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2);
  });

  it('says the item is gone and loads the list once more on a 404 (N3)', async () => {
    const calls = stubApi(sample, () => refusal(404, 'NOT_FOUND'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(en.errors.NOT_FOUND);
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
  });

  it('treats a 404 with any other code as the item being gone and loads the list again', async () => {
    const calls = stubApi(sample, () => refusal(404, 'SOMETHING_ELSE'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(en.errors.NOT_FOUND);
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
  });

  it('says to wait on a 429 and does not load the list again (N3)', async () => {
    const calls = stubApi(sample, () => refusal(429, 'RATE_LIMITED'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.errors.RATE_LIMITED);
    expect(alert.textContent).not.toContain(en.genericError);
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(1);
  });

  it('has a real sentence for every refusal in every language (N3)', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      for (const code of ['ACTION_STATUS_CONFLICT', 'NOT_FOUND', 'RATE_LIMITED']) {
        expect(actionsCopy[language].errors[code]?.length ?? 0).toBeGreaterThan(10);
      }
    }
  });
});

describe('drafts', () => {
  const questionTitle = 'Add a page that answers: How much do dental implants cost in Kyiv?';

  it('offers a draft button only for the kinds of the item', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(questionTitle);
    expect(
      screen.getByRole('button', { name: en.draftButtonFor('faq', questionTitle) }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: en.draftButtonFor('schema', questionTitle) }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: new RegExp(`llms.txt: ${questionTitle}`) }),
    ).toBeNull();
    expect(
      screen.getByRole('button', {
        name: en.draftButtonFor('llms-txt', 'Consider adding an llms.txt file'),
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Draft / })).toHaveLength(3);
  });

  it('works unchanged with drafts cut: no draft button, everything else the same', async () => {
    stubApi(withList({ draftsAvailable: false }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(questionTitle);
    expect(screen.queryAllByRole('button', { name: /^Draft / })).toHaveLength(0);
    expect(screen.getByRole('button', { name: en.commandFor('done', questionTitle) })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: en.commandFor('dismiss', questionTitle) }),
    ).toBeTruthy();
  });

  it('drops the FAQ button when no FAQ draft is left, and keeps the free kinds', async () => {
    stubApi(withList({ draftsLeftThisMonth: 0 }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(questionTitle);
    expect(
      screen.queryByRole('button', { name: en.draftButtonFor('faq', questionTitle) }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: en.draftButtonFor('schema', questionTitle) }),
    ).toBeTruthy();
  });

  it('opens the dialog from its button and returns focus to that button on close', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const trigger = await screen.findByRole('button', {
      name: en.draftButtonFor('schema', questionTitle),
    });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Draft: check every fact before publishing')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
