import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { vi } from 'vitest';

import type { ActionItemView, ActionsListResponse } from './actions-api';

// The API's own sample is the payload the real list route sends; the panel is tested against it.
const SAMPLE_PATH = '../api/src/monitoring/actions/fixtures/actions-list.sample.json';
export const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as ActionsListResponse;

export function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: status < 400, data, error: null }), {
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
}

/** Answers the list with `list` and every write with `onWrite`; records what was asked. */
export function stubApi(list: unknown, onWrite?: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? 'GET', path: new URL(url).pathname };
      calls.push(call);
      if (call.method === 'GET') return envelope(list);
      return onWrite?.(call) ?? refusal(500, 'X');
    }),
  );
  return calls;
}

export function withList(overrides: Partial<ActionsListResponse>): ActionsListResponse {
  return { ...sample, ...overrides };
}

export function withItem(id: string, overrides: Partial<ActionItemView>): ActionItemView {
  const item = sample.items.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`no sample item ${id}`);
  return { ...item, ...overrides };
}
