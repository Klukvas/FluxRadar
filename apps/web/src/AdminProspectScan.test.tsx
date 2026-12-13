import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminProspectScan } from './AdminProspectScan';
import { AdminProspectResult } from './AdminProspectResult';
import { formatProspectResult, isProspectResult, type ProspectResult } from './admin-prospect-scan';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('submits the selected language without client consent and shows the unread reason', async () => {
  const data = {
    origin: 'https://example.com',
    brand: 'Example',
    startedAt: '2026-01-01T10:00:00Z',
    finishedAt: '2026-01-01T10:00:01Z',
    egressLocation: null,
    homepage: { read: false, reason: 'SiteUnreachable', finalUrl: null, httpStatus: null },
    findings: [],
    geo: {
      kind: 'skipped',
      status: 'NotApplicable',
      statusReason: 'SiteUnreachable',
      noticeVersion: 'v6',
    },
  };
  const fetcher = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ success: true, data, error: null }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetcher);
  render(<AdminProspectScan />);
  fireEvent.change(screen.getByLabelText('Homepage URL'), { target: { value: data.origin } });
  fireEvent.change(screen.getByLabelText('AI language'), { target: { value: 'uk' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  await screen.findByText(/Homepage unreadable/);
  expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({
    url: data.origin,
    aiLanguage: 'uk',
  });
  expect(
    screen.getByRole('button', { name: 'Copy all as text (includes prompt and site excerpts)' }),
  ).toBeDefined();
  expect(isProspectResult({ ...data, geo: { ...data.geo, kind: 'asked' } })).toBe(false);
});

const instant = '2026-01-01T10:00:00Z';
const result: ProspectResult = {
  origin: 'https://example.com',
  brand: 'Example',
  startedAt: instant,
  finishedAt: instant,
  egressLocation: null,
  homepage: { read: true, reason: null, finalUrl: 'https://example.com/', httpStatus: 200 },
  findings: [
    {
      title: 'Missing heading',
      ruleId: 'H1',
      severity: 'Low',
      targetUrl: 'https://example.com/',
      evidenceType: 'html',
      evidenceExcerpt: '<body>',
      recommendation: 'Add a heading.',
      messages: null,
    },
  ],
  geo: {
    kind: 'asked',
    status: 'Completed',
    statusReason: null,
    noticeVersion: 'v6',
    question: 'Which business?',
    promptText: 'Exact prompt\nwith two lines',
    answerText: 'Observed answer',
    createdAt: instant,
    answeredAt: instant,
    provider: 'anthropic',
    modelId: 'fixture',
    requestId: 'request-1',
    apiVersion: 'v1',
    finishReason: 'stop',
    promptVersion: 'p1',
    aiRequestKey: 'answer-key',
    citations: [],
    mention: { brand: 'mentioned', domain: 'not-mentioned' },
    evaluation: null,
  },
};

it('copies the exact prompt and the complete evidence of record', async () => {
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  try {
    render(<AdminProspectResult result={result} />);
    fireEvent.click(screen.getByText('Exact prompt'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' }));
    expect(writeText).toHaveBeenLastCalledWith('Exact prompt\nwith two lines');
    fireEvent.click(
      screen.getByRole('button', { name: 'Copy all as text (includes prompt and site excerpts)' }),
    );
    expect(writeText).toHaveBeenLastCalledWith(formatProspectResult(result));
    await screen.findByText('Copied.');
  } finally {
    writeText.mockRestore();
  }
});

it('formats a plain text report with evidence, provenance, and the exact exchange', () => {
  expect(formatProspectResult(result)).toBe(
    [
      'Prospect scan — Example (https://example.com)',
      `Checked: ${instant} · egress direct · homepage https://example.com/ HTTP 200`,
      '',
      'Findings (1):',
      '1. [Low] Missing heading — https://example.com/',
      '   Evidence: <body>',
      '   Fix: Add a heading.',
      '',
      `AI visibility (provider anthropic, model fixture, answered ${instant}, request request-1, prompt version p1, key answer-key, notice v6)`,
      'Question: Which business?',
      'Prompt sent:',
      'Exact prompt',
      'with two lines',
      'Answer:',
      'Observed answer',
      'Mentioned brand: yes · domain: no',
    ].join('\n'),
  );
});

it.each([
  [404, 'Unknown route.', 'Prospect scan unavailable.'],
  [429, 'Try again in one hour.', 'Try again in one hour.'],
  [200, '', 'Unexpected prospect scan response.'],
] as const)('reports a %s response in the status region', async (status, message, expected) => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          status === 200
            ? { success: true, data: {} }
            : { success: false, error: { code: 'REFUSED', message } },
          { status },
        ),
      ),
  );
  render(<AdminProspectScan />);
  fireEvent.change(screen.getByLabelText('Homepage URL'), { target: { value: result.origin } });
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  expect(await screen.findByText(expected)).toBe(screen.getByRole('status'));
});

it('sends one request when the form is submitted twice while pending', () => {
  const fetcher = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetcher);
  render(<AdminProspectScan />);
  const form = screen.getByLabelText<HTMLInputElement>('Homepage URL').form!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status').textContent).toContain('up to 4 minutes');
});
