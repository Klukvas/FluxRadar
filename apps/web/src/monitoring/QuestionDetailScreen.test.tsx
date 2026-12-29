import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AnswerView, QuestionDetailResponse } from './dashboard-api';
import { dashboardCopy } from './dashboard-copy';
import { QuestionDetailScreen } from './QuestionDetailScreen';

// 5c's sample is the payload the real API sends; the screen is tested against it.
const sample = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../api/src/monitoring/dashboard/fixtures/question-detail.sample.json'),
    'utf8',
  ),
) as QuestionDetailResponse;

const en = dashboardCopy.en;

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function failure(status: number): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code: 'X', message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

function stubDetail(respond: () => Response): string[] {
  const paths: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      paths.push(new URL(url).pathname);
      return respond();
    }),
  );
  return paths;
}

/** The sample with its first answer replaced, to try one answer at a time. */
function withFirstAnswer(answer: Partial<AnswerView>): QuestionDetailResponse {
  const [newest, ...older] = sample.periods;
  const [firstEngine, ...otherEngines] = newest?.engines ?? [];
  const [firstAnswer, ...otherAnswers] = firstEngine?.answers ?? [];
  if (newest === undefined || firstEngine === undefined || firstAnswer === undefined) {
    throw new Error('The sample has no answer to replace.');
  }
  return {
    ...sample,
    periods: [
      {
        ...newest,
        engines: [
          { ...firstEngine, answers: [{ ...firstAnswer, ...answer }, ...otherAnswers] },
          ...otherEngines,
        ],
      },
      ...older,
    ],
  };
}

async function renderDetail(
  data: QuestionDetailResponse = sample,
  language: 'en' | 'uk' | 'ru' = 'en',
) {
  stubDetail(() => envelope(data));
  render(
    <QuestionDetailScreen language={language} siteId="site_sample_1" questionId="q_sample_1" />,
  );
  await screen.findByRole('heading', { level: 3, name: data.question.text });
}

function firstEngineOfNewestPeriod(): HTMLElement {
  return document.querySelector('[data-period="2027-W03"] [data-engine="chatgpt"]') as HTMLElement;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the question detail on the sample from the API', () => {
  it('asks the results route of the question', async () => {
    const paths = stubDetail(() => envelope(sample));
    render(<QuestionDetailScreen language="en" siteId="site_sample_1" questionId="q_sample_1" />);
    await screen.findByText(sample.question.text);
    expect(paths).toEqual(['/monitoring/sites/site_sample_1/questions/q_sample_1/results']);
  });

  it('shows the question, its language and that it is a priority question', async () => {
    await renderDetail();
    expect(screen.getByText('Asked in English.')).toBeTruthy();
    expect(screen.getByText(en.priorityChip)).toBeTruthy();
  });

  it('shows each period with its engines, models and result', async () => {
    await renderDetail();
    const newest = document.querySelector('[data-period="2027-W03"]') as HTMLElement;
    expect(within(newest).getByText('Week 3, from 18 Jan 2027')).toBeTruthy();
    const chatgpt = newest.querySelector('[data-engine="chatgpt"]') as HTMLElement;
    expect(within(chatgpt).getByText('Model: gpt-6-luna')).toBeTruthy();
    expect(within(chatgpt).getByText('Result: Named you, position 2')).toBeTruthy();
    expect(within(chatgpt).getByText('(confirmed by a re-check)')).toBeTruthy();
    const gemini = newest.querySelector('[data-engine="gemini"]') as HTMLElement;
    expect(within(gemini).getByText(en.searchModes['model-knowledge'])).toBeTruthy();
    expect(within(gemini).getByText('Result: Did not name you')).toBeTruthy();
    const monthly = document.querySelector('[data-period="sm-2027-01-10"]') as HTMLElement;
    expect(within(monthly).getByText('Month from 10 Jan 2027')).toBeTruthy();
    expect(monthly.querySelector('[data-engine="claude"]')).not.toBeNull();
  });

  it('opens the newest period and folds the older ones', async () => {
    await renderDetail();
    const periods = Array.from(document.querySelectorAll<HTMLDetailsElement>('[data-period]'));
    expect(periods.map((period) => period.open)).toEqual([true, false, false]);
  });

  it('lists every attempt with its time in the account time zone', async () => {
    await renderDetail();
    const chatgpt = document.querySelector(
      '[data-period="2027-W03"] [data-engine="chatgpt"]',
    ) as HTMLElement;
    expect(within(chatgpt).getByText('Attempt 1')).toBeTruthy();
    expect(within(chatgpt).getByText('Attempt 2')).toBeTruthy();
    // 08:01 UTC on 19 January is 10:01 in Kyiv.
    expect(within(chatgpt).getByText(/Asked 19 Jan 2027,? 10:01 \(Europe\/Kyiv\)/)).toBeTruthy();
    expect(screen.getByText(en.attemptsNote)).toBeTruthy();
    expect(within(chatgpt).getByText(/1\. Dentalux/)).toBeTruthy();
  });

  it('shows citations as links that open in a new tab without leaking the opener', async () => {
    await renderDetail();
    const chatgpt = document.querySelector(
      '[data-period="2027-W03"] [data-engine="chatgpt"]',
    ) as HTMLElement;
    const titled = within(chatgpt).getAllByRole('link', {
      name: /Dental implants in Kyiv/,
    })[0] as HTMLElement;
    expect(titled.getAttribute('href')).toBe('https://smile-clinic-kyiv.example/implants');
    expect(titled.getAttribute('target')).toBe('_blank');
    expect(titled.getAttribute('rel')).toBe('noopener noreferrer');
    // A citation without a title is named by its host.
    const untitled = within(chatgpt).getByRole('link', { name: /^doc\.example/ });
    expect(untitled.getAttribute('href')).toBe('https://doc.example/clinics/smile-clinic-kyiv');
    // Every link on the screen is external and safe.
    for (const link of screen.getAllByRole('link')) {
      if (link.getAttribute('target') === null) continue;
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.getAttribute('href')).toMatch(/^https:\/\//);
    }
  });

  it('does not turn an address that is not https into a link', async () => {
    await renderDetail(
      withFirstAnswer({
        citations: [
          { url: 'javascript:alert(1)', title: 'Click me' },
          { url: 'http://plain.example/page', title: null },
        ],
      }),
    );
    expect(screen.queryByRole('link', { name: /Click me/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /plain\.example/ })).toBeNull();
    expect(screen.getByText('Click me')).toBeTruthy();
  });

  it('shows an answer text as plain text, never as markup', async () => {
    await renderDetail(withFirstAnswer({ text: '<img src=x onerror="alert(1)"> **Dentalux**' }));
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText(/<img src=x onerror="alert\(1\)"> \*\*Dentalux\*\*/)).toBeTruthy();
  });

  it('says so when the text of an answer was purged, and keeps its result', async () => {
    await renderDetail(withFirstAnswer({ text: null }));
    const engine = firstEngineOfNewestPeriod();
    expect(within(engine).getByText(en.textPurged)).toBeTruthy();
    expect(within(engine).getByText('Result: Named you, position 2')).toBeTruthy();
  });

  it('shows a failed attempt as failed, without a text', async () => {
    await renderDetail(withFirstAnswer({ text: null, status: 'failed', citations: [] }));
    const firstAnswer = firstEngineOfNewestPeriod().querySelector('.dash-answer') as HTMLElement;
    expect(within(firstAnswer).getByText(en.answerStatuses.failed)).toBeTruthy();
    expect(within(firstAnswer).getByText(en.noText)).toBeTruthy();
    expect(within(firstAnswer).getByText(en.noCitations)).toBeTruthy();
  });

  it('shows no answer for an engine that did not answer that week', async () => {
    await renderDetail();
    const older = document.querySelector(
      '[data-period="2027-W02"] [data-engine="perplexity"]',
    ) as HTMLElement;
    expect(within(older).getByText('Result: No answer')).toBeTruthy();
  });

  it('links back to the results of the site', async () => {
    await renderDetail();
    const back = screen.getByRole('link', { name: /Back to results/ });
    expect(back.getAttribute('href')).toBe('/monitoring/sites/site_sample_1');
  });

  it('says a question that was never asked has no results yet', async () => {
    await renderDetail({ ...sample, periods: [] });
    expect(screen.getByText(en.noPeriods)).toBeTruthy();
  });
});

describe('loading the question detail', () => {
  it('offers a retry when the load fails, and recovers', async () => {
    let works = false;
    stubDetail(() => (works ? envelope(sample) : failure(500)));
    render(<QuestionDetailScreen language="en" siteId="site_sample_1" questionId="q_sample_1" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadFailed);
    works = true;
    fireEvent.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByText(sample.question.text)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('question-detail-title'));
  });

  it("says a question that is not the owner's is missing, with nothing to retry", async () => {
    stubDetail(() => failure(404));
    render(<QuestionDetailScreen language="en" siteId="site_sample_1" questionId="other" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.questionNotFound);
    expect(alert.textContent).not.toContain('monitored sites');
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
  });
});

describe.each(['uk', 'ru'] as const)('the question detail in %s', (language) => {
  it('renders the sample in the interface language', async () => {
    await renderDetail(sample, language);
    const copy = dashboardCopy[language];
    expect(screen.getByRole('heading', { level: 2, name: copy.questionPageTitle })).toBeTruthy();
    expect(screen.getByText(copy.attemptsNote)).toBeTruthy();
    expect(screen.getAllByText(copy.searchModes['model-knowledge']).length).toBeGreaterThan(0);
    expect(screen.getAllByText(copy.citationsTitle).length).toBeGreaterThan(0);
    expect(screen.queryByText(en.attemptsNote)).toBeNull();
  });
});
