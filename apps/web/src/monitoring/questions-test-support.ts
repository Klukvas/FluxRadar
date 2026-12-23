// Shared fixtures for the question screen's tests: a question set as the server
// returns it, the API envelope, and a stub of fetch that records what was sent.

import { vi } from 'vitest';

import type { QuestionView, QuestionsResponse } from './questions-api';

export function question(overrides: Partial<QuestionView> = {}): QuestionView {
  return {
    id: 'q-1',
    text: 'Which dentist is best?',
    language: 'en',
    source: 'custom',
    templateKey: null,
    status: 'active',
    isPriority: false,
    priorityRank: 1,
    createdAt: '2027-01-02T10:00:00.000Z',
    disabledAt: null,
    ...overrides,
  };
}

export function response(overrides: Partial<QuestionsResponse> = {}): QuestionsResponse {
  return {
    site: {
      id: 'ms-1',
      name: 'Shop',
      domain: 'https://shop.example',
      status: 'active',
      marketLanguage: 'en',
    },
    access: { state: 'active', reason: null },
    limits: {
      questionLimit: 100,
      countedQuestions: 1,
      priorityLimit: 50,
      countedPriority: 0,
      allAskedWeekly: false,
      generationsAllowed: 2,
      generationsUsed: 0,
      pausedQuestions: 0,
    },
    detectedNiche: null,
    questions: [question()],
    ...overrides,
  };
}

export function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

export function stubApi(handler: (call: Call) => Response): Call[] {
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
      return handler(call);
    }),
  );
  return calls;
}
