// Where the tools sit, where an outcome is shown, how the screen is entered, and
// what a paused site is told (design recheck N1 to N5, L9).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MonitoringLink } from './MonitoringLink';
import { QuestionsScreen } from './QuestionsScreen';
import { questionsCopy } from './questions-copy';
import { envelope, question, refusal, response, stubApi } from './questions-test-support';

const en = questionsCopy.en;

function activeElementId(): string | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement.id : null;
}

function threeQuestions() {
  return response({
    questions: [
      question({ id: 'q-1', text: 'Which dentist is best?' }),
      question({ id: 'q-2', text: 'Where to fix a crown in Lviv?', priorityRank: 2 }),
      question({ id: 'q-3', text: 'Who whitens teeth safely?', priorityRank: 3 }),
    ],
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the tools sit above a long list (N1)', () => {
  it('reaches the toggle before the first row in the tab order', async () => {
    stubApi(() => envelope(threeQuestions()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const toggle = await screen.findByRole('button', { name: en.toolsTitle });
    const firstRowButton = screen.getAllByRole('button', { name: /^Priority:/ })[0]!;
    expect(
      toggle.compareDocumentPosition(firstRowButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps an empty set as it was: the empty state first, the tools open after it', async () => {
    stubApi(() => envelope(response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const empty = await screen.findByText(en.emptyTitle);
    const toggle = screen.getByRole('button', { name: en.toolsTitle });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(empty.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the tools open when the first questions arrive from the empty state', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'POST'
          ? {
              ...threeQuestions(),
              generation: { source: 'ai', added: 3, notice: null },
            }
          : response({ questions: [] }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.generate }));
    await screen.findByText(en.generationAdded(3));
    expect(screen.getByRole('button', { name: en.toolsTitle }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: en.generate })).toBeTruthy();
  });
});

describe('the status region is always in the accessibility tree (N2)', () => {
  it('is hidden by clipping and never by display:none', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-questions.css'), 'utf8');
    const rule = /\.questions-outcome\[data-shown='false'\]\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/clip:\s*rect\(0, 0, 0, 0\)/);
    expect(rule![1]).not.toMatch(/display:\s*none/);
    expect(css).not.toMatch(/\.questions-outcome[^{]*\{[^}]*display:\s*none/);
  });

  it('is rendered with its status role before any text, and has no hidden attribute', async () => {
    stubApi(() => envelope(threeQuestions()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await screen.findByText('Which dentist is best?');
    const text = document.querySelector('.questions-outcome__text');
    expect(text?.getAttribute('role')).toBe('status');
    const box = text!.closest('.questions-outcome')!;
    expect(box.getAttribute('data-shown')).toBe('false');
    expect(box.hasAttribute('hidden')).toBe(false);
  });
});

describe('a row action says what happened beside the row (N2)', () => {
  function noteAfter(rowId: string): HTMLElement | null {
    const next = document.getElementById(rowId)?.nextElementSibling;
    return next instanceof HTMLElement && next.classList.contains('questions-note') ? next : null;
  }

  it('shows the priority result after that row, and announces it once in the live region', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({
              questions: threeQuestions().questions.map((item) =>
                item.id === 'q-2' ? { ...item, isPriority: true } : item,
              ),
            })
          : threeQuestions(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Priority: Where to fix/ }));
    await waitFor(() => expect(noteAfter('question-q-2')).not.toBeNull());
    expect(noteAfter('question-q-2')?.textContent).toBe(en.announcePriorityOn);
    const region = document.querySelector('.questions-outcome__text')!;
    expect(region.textContent).toBe(en.announcePriorityOn);
    expect(region.closest('.questions-outcome')?.getAttribute('data-shown')).toBe('false');
  });

  it('puts the turned-off result where the row was, after the row above it', async () => {
    stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({
              questions: threeQuestions().questions.map((item) =>
                item.id === 'q-2' ? { ...item, status: 'disabled' as const } : item,
              ),
            })
          : threeQuestions(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Turn off: Where to fix/ }));
    await waitFor(() => expect(noteAfter('question-q-1')).not.toBeNull());
    expect(noteAfter('question-q-1')?.textContent).toBe(en.announceTurnedOff);
    expect(document.getElementById('question-q-3')).toBe(
      noteAfter('question-q-1')?.nextElementSibling,
    );
  });

  it('shows the saved result after the new row of an edit', async () => {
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
    await waitFor(() => expect(noteAfter('question-q-9')).not.toBeNull());
    expect(noteAfter('question-q-9')?.textContent).toBe(en.announceSaved);
  });

  it('falls back to the visible tools block when there is no row to put it by', async () => {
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
    expect(message.closest('.questions-outcome')?.getAttribute('data-shown')).toBe('true');
    expect(document.querySelector('.questions-note')).toBeNull();
  });
});

describe('the toggle is not the submit button (N3)', () => {
  it.each(['en', 'uk', 'ru'] as const)('names them differently in %s', (language) => {
    const copy = questionsCopy[language];
    expect(copy.toolsTitle).not.toBe(copy.addButton);
    expect(copy.toolsTitle).not.toBe(copy.generate);
  });
});

describe('the limit and the length are explained once (N4)', () => {
  it('says "limit full" once at the top of the tools and points every control at it', async () => {
    stubApi(() => envelope(response({ limits: { ...response().limits!, countedQuestions: 100 } })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.toolsTitle }));
    const note = await screen.findByText(en.noRoom);
    expect(screen.getAllByText(en.noRoom)).toHaveLength(1);
    const panel = note.closest('.questions-tools__panel')!;
    expect(panel.firstElementChild).toBe(note);
    for (const control of [
      screen.getByRole('button', { name: en.generate }),
      screen.getByRole('button', { name: en.addTemplates }),
      screen.getByRole('textbox', { name: en.addLabel }),
      screen.getByRole('button', { name: en.addButton }),
    ]) {
      expect(control.getAttribute('aria-describedby')).toContain(note.id);
    }
  });

  it('counts the characters in the too-long message', async () => {
    stubApi(() => envelope(response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const box = await screen.findByRole('textbox', { name: en.addLabel });
    fireEvent.change(box, { target: { value: `${'a'.repeat(30)} ${'b'.repeat(274)}` } });
    expect(screen.getByText(en.tooLong(300, 305))).toBeTruthy();
    expect(en.tooLong(300, 305)).toContain('305 of 300');
  });
});

describe('focus on arrival (N5)', () => {
  it('starts on the heading of the screen', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(activeElementId()).toBe('questions-title');
    await screen.findByText('Which dentist is best?');
    expect(activeElementId()).toBe('questions-title');
  });

  it('moves to the alert when the first load fails', async () => {
    stubApi(() => refusal(500, 'INTERNAL'));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await screen.findByRole('alert');
    await waitFor(() => expect(activeElementId()).toBe('questions-load-error'));
  });

  it('leaves focus alone when the customer has moved on before a first load fails', async () => {
    let fail: () => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            fail = () => resolve(refusal(500, 'INTERNAL'));
          }),
      ),
    );
    render(
      <>
        <button id="elsewhere" type="button">
          elsewhere
        </button>
        <QuestionsScreen language="en" siteId="ms-1" />
      </>,
    );
    document.getElementById('elsewhere')?.focus();
    fail();
    await screen.findByRole('alert');
    expect(activeElementId()).toBe('elsewhere');
  });

  it('puts focus on the heading of the next screen after a link is followed', async () => {
    function Harness() {
      const [path, setPath] = useState(window.location.pathname);
      useEffect(() => {
        const onPopState = () => setPath(window.location.pathname);
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
      }, []);
      return path === '/monitoring' ? (
        <section className="monitoring-window">
          <h2 id="sites-heading" tabIndex={-1}>
            Sites
          </h2>
        </section>
      ) : (
        <section className="monitoring-window">
          <MonitoringLink to="/monitoring">Back to sites</MonitoringLink>
        </section>
      );
    }
    window.history.replaceState(null, '', '/monitoring/sites/ms-1/questions');
    render(<Harness />);
    const link = screen.getByRole('link', { name: 'Back to sites' });
    link.focus();
    fireEvent.click(link);
    await waitFor(() => expect(activeElementId()).toBe('sites-heading'));
  });

  it('does not take focus from a control the customer reached first', async () => {
    window.history.replaceState(null, '', '/monitoring/sites/ms-1/questions');
    render(
      <section className="monitoring-window">
        <MonitoringLink to="/monitoring">Back to sites</MonitoringLink>
        <button id="other" type="button">
          other
        </button>
        <h2 id="late-heading" tabIndex={-1}>
          Late
        </h2>
      </section>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Back to sites' }));
    document.getElementById('other')?.focus();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(activeElementId()).toBe('other');
  });
});

describe('a site that is not being asked does not say it is asked weekly (L9)', () => {
  it.each(['en', 'uk', 'ru'] as const)(
    'uses a plain intro and plain counters for a paused site in %s',
    async (language) => {
      const copy = questionsCopy[language];
      stubApi(() =>
        envelope(
          response({
            site: { ...response().site, status: 'paused' },
            limits: { ...response().limits!, allAskedWeekly: true },
          }),
        ),
      );
      render(<QuestionsScreen language={language} siteId="ms-1" />);
      await screen.findByText('Which dentist is best?');
      expect(screen.getByText(copy.introReadOnly)).toBeTruthy();
      expect(screen.queryByText(copy.intro)).toBeNull();
      expect(screen.queryByText(copy.allAskedWeekly)).toBeNull();
      expect(screen.getByText(copy.questionCount(1, 100))).toBeTruthy();
      expect(copy.introReadOnly).not.toMatch(/every week|щотижня|каждую неделю/i);
    },
  );

  it('keeps the weekly intro for an active site', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await screen.findByText('Which dentist is best?');
    expect(screen.getByText(en.intro)).toBeTruthy();
    expect(within(document.body).queryByText(en.introReadOnly)).toBeNull();
  });
});

describe('the add result can be reached from the add field (package-4 LOW)', () => {
  const added = 'A brand new question?';

  function addedSet() {
    return response({
      questions: [question(), question({ id: 'q-2', text: added, priorityRank: 2 })],
    });
  }

  async function addOne(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: en.toolsTitle }));
    fireEvent.change(await screen.findByRole('textbox', { name: en.addLabel }), {
      target: { value: added },
    });
    fireEvent.click(screen.getByRole('button', { name: en.addButton }));
  }

  it('offers a way from the add form to the note beside the new row, and focuses it', async () => {
    stubApi((call) => envelope(call.method === 'POST' ? addedSet() : response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await addOne();
    const jump = await screen.findByRole('button', { name: en.showNote });
    const note = document.getElementById('questions-row-note');
    expect(note?.textContent).toBe(en.announceAdded);
    expect(note?.getAttribute('tabindex')).toBe('-1');
    expect(note?.previousElementSibling?.id).toBe('question-q-2');
    fireEvent.click(jump);
    expect(document.activeElement).toBe(note);
  });

  it('offers nothing when the result is not shown in the list', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.toolsTitle }));
    expect(screen.queryByRole('button', { name: en.showNote })).toBeNull();
  });

  it.each(['uk', 'ru'] as const)('has the words in %s', (language) => {
    expect(questionsCopy[language].showNote).not.toBe('');
    expect(questionsCopy[language].showNote).not.toBe(en.showNote);
  });
});

describe('the title bar does not repeat the page heading (package-4 LOW)', () => {
  it.each(['en', 'uk', 'ru'] as const)('says the area in the title bar in %s', async (language) => {
    const copy = questionsCopy[language];
    stubApi(() => envelope(response()));
    const { container } = render(<QuestionsScreen language={language} siteId="ms-1" />);
    await screen.findByRole('heading', { level: 2, name: copy.pageTitle });
    expect(container.querySelector('.window__titlebar')?.textContent).toBe(copy.windowTitle);
    expect(copy.windowTitle).not.toBe(copy.pageTitle);
    expect(copy.pageTitle).not.toContain(copy.windowTitle);
  });
});

describe('disabled buttons stay readable (package-4 LOW)', () => {
  it('darkens the disabled label on every button in the monitoring window (add-site form included)', () => {
    const questionsCss = readFileSync(
      resolve(process.cwd(), 'src/styles/monitoring-questions.css'),
      'utf8',
    );
    const baseCss = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-base.css'), 'utf8');
    expect(questionsCss).toMatch(
      /\.questions-screen \.button:disabled\s*\{[^}]*color: var\(--plat-600\)/,
    );
    expect(baseCss).toMatch(
      /\.monitoring-window \.button:disabled\s*\{[^}]*color: var\(--plat-600\)/,
    );
  });
});
