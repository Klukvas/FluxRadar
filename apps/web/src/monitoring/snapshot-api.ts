// What the web app asks the free snapshot API.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-snapshot.ts there by hand.

import { apiRequest, ApiRequestError, reportNetworkStatus, type ApiResult } from '../api';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3310';
const PATH = '/monitoring/snapshot';
const DAY_MS = 24 * 60 * 60 * 1000;

export const SNAPSHOT_ENGINE_NAMES = { chatgpt: 'ChatGPT', perplexity: 'Perplexity' } as const;
export type SnapshotEngine = keyof typeof SNAPSHOT_ENGINE_NAMES;

export type SnapshotStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed';
export type SnapshotStatusReason = 'budget' | 'providers' | 'generation' | 'paused';
export type SnapshotOutcome = 'mentioned' | 'not-mentioned' | 'no-answer' | 'pending';

export interface SnapshotResultCell {
  readonly engine: SnapshotEngine;
  readonly outcome: SnapshotOutcome;
  readonly position: number | null;
}

export interface SnapshotView {
  readonly id: string;
  readonly domain: string;
  readonly brandName: string;
  readonly status: SnapshotStatus;
  readonly statusReason: SnapshotStatusReason | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
  readonly expiresAt: string;
  readonly marketLanguage: string;
  readonly engines: readonly {
    readonly engine: SnapshotEngine;
    readonly modelId: string | null;
    readonly webSearch: true;
  }[];
  readonly questions: readonly {
    readonly text: string;
    readonly results: readonly SnapshotResultCell[];
  }[];
  readonly summary: {
    readonly perEngine: readonly {
      readonly engine: SnapshotEngine;
      readonly answered: number;
      readonly mentioned: number;
    }[];
    readonly namedInstead: readonly { readonly name: string; readonly answers: number }[];
    readonly citedDomains: readonly { readonly domain: string; readonly answers: number }[];
  };
}

export interface SnapshotState {
  readonly emailVerified: boolean;
  readonly accountClaimed: boolean;
  readonly snapshot: SnapshotView | null;
}

export interface SnapshotRequest {
  readonly siteProfileId: string;
  readonly marketLanguage: string;
  readonly consent: {
    readonly providers: readonly ['openai', 'perplexity'];
    readonly noticeVersion: string;
  };
}

/** A refused request, with the little a refusal is allowed to say. */
export class SnapshotRefusal extends Error {
  readonly code: string | null;
  /** When a used domain was claimed; the refusal carries nothing else about it. */
  readonly claimedAt: string | null;
  /** When a daily limit lifts. */
  readonly retryAt: Date | null;

  constructor(options: { code: string | null; claimedAt: string | null; retryAt: Date | null }) {
    super(options.code ?? 'snapshot request failed');
    this.name = 'SnapshotRefusal';
    this.code = options.code;
    this.claimedAt = options.claimedAt;
    this.retryAt = options.retryAt;
  }
}

export function loadSnapshotState(): Promise<SnapshotState> {
  return apiRequest<SnapshotState>(PATH);
}

export async function loadSnapshot(id: string): Promise<SnapshotView> {
  const data = await apiRequest<{ snapshot: SnapshotView }>(`${PATH}/${encodeURIComponent(id)}`);
  return data.snapshot;
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}

/**
 * The daily limit is counted per UTC day. The Retry-After header is used when the browser
 * may read it (it is not exposed across origins); otherwise the next UTC midnight.
 */
function dailyRetryAt(response: Response, now: number): Date {
  const seconds = Number(response.headers.get('retry-after'));
  if (Number.isFinite(seconds) && seconds > 0) return new Date(now + seconds * 1000);
  return new Date((Math.floor(now / DAY_MS) + 1) * DAY_MS);
}

function claimedAtOf(data: unknown): string | null {
  if (typeof data !== 'object' || data === null || !('claimedAt' in data)) return null;
  return typeof data.claimedAt === 'string' ? data.claimedAt : null;
}

/** Sent by hand: `apiRequest` drops the body of a refusal, and one refusal has a date in it. */
export async function requestSnapshot(request: SnapshotRequest): Promise<SnapshotView> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${PATH}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
  } catch {
    reportNetworkStatus(true);
    throw new SnapshotRefusal({ code: null, claimedAt: null, retryAt: null });
  }
  reportNetworkStatus(false);
  let envelope: ApiResult<{ snapshot?: SnapshotView }> | null = null;
  try {
    envelope = (await response.json()) as ApiResult<{ snapshot?: SnapshotView }>;
  } catch {
    // A response that is not JSON is a failure with no code of its own.
  }
  const snapshot = envelope?.data?.snapshot;
  if (response.ok && envelope?.success === true && snapshot !== undefined) return snapshot;
  const code = envelope?.error?.code ?? null;
  throw new SnapshotRefusal({
    code,
    claimedAt: claimedAtOf(envelope?.data),
    retryAt: code === 'SNAPSHOT_DAILY_LIMIT' ? dailyRetryAt(response, Date.now()) : null,
  });
}
