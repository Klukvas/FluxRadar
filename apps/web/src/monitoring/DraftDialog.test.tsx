import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActionDraftKind, ActionDraftView } from './actions-api';
import { DraftDialog, draftCopy } from './DraftDialog';

// The API's own sample is the payload the real draft route sends; the dialog is tested against it.
const SAMPLE_PATH = '../api/src/monitoring/actions/fixtures/draft.sample.json';
const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as ActionDraftView;
const en = draftCopy.en;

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

interface Sent {
  readonly path: string;
  readonly body: unknown;
}

function stubDraftApi(respond: () => Response): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({
        path: new URL(url).pathname,
        body: JSON.parse(String(init?.body ?? 'null')),
      });
      return respond();
    }),
  );
  return sent;
}

function Dialog(props: {
  readonly kind?: ActionDraftKind;
  readonly left?: number;
  readonly nextSlot?: string | null;
  readonly language?: 'en' | 'uk' | 'ru';
  readonly onCreated?: (kind: ActionDraftKind) => void;
  readonly onLimitReached?: () => void;
  readonly onSlotUsed?: () => void;
  readonly onClose?: () => void;
}) {
  return (
    <DraftDialog
      language={props.language ?? 'en'}
      siteId="site_1"
      actionId="act_question"
      itemTitle="Add a page that answers: How much do dental implants cost in Kyiv?"
      kind={props.kind ?? 'schema'}
      draftsLeftThisMonth={props.left ?? 8}
      nextDraftSlotDate={props.nextSlot ?? null}
      displayTimeZone="Europe/Kyiv"
      onClose={props.onClose ?? (() => undefined)}
      onCreated={props.onCreated ?? (() => undefined)}
      onLimitReached={props.onLimitReached ?? (() => undefined)}
      onSlotUsed={props.onSlotUsed ?? (() => undefined)}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the draft sample', () => {
  it('shows the banner and what the kind is before anything is generated', () => {
    render(<Dialog kind="schema" />);
    const dialog = screen.getByRole('dialog', { name: en.dialogTitle('schema') });
    expect(within(dialog).getByText('Draft: check every fact before publishing')).toBeTruthy();
    expect(within(dialog).getByText(en.kindHelp.schema)).toBeTruthy();
    expect(within(dialog).queryByRole('textbox')).toBeNull();
  });

  it('generates the draft of the chosen kind and shows its text read only', async () => {
    const sent = stubDraftApi(() => envelope(sample));
    const onCreated = vi.fn();
    render(<Dialog kind="schema" onCreated={onCreated} />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    const field = (await screen.findByRole('textbox', {
      name: en.resultLabel,
    })) as HTMLTextAreaElement;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(sample.contentText);
    expect(sent).toEqual([
      { path: '/monitoring/sites/site_1/actions/act_question/drafts', body: { kind: 'schema' } },
    ]);
    expect(onCreated).toHaveBeenCalledWith('schema');
    // The banner stays on the screen next to the text.
    expect(screen.getByText(en.banner)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(screen.getByRole('button', { name: en.generateAgain })).toBeTruthy();
  });

  it('says each kind in the interface language and keeps the banner words', () => {
    render(<Dialog kind="llms-txt" language="uk" />);
    expect(screen.getByText(draftCopy.uk.banner)).toBeTruthy();
    expect(draftCopy.uk.banner).toBe('Чернетка: перевірте кожен факт перед публікацією');
    expect(draftCopy.ru.banner).toBe('Черновик: проверьте каждый факт перед публикацией');
    // llms.txt is never presented as improving visibility (section 3 I, statement 1).
    expect(screen.getByText(draftCopy.uk.kindHelp['llms-txt'])).toBeTruthy();
    expect(en.kindHelp['llms-txt']).toMatch(/no answer engine has confirmed/);
    expect(en.kindHelp.faq).toMatch(/no promise of a rich result/);
  });
});

describe('text with markup in it', () => {
  const hostile: ActionDraftView = {
    ...sample,
    kind: 'llms-txt',
    contentText: '# <script>alert(1)</script> Clinic\n<img src=x onerror=alert(2)> <b>bold</b>',
  };

  it('is shown as text, never as HTML', async () => {
    stubDraftApi(() => envelope(hostile));
    const { baseElement } = render(<Dialog kind="llms-txt" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    const field = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    expect(field.value).toBe(hostile.contentText);
    expect(baseElement.querySelector('script')).toBeNull();
    expect(baseElement.querySelector('img')).toBeNull();
    expect(baseElement.querySelector('b')).toBeNull();
    expect(field.textContent).toContain('<script>alert(1)</script>');
  });
});

describe('the FAQ counter', () => {
  it('says how many FAQ drafts are left and counts one down once a draft is made', async () => {
    stubDraftApi(() => envelope({ ...sample, kind: 'faq' }));
    const onCreated = vi.fn();
    render(<Dialog kind="faq" left={8} onCreated={onCreated} />);
    expect(screen.getByText('8 of 10 FAQ drafts left this month')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    await screen.findByRole('textbox');
    expect(screen.getByText('7 of 10 FAQ drafts left this month')).toBeTruthy();
    expect(onCreated).toHaveBeenCalledWith('faq');
  });

  it('is not shown for the free kinds, which say they use none', () => {
    render(<Dialog kind="schema" left={8} />);
    expect(screen.queryByText(/FAQ drafts left/)).toBeNull();
    expect(screen.getByText(en.freeNote)).toBeTruthy();
  });

  it('stops Generate when none is left and says when the next one comes', () => {
    render(<Dialog kind="faq" left={0} nextSlot="2027-02-01T00:00:00.000Z" />);
    expect(screen.getByText(/0 of 10 FAQ drafts left this month/)).toBeTruthy();
    expect(screen.getByText(/The next FAQ draft is available from 1 Feb 2027\./)).toBeTruthy();
    expect((screen.getByRole('button', { name: en.generate }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe('the next FAQ slot date', () => {
  it.each(['en', 'uk', 'ru'] as const)('ends the sentence with one full stop (%s)', (language) => {
    render(<Dialog kind="faq" left={0} nextSlot="2027-02-01T00:00:00.000Z" language={language} />);
    const counter = document.querySelector('[data-draft-counter="faq"]');
    expect(counter?.textContent).toMatch(/2027[^.]*(\s[рг])?\.$/);
    expect(counter?.textContent).not.toContain('..');
  });
});

describe('a refusal', () => {
  it.each([
    [
      'en',
      'Drafts are paused for now. Nothing was charged and this month’s draft allowance was not reduced. Try again once they resume.',
    ],
    [
      'uk',
      'Чернетки зараз призупинено. Нічого не списано, і це не зменшило ліміт чернеток цього місяця. Спробуйте ще раз, коли їх відновлять.',
    ],
    [
      'ru',
      'Черновики сейчас приостановлены. Ничего не списано, и это не уменьшило лимит черновиков этого месяца. Попробуйте ещё раз, когда их возобновят.',
    ],
  ] as const)('says drafts are paused when the server holds them (%s)', async (language, said) => {
    stubDraftApi(() => refusal(409, 'MONITORING_GENERATION_HELD'));
    const onSlotUsed = vi.fn();
    render(<Dialog kind="faq" language={language} onSlotUsed={onSlotUsed} />);
    fireEvent.click(screen.getByRole('button', { name: draftCopy[language].generate }));
    const alert = await within(screen.getByRole('dialog')).findByRole('alert');
    expect(alert.textContent).toContain(said);
    // A held draft takes no FAQ slot.
    expect(screen.getByText(draftCopy[language].faqLeft(8))).toBeTruthy();
    expect(onSlotUsed).not.toHaveBeenCalled();
  });

  it('stays inside the dialog as an alert and puts focus back on Generate to try again', async () => {
    let answer = refusal(502, 'BUDGET_STOPPED');
    stubDraftApi(() => answer);
    render(<Dialog kind="faq" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    const dialog = screen.getByRole('dialog');
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain(en.errors.BUDGET_STOPPED);
    const generate = screen.getByRole('button', { name: en.generate });
    await waitFor(() => expect(document.activeElement).toBe(generate));
    // The slot is not counted down by a refusal.
    expect(screen.getByText('8 of 10 FAQ drafts left this month')).toBeTruthy();
    answer = envelope({ ...sample, kind: 'faq' });
    fireEvent.click(generate);
    await screen.findByRole('textbox');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says something plain for a refusal it has no sentence for', async () => {
    stubDraftApi(() => refusal(500, 'SOMETHING_NEW'));
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.genericError);
  });
});

describe('a refusal that has its own sentence', () => {
  it('uses up the FAQ counter on DRAFT_LIMIT and disables Generate (N3)', async () => {
    stubDraftApi(() => refusal(409, 'DRAFT_LIMIT'));
    render(<Dialog kind="faq" left={3} />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    await screen.findByRole('alert');
    expect(screen.getByText(/^0 of 10 FAQ drafts left this month/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(en.errors.DRAFT_LIMIT);
    expect((screen.getByRole('button', { name: en.generate }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: en.close })),
    );
  });

  it('says the item is gone on 404 and the hourly limit on 429, in every language (N3)', async () => {
    let answer = refusal(404, 'NOT_FOUND');
    stubDraftApi(() => answer);
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.errors.NOT_FOUND);
    answer = refusal(429, 'RATE_LIMITED');
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(en.errors.RATE_LIMITED),
    );
    expect(en.errors.RATE_LIMITED).toMatch(/20 drafts per hour/);
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(draftCopy[language].errors.NOT_FOUND?.length ?? 0).toBeGreaterThan(10);
      expect(draftCopy[language].errors.RATE_LIMITED).toMatch(/20/);
    }
  });
});

describe('refusals that need their own honest sentence', () => {
  it.each([
    [409, 'BUDGET_BLOCKED'],
    [500, 'DRAFT_STORE_FAILED'],
  ] as const)('says what happened on %i %s, not "try again"', async (status, code) => {
    stubDraftApi(() => refusal(status, code));
    render(<Dialog kind="faq" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.errors[code]);
    expect(alert.textContent).not.toContain(en.genericError);
  });

  it('keeps Generate off after the stopped-budget refusal is dismissed, with focus on Close first', async () => {
    stubDraftApi(() => refusal(409, 'BUDGET_BLOCKED'));
    render(<Dialog kind="faq" />);
    const generate = screen.getByRole('button', { name: en.generate }) as HTMLButtonElement;
    fireEvent.click(generate);
    await screen.findByRole('alert');
    expect(generate.disabled).toBe(true);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: en.close })),
    );
    fireEvent.click(screen.getByRole('button', { name: en.dismissError }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(generate.disabled).toBe(true);
  });

  it('keeps one line about the stopped spending once its message is dismissed', async () => {
    stubDraftApi(() => refusal(409, 'BUDGET_BLOCKED'));
    render(<Dialog kind="faq" />);
    expect(screen.queryByText(en.spendBlockedNote)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    await screen.findByRole('alert');
    // The alert says why while it is there: the line does not repeat it.
    expect(screen.queryByText(en.spendBlockedNote)).toBeNull();
    const generate = screen.getByRole('button', { name: en.generate });
    expect(generate.getAttribute('aria-describedby')).toBeNull();
    const dismiss = screen.getByRole('button', { name: en.dismissError });
    dismiss.focus();
    fireEvent.click(dismiss);
    const line = screen.getByText(en.spendBlockedNote);
    expect(line.className).toBe('muted');
    expect(generate.getAttribute('aria-describedby')).toBe(line.id);
    expect(line.id).not.toBe('');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.close }));
  });

  it('words that line about stopped spending, not about a monthly limit, in every language', () => {
    expect(en.spendBlockedNote).toMatch(/^FAQ drafts .*spending on your account is stopped/);
    expect(draftCopy.uk.spendBlockedNote).toMatch(/^Чернетки FAQ /);
    expect(draftCopy.ru.spendBlockedNote).toMatch(/^Черновики FAQ /);
    expect(draftCopy.uk.spendBlockedNote).toMatch(/витрати на вашому обліковому записі зупинено/);
    expect(draftCopy.ru.spendBlockedNote).toMatch(/расходы по вашей учётной записи остановлены/);
  });

  it('puts focus back on Generate when a message that can be retried is dismissed', async () => {
    stubDraftApi(() => refusal(429, 'RATE_LIMITED'));
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    await screen.findByRole('alert');
    const dismiss = screen.getByRole('button', { name: en.dismissError });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en.generate }));
    expect(screen.queryByText(en.spendBlockedNote)).toBeNull();
  });

  it('tells a stopped budget from a plan limit that waiting would lift, in every language', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const errors = draftCopy[language].errors;
      expect(errors.BUDGET_BLOCKED).toBeTruthy();
      expect(errors.BUDGET_BLOCKED).not.toBe(errors.BUDGET_STOPPED);
      expect(errors.DRAFT_STORE_FAILED).toMatch(/10/);
    }
  });
});

describe('closing while a draft is being made (N2)', () => {
  /** An answer the test releases by hand, so "busy" lasts as long as the test needs. */
  function stubHeldDraftApi(): { release: (response: Response) => void } {
    let release: (response: Response) => void = () => undefined;
    const held = new Promise<Response>((resolveHeld) => {
      release = resolveHeld;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => held),
    );
    return { release };
  }

  it('wraps Shift+Tab from the draft text to the last control and Tab from the last to the first', async () => {
    stubDraftApi(() => envelope(sample));
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    const field = await screen.findByRole('textbox', { name: en.resultLabel });
    const dialog = screen.getByRole('dialog');
    const controls = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not([disabled]), textarea'),
    );
    expect(controls[0]).toBe(field);
    const last = controls[controls.length - 1] as HTMLElement;
    field.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(field);
  });

  it('ignores Escape, a click outside and Close until the draft is there, then hands it over', async () => {
    const { release } = stubHeldDraftApi();
    const onClose = vi.fn();
    const onCreated = vi.fn();
    render(<Dialog kind="faq" onClose={onClose} onCreated={onCreated} />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect(screen.getByText(en.generating, { selector: 'p.sr-only' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.mouseDown(document.querySelector('.modal-backdrop') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: en.close }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: en.close }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    release(envelope({ ...sample, kind: 'faq' }));
    await screen.findByRole('textbox');
    expect(onCreated).toHaveBeenCalledWith('faq');
    fireEvent.click(screen.getByRole('button', { name: en.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still tells the list about a draft that arrives after the dialog was unmounted', async () => {
    const { release } = stubHeldDraftApi();
    const onCreated = vi.fn();
    const { unmount } = render(<Dialog kind="faq" onCreated={onCreated} />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    unmount();
    release(envelope({ ...sample, kind: 'faq' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('faq'));
  });

  it('says "Generating…" in a polite live region only while it is working', async () => {
    const { release } = stubHeldDraftApi();
    render(<Dialog kind="schema" />);
    const region = document.querySelector('p.sr-only[aria-live="polite"]') as HTMLElement;
    expect(region.textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect(region.textContent).toBe(en.generating);
    release(envelope(sample));
    await screen.findByRole('textbox');
    expect(region.textContent).toBe('');
  });
});

describe('copy', () => {
  it('copies the text and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    stubDraftApi(() => envelope(sample));
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    fireEvent.click(await screen.findByRole('button', { name: en.copy }));
    await screen.findByText(en.copied);
    expect(writeText).toHaveBeenCalledWith(sample.contentText);
  });

  it('says so when the browser refuses, instead of staying silent', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    stubDraftApi(() => envelope(sample));
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    fireEvent.click(await screen.findByRole('button', { name: en.copy }));
    await screen.findByText(en.copyFailed);
  });
});

describe('focus', () => {
  function Harness() {
    const [isOpen, setIsOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setIsOpen(true)}>
          open draft
        </button>
        {isOpen ? <Dialog onClose={() => setIsOpen(false)} /> : null}
      </>
    );
  }

  it('moves into the dialog on the Generate button and returns to the trigger on Close', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'open draft' });
    trigger.focus();
    fireEvent.click(trigger);
    const generate = await screen.findByRole('button', { name: en.generate });
    await waitFor(() => expect(document.activeElement).toBe(generate));
    fireEvent.click(screen.getByRole('button', { name: en.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('closes with Escape and returns to the trigger', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'open draft' });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole('dialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('the review round', () => {
  it('L1: shows the draft under React StrictMode, which runs the effect cleanup once', async () => {
    stubDraftApi(() => envelope(sample));
    const onCreated = vi.fn();
    render(
      <StrictMode>
        <Dialog kind="schema" onCreated={onCreated} />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect(((await screen.findByRole('textbox')) as HTMLTextAreaElement).value).toBe(
      sample.contentText,
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
    // Busy is over: the button reads "Generate again" and is not marked busy.
    const again = screen.getByRole('button', { name: en.generateAgain });
    expect(again.getAttribute('aria-busy')).toBe('false');
  });

  it('R4: keeps the focus on Generate while busy, so Tab cannot leave the dialog', async () => {
    let release: (response: Response) => void = () => undefined;
    const held = new Promise<Response>((resolveHeld) => {
      release = resolveHeld;
    });
    const fetchStub = vi.fn(() => held);
    vi.stubGlobal('fetch', fetchStub);
    render(<Dialog kind="schema" />);
    const generate = screen.getByRole('button', { name: en.generate }) as HTMLButtonElement;
    await waitFor(() => expect(document.activeElement).toBe(generate));
    fireEvent.click(generate);
    const busy = screen.getByRole('button', { name: en.generating }) as HTMLButtonElement;
    // Not `disabled` (a disabled button drops focus to the page); marked unavailable instead.
    expect(busy.disabled).toBe(false);
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    release(envelope(sample));
    await screen.findByRole('textbox');
  });

  it('R5: tells the list when the month is used up, even after the dialog is gone', async () => {
    stubDraftApi(() => refusal(409, 'DRAFT_LIMIT'));
    const onLimitReached = vi.fn();
    render(<Dialog kind="faq" onLimitReached={onLimitReached} />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    await screen.findByRole('alert');
    expect(onLimitReached).toHaveBeenCalledTimes(1);
  });

  it('R6: reads a 404 as "the item is gone" whatever code it carries', async () => {
    stubDraftApi(() => refusal(404, 'SOMETHING_ELSE'));
    render(<Dialog kind="schema" />);
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.errors.NOT_FOUND);
  });

  it('M1: puts the body and the footer in separate boxes, so only the body scrolls', () => {
    stubDraftApi(() => envelope(sample));
    render(<Dialog />);
    const body = document.querySelector('.actions-draft__body') as HTMLElement;
    const footer = document.querySelector('.actions-draft__footer') as HTMLElement;
    expect(within(body).getByText(en.banner)).toBeTruthy();
    expect(within(footer).getByRole('button', { name: en.generate })).toBeTruthy();
    expect(within(footer).getByRole('button', { name: en.close })).toBeTruthy();
    expect(body.contains(footer)).toBe(false);
  });
});

describe('a failure that still counts as one of the month’s FAQ drafts', () => {
  const counterText = () => document.querySelector('[data-draft-counter="faq"]')?.textContent;

  it.each([
    [502, 'DRAFT_FAILED'],
    [500, 'DRAFT_STORE_FAILED'],
  ] as const)('lowers the FAQ counter and tells the list on %i %s', async (status, code) => {
    stubDraftApi(() => refusal(status, code));
    const onSlotUsed = vi.fn();
    const onCreated = vi.fn();
    render(<Dialog kind="faq" left={8} onSlotUsed={onSlotUsed} onCreated={onCreated} />);
    expect(counterText()).toBe(en.faqLeft(8));
    fireEvent.click(screen.getByRole('button', { name: en.generate }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      code === 'DRAFT_FAILED' ? en.draftFailedCounted : en.errors.DRAFT_STORE_FAILED,
    );
    expect(counterText()).toBe(en.faqLeft(7));
    expect(onSlotUsed).toHaveBeenCalledTimes(1);
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('says the FAQ draft still counts, in every language', () => {
    expect(en.draftFailedCounted).toBe(
      'The FAQ draft could not be made. It still counts as one of this month’s 10.',
    );
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(draftCopy[language].draftFailedCounted).toMatch(/10/);
      expect(draftCopy[language].draftFailedNotCounted.length).toBeGreaterThan(10);
    }
  });

  it('counts it "in" the ten drafts of the month in Russian and Ukrainian', () => {
    // Ukrainian takes "все" after a vowel ("Вона") and "усе" after a consonant ("FAQ").
    for (const [language, failed, notStored] of [
      [
        'ru',
        'всё равно входит в 10 черновиков этого месяца',
        'всё равно входит в 10 черновиков этого месяца',
      ],
      [
        'uk',
        'Вона все одно входить до 10 чернеток цього місяця',
        'FAQ усе одно входить до 10 чернеток цього місяця',
      ],
    ] as const) {
      expect(draftCopy[language].draftFailedCounted).toContain(failed);
      expect(draftCopy[language].errors.DRAFT_STORE_FAILED).toContain(notStored);
    }
  });

  it('closes the slot when the last one is used by a failure', async () => {
    stubDraftApi(() => refusal(502, 'DRAFT_FAILED'));
    render(<Dialog kind="faq" left={1} />);
    const generate = screen.getByRole('button', { name: en.generate }) as HTMLButtonElement;
    fireEvent.click(generate);
    await screen.findByRole('alert');
    expect(counterText()).toBe(en.faqLeft(0));
    expect(generate.disabled).toBe(true);
  });

  it.each(['schema', 'llms-txt'] as const)(
    'says nothing was counted for a failed %s draft and leaves the list alone',
    async (kind) => {
      stubDraftApi(() => refusal(502, 'DRAFT_FAILED'));
      const onSlotUsed = vi.fn();
      render(<Dialog kind={kind} onSlotUsed={onSlotUsed} />);
      fireEvent.click(screen.getByRole('button', { name: en.generate }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(en.draftFailedNotCounted);
      expect(alert.textContent).not.toContain('counts as one');
      expect(onSlotUsed).not.toHaveBeenCalled();
    },
  );
});
