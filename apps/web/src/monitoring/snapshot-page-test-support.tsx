// Shared by the free snapshot screen's tests: the API sample, a stubbed API and the page.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render } from '@testing-library/react';
import { vi } from 'vitest';

import type { SiteProfile } from '../api';
import type { SnapshotState, SnapshotView } from './snapshot-api';
import { VisibilitySnapshotPage, type VisibilitySnapshotPageProps } from './VisibilitySnapshotPage';
import { visibilitySnapshotCopy } from './visibility-snapshot-copy';

const SAMPLE_PATH = '../api/src/monitoring/snapshot/fixtures/snapshot.sample.json';
export const { snapshot: completed } = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as { readonly snapshot: SnapshotView };

export const copy = visibilitySnapshotCopy.en;
export const PROFILES: readonly SiteProfile[] = [
  { id: 'clinic', name: 'Clinic', domain: 'https://clinic.example', language: 'uk' },
  { id: 'shop', name: 'Shop', domain: 'https://shop.pl' },
];
export const FRESH: SnapshotState = { emailVerified: true, accountClaimed: false, snapshot: null };

/** A snapshot in another state than the sample's. */
export function viewWith(change: Partial<SnapshotView>): SnapshotView {
  return { ...completed, ...change };
}

export const ok = (data: unknown, status = 200) =>
  Response.json({ success: true, data, error: null }, { status });
export const refused = (status: number, code: string, data: unknown = null) =>
  Response.json({ success: false, data, error: { code, message: 'raw server text' } }, { status });

export interface Api {
  readonly state?: () => Response;
  readonly view?: () => Response;
  readonly create?: () => Response | Promise<Response>;
  readonly isOffered?: boolean;
}

export function stubApi(api: Api = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input);
    if (pathname === '/billing/prices') {
      const subscriptions = { tiers: [], snapshotAvailable: api.isOffered ?? true };
      return ok({ plans: [], subscriptions });
    }
    if (pathname === '/monitoring/subscription') {
      return ok({ terms: { renewalTermsVersion: 'r1', noticeVersion: 'notice-9' } });
    }
    if (pathname === '/monitoring/snapshot' && init?.method === 'POST') {
      return (api.create ?? (() => ok({ snapshot: viewWith({ status: 'queued' }) }, 202)))();
    }
    if (pathname === '/monitoring/snapshot') return (api.state ?? (() => ok(FRESH)))();
    return (api.view ?? (() => ok({ snapshot: completed })))();
  });
  vi.stubGlobal('fetch', fetchMock);
  const requests = (path: string, method = 'GET') =>
    fetchMock.mock.calls.filter(
      ([input, init]) => new URL(input).pathname === path && (init?.method ?? 'GET') === method,
    );
  return { fetchMock, requests };
}

export function show(change: Partial<VisibilitySnapshotPageProps> = {}) {
  const props: VisibilitySnapshotPageProps = {
    language: 'en',
    profiles: PROFILES,
    profilesFailed: false,
    onReloadProfiles: vi.fn(),
    onManageSites: vi.fn(),
    onResendVerification: vi.fn(),
    ...change,
  };
  render(<VisibilitySnapshotPage {...props} />);
  return props;
}

/** The sample with its answers kept for the first `answered` questions only. */
export function answeredOnly(answered: number): SnapshotView['questions'] {
  return completed.questions.map((question, index) =>
    index < answered
      ? question
      : {
          ...question,
          results: question.results.map((cell) => ({
            ...cell,
            outcome: 'no-answer' as const,
            position: null,
          })),
        },
  );
}
