import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { QuestionsScreen } from './QuestionsScreen';
import type { GenerationResponse } from './questions-api';
import { questionsCopy } from './questions-copy';
import { envelope, question, refusal, response, stubApi } from './questions-test-support';

const LONG_UK =
  'Яку найкращу стоматологічну клініку для всієї родини з дитячим відділенням та можливістю лікування під наркозом ви порадите мешканцям невеликого міста?';

const en = questionsCopy.en;

const PRIORITY_BUTTON = /^Priority:/;
const EDIT_BUTTON = /^Edit:/;
const TURN_OFF_BUTTON = /^Turn off:/;

/** The block for adding questions is folded on a set that already has some. */
async function openTools(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: en.toolsTitle }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the question set screen', () => {
  it('shows the questions with the counters of the plan', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByText('Which dentist is best?')).toBeTruthy();
    expect(screen.getByText('1 of 100 questions · 0 priority of 50')).toBeTruthy();
    expect(screen.getByText('Generations this month: 0 of 2')).toBeTruthy();
  });

  it('drops the priority counter where every question is asked weekly', async () => {
    stubApi(() =>
      envelope(
        response({
          limits: {
            questionLimit: 25,
            countedQuestions: 1,
            priorityLimit: 25,
            countedPriority: 0,
            allAskedWeekly: true,
            generationsAllowed: 2,
            generationsUsed: 0,
            pausedQuestions: 0,
          },
        }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByText('1 of 25 questions')).toBeTruthy();
    expect(screen.getByText(en.allAskedWeekly)).toBeTruthy();
    expect(screen.queryByRole('button', { name: PRIORITY_BUTTON })).toBeNull();
  });

  it('shows an empty state with a way to start when the site has no questions yet', async () => {
    stubApi(() =>
      envelope(
        response({
          questions: [],
          limits: { ...response().limits!, countedQuestions: 0 },
        }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByText(en.emptyTitle)).toBeTruthy();
    expect(screen.getByRole('button', { name: en.generate })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.addButton })).toBeTruthy();
  });

  it('keeps a long Ukrainian question whole in its own wrapping block', async () => {
    stubApi(() =>
      envelope(
        response({
          site: { ...response().site, marketLanguage: 'uk' },
          questions: [question({ text: LONG_UK, language: 'uk' })],
        }),
      ),
    );
    render(<QuestionsScreen language="uk" siteId="ms-1" />);
    const text = await screen.findByText(LONG_UK);
    expect(text.className).toBe('question__text');
    expect(text.textContent).toBe(LONG_UK);
  });

  it('marks a question as priority and sends only that change', async () => {
    let listed = response();
    const calls = stubApi((call) => {
      if (call.method === 'PATCH') {
        listed = response({ questions: [question({ isPriority: true })] });
        return envelope(listed);
      }
      return envelope(listed);
    });
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: PRIORITY_BUTTON }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: PRIORITY_BUTTON }).getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.path).toBe('/monitoring/sites/ms-1/questions/q-1');
    expect(patch?.body).toEqual({ isPriority: true });
  });

  it('edits a question by sending its new text, and checks the length first', async () => {
    const calls = stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: EDIT_BUTTON }));
    const box = screen.getByRole('textbox', { name: en.editLabel });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'ab' } });
    expect(screen.getByText(en.tooShort(6))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.save }));
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);

    fireEvent.change(box, { target: { value: '  Which dentist   is the cheapest?  ' } });
    fireEvent.click(screen.getByRole('button', { name: en.save }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH')).toBe(true));
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      text: 'Which dentist is the cheapest?',
    });
  });

  it('turns a question off and offers it again under the turned-off ones', async () => {
    const calls = stubApi((call) =>
      envelope(
        call.method === 'PATCH'
          ? response({
              questions: [question({ status: 'disabled', disabledAt: '2027-01-20T10:00:00.000Z' })],
            })
          : response(),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: TURN_OFF_BUTTON }));
    const summary = await screen.findByText(en.disabledTitle(1));
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({ status: 'disabled' });
    expect(
      within(summary.closest('details')!).getByRole('button', { name: /^Turn on:/ }),
    ).toBeTruthy();
  });

  it('adds a question the customer typed and clears the form', async () => {
    let listed = response();
    const calls = stubApi((call) => {
      if (call.method === 'POST') {
        listed = response({
          questions: [
            question(),
            question({ id: 'q-2', text: 'A brand new question?', priorityRank: 2 }),
          ],
        });
        return envelope(listed, 201);
      }
      return envelope(listed);
    });
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    const box = await screen.findByRole('textbox', { name: en.addLabel });
    fireEvent.change(box, { target: { value: 'A brand new question?' } });
    fireEvent.click(screen.getByRole('button', { name: en.addButton }));
    expect(await screen.findByText('A brand new question?', { selector: 'p' })).toBeTruthy();
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      text: 'A brand new question?',
    });
    await waitFor(() =>
      expect(
        (screen.getByRole('textbox', { name: en.addLabel }) as HTMLTextAreaElement).value,
      ).toBe(''),
    );
  });

  it('says honestly when generation fell back to templates', async () => {
    const generated: GenerationResponse = {
      ...response({ questions: [question({ source: 'template' })] }),
      generation: { source: 'templates', added: 10, notice: 'ai-unavailable' },
    };
    const calls = stubApi((call) =>
      call.method === 'POST' ? envelope(generated) : envelope(response({ questions: [] })),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.generate }));
    expect(await screen.findByText(/Generating with AI is not available right now/)).toBeTruthy();
    expect(screen.getByText(/Added 10 template questions/)).toBeTruthy();
    expect(calls.find((call) => call.method === 'POST')?.path).toBe(
      '/monitoring/sites/ms-1/questions/generate',
    );
  });

  it.each([
    ['ai-unusable', /counts as one of your monthly generations/],
    ['limit-reached', /question limit filled up meanwhile/],
    ['site-changed', /switched off or the subscription changed/],
  ] as const)(
    'shows the %s outcome of a generation as a sentence, not an error',
    async (notice, text) => {
      const generated: GenerationResponse = {
        ...response({ questions: [] }),
        generation: { source: 'none', added: 0, notice },
      };
      stubApi((call) =>
        call.method === 'POST' ? envelope(generated) : envelope(response({ questions: [] })),
      );
      render(<QuestionsScreen language="en" siteId="ms-1" />);
      fireEvent.click(await screen.findByRole('button', { name: en.generate }));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText(en.genericError)).toBeNull();
    },
  );

  it('refuses text without letters or with invisible characters before it asks the server', async () => {
    const calls = stubApi(() => envelope(response({ questions: [] })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const box = await screen.findByRole('textbox', { name: en.addLabel });
    fireEvent.change(box, { target: { value: '1234 5678 ?!' } });
    expect(screen.getByText(en.noLetters)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'Which dentist\u200B is best?' } });
    expect(screen.getByText(en.invisibleCharacters)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.addButton }));
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('asks the customer to choose a niche before it adds templates', async () => {
    const calls = stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    const add = await screen.findByRole('button', { name: en.addTemplates });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox', { name: en.nicheLabel }), {
      target: { value: 'car-service' },
    });
    expect((add as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(add);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ nicheKey: 'car-service' });
  });

  it('preselects the niche read from the profile', async () => {
    stubApi(() => envelope(response({ detectedNiche: 'dentistry' })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    const niche = (await screen.findByRole('combobox', {
      name: en.nicheLabel,
    })) as HTMLSelectElement;
    expect(niche.value).toBe('dentistry');
  });

  it('turns a refusal into a sentence and keeps the list as it was', async () => {
    stubApi((call) =>
      call.method === 'PATCH' ? refusal(409, 'PRIORITY_LIMIT_REACHED') : envelope(response()),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: PRIORITY_BUTTON }));
    expect(await screen.findByText(en.errors.PRIORITY_LIMIT_REACHED!)).toBeTruthy();
    expect(screen.queryByText('server text')).toBeNull();
    expect(screen.getByText('Which dentist is best?')).toBeTruthy();
  });

  it('tells how many questions were left off by the plan limit', async () => {
    stubApi(() => envelope(response({ limits: { ...response().limits!, pausedQuestions: 3 } })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByText(en.pausedByLimit(3))).toBeTruthy();
  });

  it('stays quiet about left-off questions when there are none', async () => {
    stubApi(() => envelope(response()));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await screen.findByText('Which dentist is best?');
    expect(screen.queryByText(en.pausedByLimit(0))).toBeNull();
  });

  it('disables generation once both of the month are used, and says why', async () => {
    stubApi(() => envelope(response({ limits: { ...response().limits!, generationsUsed: 2 } })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    await openTools();
    const generate = (await screen.findByRole('button', {
      name: en.generate,
    })) as HTMLButtonElement;
    expect(generate.disabled).toBe(true);
    expect(screen.getByText(en.generationsUsedUp)).toBeTruthy();
  });

  it('shows a paused site read-only', async () => {
    stubApi(() => envelope(response({ site: { ...response().site, status: 'paused' } })));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByText(en.siteNotActive)).toBeTruthy();
    expect(screen.queryByRole('button', { name: EDIT_BUTTON })).toBeNull();
    expect(screen.queryByRole('button', { name: en.generate })).toBeNull();
  });

  it('explains a missing subscription instead of an empty editor', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'none', reason: 'no-subscription' },
          limits: null,
          questions: [],
        }),
      ),
    );
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    expect(await screen.findByText(/needs a subscription/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.generate })).toBeNull();
  });

  it('offers a retry when the questions cannot be loaded', async () => {
    let failing = true;
    stubApi(() => (failing ? refusal(500, 'INTERNAL') : envelope(response())));
    render(<QuestionsScreen language="en" siteId="ms-1" />);
    const retry = await screen.findByRole('button', { name: en.retry });
    failing = false;
    fireEvent.click(retry);
    expect(await screen.findByText('Which dentist is best?')).toBeTruthy();
  });

  it.each([
    [
      'en',
      'Question generation is paused for now. Nothing was charged and this month’s generation allowance was not reduced. Try again once it resumes.',
    ],
    [
      'uk',
      'Генерацію запитань зараз призупинено. Нічого не списано, і це не зменшило ваші місячні генерації. Спробуйте ще раз, коли її відновлять.',
    ],
    [
      'ru',
      'Генерация вопросов сейчас приостановлена. Ничего не списано, и это не уменьшило ваши месячные генерации. Попробуйте ещё раз, когда её возобновят.',
    ],
  ] as const)('says generation is paused when the server holds it (%s)', async (language, said) => {
    stubApi((call) =>
      call.method === 'POST'
        ? refusal(409, 'MONITORING_GENERATION_HELD')
        : envelope(response({ questions: [] })),
    );
    render(<QuestionsScreen language={language} siteId="ms-1" />);
    fireEvent.click(await screen.findByRole('button', { name: questionsCopy[language].generate }));
    expect((await screen.findByRole('alert')).textContent).toContain(said);
  });

  it('has the same copy keys in every interface language', () => {
    const shape = (value: unknown): unknown =>
      typeof value === 'function'
        ? 'fn'
        : typeof value === 'object' && value !== null
          ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]))
          : 'text';
    const keys = (value: unknown): unknown =>
      typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, keys(inner)]))
        : 'leaf';
    expect(keys(shape(questionsCopy.uk))).toEqual(keys(shape(questionsCopy.en)));
    expect(keys(shape(questionsCopy.ru))).toEqual(keys(shape(questionsCopy.en)));
  });
});
