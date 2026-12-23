// Keyboard focus, error placement and limit explanations of the question screen.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from '../api';
import { MonitoredSitesScreen } from './MonitoredSitesScreen';
import { QuestionsScreen } from './QuestionsScreen';
import type { GenerationResponse } from './questions-api';
import { questionsCopy } from './questions-copy';
import { envelope, question, refusal, response, stubApi } from './questions-test-support';
import { sitesCopy } from './sites-copy';

const en = questionsCopy.en;
const PRIORITY_BUTTON = /^Priority:/;

function twoQuestions() {
  return response({
    questions: [
      question({ id: 'q-1', text: 'Which dentist is best?' }),
      question({ id: 'q-2', text: 'Where to fix a crown in Lviv?', priorityRank: 2 }),
    ],
  });
}

function activeElementId(): string | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement.id : null;
}

async function openTools(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: en.toolsTitle }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('focus after an action (H1)', () => {
  it('keeps focus on the priority button after it is pressed', async () => {
    stubApi((call) =>
      call.method === 'PATCH'
        ? envelope(response({ questions: [question({ isPriority: true })] }))
        : envelope(response()),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: PRIORITY_BUTTON }));
    await waitFor(() => {
      const button = screen.getByRole('button', { name: PRIORITY_BUTTON });
      expect(button.getAttribute('aria-pressed')).toBe('true');
      // Focus moves in an effect after the render that shows the new state.
      expect(document.activeElement).toBe(button);
    });
  });

  it('moves focus to the next row when a question is turned off', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({
              questions: [
                question({ id: 'q-1', status: 'disabled' }),
                question({ id: 'q-2', text: 'Where to fix a crown in Lviv?' }),
              ],
            })
          : twoQuestions(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click((await screen.findAllByRole('button', { name: /^Turn off:/ }))[0]!);
    await screen.findByText(en.disabledTitle(1));
    await waitFor(() => expect(activeElementId()).toBe('question-q-2'));
  });

  it('moves focus to the turned-off list when the last asked question is turned off', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({ questions: [question({ status: 'disabled' })] })
          : response(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Turn off:/ }));
    await screen.findByText(en.disabledTitle(1));
    await waitFor(() => expect(activeElementId()).toBe('questions-disabled-summary'));
  });

  it('puts focus on the turn-off button of a question that is turned on again', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response()
          : response({ questions: [question({ status: 'disabled' })] }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Turn on:/ }));
    await screen.findByRole('button', { name: /^Turn off:/ });
    await waitFor(() => expect(activeElementId()).toBe('question-q-1-toggle'));
  });

  it('returns focus to Edit when the editor is cancelled, by button or by Escape', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit:/ }));
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Edit:/ }));

    fireEvent.click(screen.getByRole('button', { name: /^Edit:/ }));
    const box = screen.getByRole('textbox', { name: en.editLabel });
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: en.editLabel })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Edit:/ }));
  });

  it('focuses the edit button of the new question after a saved edit', async () => {
    const edited = 'Which dentist is the cheapest?';
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({
              questions: [
                question({ id: 'q-1', status: 'disabled' }),
                question({ id: 'q-9', text: edited, priorityRank: 2 }),
              ],
            })
          : response(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit:/ }));
    fireEvent.change(screen.getByRole('textbox', { name: en.editLabel }), {
      target: { value: edited },
    });
    fireEvent.click(screen.getByRole('button', { name: en.save }));
    await waitFor(() => expect(activeElementId()).toBe('question-q-9-edit'));
  });

  it('focuses the empty add field after a question was added', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'POST'
          ? response({
              questions: [question(), question({ id: 'q-2', text: 'A brand new question?' })],
            })
          : response(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    fireEvent.change(await screen.findByRole('textbox', { name: en.addLabel }), {
      target: { value: 'A brand new question?' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.addButton }));
    await waitFor(() => {
      const box = screen.getByRole('textbox', { name: en.addLabel }) as HTMLTextAreaElement;
      expect(box.value).toBe('');
      expect(document.activeElement).toBe(box);
    });
  });

  it('focuses the outcome text after a generation', async () => {
    const generated: GenerationResponse = {
      ...response(),
      generation: { source: 'ai', added: 4, notice: null },
    };
    stubApi((call) => envelope(call.method === 'POST' ? generated : response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.generate }));
    const outcome = await screen.findByText(en.generationAdded(4));
    await waitFor(() => expect(document.activeElement).toBe(outcome));
    expect(outcome.closest('[role="status"]')).not.toBeNull();
  });

  it('puts focus back on the pressed button after a refusal, and on dismissing it', async () => {
    stubApi((call) =>
      call.method === 'PATCH' ? refusal(409, 'PRIORITY_LIMIT_REACHED') : envelope(response()),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: PRIORITY_BUTTON }));
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(activeElementId()).toBe('question-q-1-priority'));
    fireEvent.click(within(alert).getByRole('button', { name: en.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(activeElementId()).toBe('question-q-1-priority');
  });
});

describe('a refusal keeps what the customer did (H2, H3, H4)', () => {
  it('keeps the editor and the draft when a save is refused, and says why next to it', async () => {
    stubApi((call) =>
      call.method === 'PATCH' ? refusal(409, 'QUESTION_DUPLICATE') : envelope(response()),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit:/ }));
    const box = screen.getByRole('textbox', { name: en.editLabel }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'A question I typed with care' } });
    fireEvent.click(screen.getByRole('button', { name: en.save }));
    expect(await screen.findByText(en.errors.QUESTION_DUPLICATE!)).toBeTruthy();
    const kept = screen.getByRole('textbox', { name: en.editLabel }) as HTMLTextAreaElement;
    expect(kept.value).toBe('A question I typed with care');
    expect(kept.getAttribute('aria-invalid')).toBe('true');
    expect(kept.getAttribute('aria-describedby')).toBeTruthy();
    await waitFor(() => expect(activeElementId()).toBe('question-q-1-save'));
  });

  it('keeps the typed question when an add is refused, marks the field, and clears on typing', async () => {
    stubApi((call) =>
      call.method === 'POST' ? refusal(409, 'QUESTION_DUPLICATE') : envelope(response()),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    const box = (await screen.findByRole('textbox', { name: en.addLabel })) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Which dentist is best?' } });
    fireEvent.click(screen.getByRole('button', { name: en.addButton }));
    expect(await screen.findByText(en.errors.QUESTION_DUPLICATE!)).toBeTruthy();
    const kept = screen.getByRole('textbox', { name: en.addLabel }) as HTMLTextAreaElement;
    expect(kept.value).toBe('Which dentist is best?');
    expect(kept.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(kept));

    fireEvent.change(kept, { target: { value: 'Which dentist is best in Kyiv?' } });
    expect(screen.queryByText(en.errors.QUESTION_DUPLICATE!)).toBeNull();
    expect(kept.getAttribute('aria-invalid')).toBeNull();
  });

  it('shows a row action refusal inside that row until it is dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stubApi((call) =>
        call.method === 'PATCH' ? refusal(409, 'PRIORITY_LIMIT_REACHED') : envelope(twoQuestions()),
      );
      render(<QuestionsScreen language="en" siteId="ms-1" />);
      const buttons = await screen.findAllByRole('button', { name: PRIORITY_BUTTON });
      fireEvent.click(buttons[1]!);
      const alert = await screen.findByRole('alert');
      expect(alert.closest('li')?.id).toBe('question-q-2');
      expect(within(alert).getByText(en.errors.PRIORITY_LIMIT_REACHED!)).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(screen.getByRole('alert')).toBe(alert);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what a control is called (M5)', () => {
  it('names every row button after its question, and keeps one name for the priority toggle', async () => {
    stubApi(() => envelope(twoQuestions()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await screen.findByText('Where to fix a crown in Lviv?');
    expect(screen.getByRole('button', { name: 'Edit: Which dentist is best?' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Turn off: Where to fix a crown in Lviv?' }),
    ).toBeTruthy();
    const priority = screen.getByRole('button', { name: 'Priority: Which dentist is best?' });
    expect(priority.getAttribute('aria-pressed')).toBe('false');
  });

  it('cuts a long question in a button name to its start', async () => {
    const long =
      'Яку найкращу стоматологічну клініку для всієї родини ви порадите мешканцям міста?';
    stubApi(() => envelope(response({ questions: [question({ text: long })] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const edit = await screen.findByRole('button', { name: /^Edit:/ });
    const name = edit.getAttribute('aria-label') ?? '';
    expect(name.endsWith('…')).toBe(true);
    expect(name.length).toBeLessThan(80);
  });
});

describe('the text box (M6)', () => {
  it('grows to fit the question it holds', async () => {
    const scrollHeight = vi
      .spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(236);
    try {
      stubApi(() => envelope(response()));
      render(<QuestionsScreen language="en" siteId="ms-1" />);
      fireEvent.click(await screen.findByRole('button', { name: /^Edit:/ }));
      expect(screen.getByRole('textbox', { name: en.editLabel }).style.height).toBe('236px');
    } finally {
      scrollHeight.mockRestore();
    }
  });
});

describe('limits are explained (M7)', () => {
  it('says why Generate is off when the plan has no room, and Add with it', async () => {
    stubApi(() => envelope(response({ limits: { ...response().limits!, countedQuestions: 100 } })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    const generate = await screen.findByRole('button', { name: en.generate });
    expect((generate as HTMLButtonElement).disabled).toBe(true);
    const noteId = generate.getAttribute('aria-describedby');
    expect(document.getElementById(noteId!)?.textContent).toBe(en.noRoom);
    fireEvent.change(screen.getByRole('textbox', { name: en.addLabel }), {
      target: { value: 'One more question?' },
    });
    expect((screen.getByRole('button', { name: en.addButton }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    // The sentence is said once; Generate, Templates and Add all point at it.
    expect(screen.getAllByText(en.noRoom)).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: en.addTemplates }).getAttribute('aria-describedby'),
    ).toBe(noteId);
    expect(
      screen.getByRole('textbox', { name: en.addLabel }).getAttribute('aria-describedby'),
    ).toBe(noteId);
    expect(
      screen.getByRole('button', { name: en.addButton }).getAttribute('aria-describedby'),
    ).toBe(noteId);
  });

  it('turns off the priority toggle of other questions at the priority limit and says why', async () => {
    stubApi(() =>
      envelope(
        response({
          limits: { ...response().limits!, priorityLimit: 1, countedPriority: 1 },
          questions: [
            question({ id: 'q-1', isPriority: true }),
            question({ id: 'q-2', text: 'Where to fix a crown in Lviv?' }),
          ],
        }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const buttons = await screen.findAllByRole('button', { name: PRIORITY_BUTTON });
    expect((buttons[0] as HTMLButtonElement).disabled).toBe(false);
    expect((buttons[1] as HTMLButtonElement).disabled).toBe(true);
    const note = screen.getByText(en.priorityLimitNote);
    expect(buttons[1]!.getAttribute('aria-describedby')).toBe(note.id);
  });
});

describe('order of the screen (M8)', () => {
  it('puts the folded tools above the list on a populated set, next to the counters', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const heading = await screen.findByRole('heading', { name: en.activeTitle(1) });
    const toggle = screen.getByRole('button', { name: en.toolsTitle });
    const counters = screen.getByText('1 of 100 questions · 0 priority of 50');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: en.generate })).toBeNull();
    expect(
      counters.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(toggle.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const generate = screen.getByRole('button', { name: en.generate });
    expect(
      generate.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the empty state first, with the ways to fill it open beside it', async () => {
    stubApi(() => envelope(response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const empty = await screen.findByText(en.emptyTitle);
    const generate = screen.getByRole('button', { name: en.generate });
    expect(empty.compareDocumentPosition(generate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: en.toolsTitle }).getAttribute('aria-expanded')).toBe(
      'true',
    );
  });
});

describe('what the list is called (M9, L16)', () => {
  it('calls the list "Saved questions" and offers no priority for a paused site', async () => {
    stubApi(() =>
      envelope(
        response({
          site: { ...response().site, status: 'paused' },
          questions: [question({ isPriority: true })],
        }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByRole('heading', { name: en.savedTitle(1) })).toBeTruthy();
    expect(screen.queryByText(en.activeTitle(1))).toBeNull();
    expect(screen.queryByRole('button', { name: PRIORITY_BUTTON })).toBeNull();
    expect(document.querySelector('.status-chip')).toBeNull();
  });

  it('calls the list "Saved questions" when the subscription has ended', async () => {
    stubApi(() =>
      envelope(response({ access: { state: 'none', reason: 'canceled' }, limits: null })),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByRole('heading', { name: en.savedTitle(1) })).toBeTruthy();
  });

  it('keeps "Asked every week" for a site under a payment grace period', async () => {
    stubApi(() => envelope(response({ access: { state: 'grace', reason: null } })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByRole('heading', { name: en.activeTitle(1) })).toBeTruthy();
  });
});

describe('when the questions cannot be loaded (M10)', () => {
  it.each([
    [429, 'RATE_LIMITED', en.loadRateLimited],
    [500, 'INTERNAL', en.loadFailed],
  ])('says so in an alert with a retry (%s)', async (status, code, text) => {
    stubApi(() => refusal(status, code));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(text)).toBeTruthy();
    expect(within(alert).getByRole('button', { name: en.retry })).toBeTruthy();
    expect(document.querySelector('.empty')).toBeNull();
  });

  it('says the site was not found and offers no retry', async () => {
    stubApi(() => refusal(404, 'NOT_FOUND'));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(en.loadNotFound)).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
    expect(screen.getByRole('link', { name: new RegExp(en.backToSites) })).toBeTruthy();
  });

  it('moves focus to the list after a retry that works, and to the alert after one that fails', async () => {
    let failing = true;
    stubApi(() => (failing ? refusal(500, 'INTERNAL') : envelope(response())));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.retry }));
    await waitFor(() => expect(activeElementId()).toBe('questions-load-error'));
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: en.retry }));
    await screen.findByText('Which dentist is best?');
    await waitFor(() => expect(activeElementId()).toBe('questions-list-heading'));
  });
});

describe('the outcome and the panels (L12)', () => {
  it('has a status region before any outcome, and lets the customer dismiss one', async () => {
    const generated: GenerationResponse = {
      ...response({ questions: [] }),
      generation: { source: 'none', added: 0, notice: 'nothing-new' },
    };
    stubApi((call) => envelope(call.method === 'POST' ? generated : response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await screen.findByText(en.emptyTitle);
    const region = document.querySelector('.questions-outcome__text');
    expect(region?.getAttribute('role')).toBe('status');
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect(await screen.findByText(en.generationNotices['nothing-new'])).toBeTruthy();
    expect(document.querySelector('.questions-outcome__text')).toBe(region);
    fireEvent.click(screen.getByRole('button', { name: en.dismiss }));
    expect(screen.queryByText(en.generationNotices['nothing-new'])).toBeNull();
    expect(document.querySelector('.questions-outcome__text')).toBe(region);
  });

  it('writes the panel titles as headings', async () => {
    stubApi(() => envelope(response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByRole('heading', { level: 3, name: en.templatesTitle })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: en.addTitle })).toBeTruthy();
  });

  it('announces a turned-off question in the status region', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({ questions: [question({ status: 'disabled' })] })
          : response(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Turn off:/ }));
    const message = await screen.findByText(en.announceTurnedOff);
    expect(message.closest('[role="status"]')).not.toBeNull();
  });
});

describe('a double submit (L15)', () => {
  it('sends one request when a button is pressed twice before the screen re-renders', async () => {
    const calls = stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({ questions: [question({ status: 'disabled' })] })
          : response(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const button = await screen.findByRole('button', { name: /^Turn off:/ });
    act(() => {
      button.click();
      button.click();
    });
    await screen.findByText(en.disabledTitle(1));
    expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
  });
});

describe('moving between screens (I14)', () => {
  it('goes back to the sites list without reloading the page', async () => {
    stubApi(() => envelope(response()));
    window.history.replaceState(null, '', '/monitoring/sites/ms-1/questions');
    const onPopState = vi.fn();
    window.addEventListener('popstate', onPopState);
    try {
      render(<QuestionsScreen language="en" siteId="ms-1" />);
      const back = await screen.findByRole('link', { name: new RegExp(en.backToSites) });
      expect(back.getAttribute('href')).toBe('/monitoring');
      fireEvent.click(back);
      expect(window.location.pathname).toBe('/monitoring');
      expect(onPopState).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('popstate', onPopState);
    }
  });

  it('offers a link to the questions in every site row', async () => {
    const profile = { id: 'p-shop', name: 'Shop', domain: 'https://shop.example' } as SiteProfile;
    stubApi(() =>
      envelope({
        access: { state: 'active', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' },
        limits: {
          tier: 'monitor',
          siteLimit: 3,
          activeSites: 1,
          activationsAllowed: 2,
          activationsUsed: 0,
        },
        sites: [
          {
            id: 'ms-1',
            siteProfileId: profile.id,
            name: 'Shop',
            domain: profile.domain,
            status: 'active',
            pausedReason: null,
            marketLanguage: 'en',
            activatedAt: '2027-01-02T10:00:00.000Z',
            pausedAt: null,
          },
        ],
      }),
    );
    render(<MonitoredSitesScreen language="en" profiles={[profile]} />);
    const link = await screen.findByRole('link', {
      name: sitesCopy.en.questionsLinkFor('shop.example'),
    });
    expect(link.getAttribute('href')).toBe('/monitoring/sites/ms-1/questions');
  });
});
