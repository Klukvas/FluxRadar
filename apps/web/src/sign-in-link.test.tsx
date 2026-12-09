import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiRequestError, apiRequest } from './api';
import { useOpenScanById } from './app-navigation';
import { readInitialRoute } from './app-routes';
import { useSessionBoot } from './app-session';
import { useAppState } from './app-state';
import { matchingPublicSnapshot, publicPageRoute } from './public-page-routing';
import { resetSignInLinkForTests, SIGN_IN_LINK_FAILED } from './sign-in-link';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  apiRequest: vi.fn(),
}));

const account = { accountId: 'guest-1', email: 'buyer@example.com', emailVerified: true };

afterEach(() => {
  resetSignInLinkForTests();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
});

function bootApp() {
  const confirmEmailSignedIn = vi.fn();
  return renderHook(() => {
    const state = useAppState();
    const openScanById = useOpenScanById(state);
    useSessionBoot({ ...state, language: 'en', openScanById, confirmEmailSignedIn });
    return state;
  });
}

function refusal(code: string, status: number): ApiRequestError {
  return new ApiRequestError(code, { code, status });
}

// The purchase email links to the report with the token on its address; a
// guest who bought with an email alone has no other way back to it.
describe('a sign-in link from an email', () => {
  it('spends the token before reading the session, then opens the report it names', async () => {
    window.history.replaceState(null, '', '/scans/paid-scan?sign_in_token=link-token-value-123');
    const calls: string[] = [];
    let signedIn = false;
    vi.mocked(apiRequest).mockImplementation(async (path, init) => {
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/auth/sign-in-link/consume') {
        expect(JSON.parse(String(init?.body))).toEqual({ token: 'link-token-value-123' });
        signedIn = true;
        return account;
      }
      if (path === '/auth/me') {
        if (!signedIn) throw refusal('UNAUTHENTICATED', 401);
        return account;
      }
      if (path === '/profiles') return [];
      if (path === '/scans/paid-scan') return { id: 'paid-scan', status: 'queued' };
      throw new Error(`Unexpected request ${path}`);
    });

    const hook = bootApp();
    await waitFor(() => expect(hook.result.current.booting).toBe(false));

    expect(calls.slice(0, 2)).toEqual(['POST /auth/sign-in-link/consume', 'GET /auth/me']);
    // Spent once, even though React may run the boot effect twice.
    expect(calls.filter((call) => call.endsWith('/consume'))).toHaveLength(1);
    expect(hook.result.current.account).toEqual(account);
    expect(window.location.pathname).toBe('/scans/paid-scan');
    expect(window.location.search).not.toContain('sign_in_token');
    expect(hook.result.current.error).toBeNull();
    hook.unmount();
  });

  it('asks a visitor to sign in, and says why, when the link no longer works', async () => {
    window.history.replaceState(null, '', '/scans/paid-scan?sign_in_token=used-token-value-123');
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === '/auth/sign-in-link/consume') throw refusal('SIGN_IN_LINK_INVALID', 409);
      if (path === '/auth/me') throw refusal('UNAUTHENTICATED', 401);
      throw new Error(`Unexpected request ${path}`);
    });

    const hook = bootApp();
    await waitFor(() => expect(hook.result.current.booting).toBe(false));

    expect(hook.result.current.screen).toBe('auth');
    expect(hook.result.current.error).toBe(SIGN_IN_LINK_FAILED.en);
    expect(window.location.search).not.toContain('sign_in_token');
    hook.unmount();
  });

  it('says nothing to someone already signed in when an old link is opened again', async () => {
    window.history.replaceState(null, '', '/?sign_in_token=used-token-value-123');
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === '/auth/sign-in-link/consume') throw refusal('SIGN_IN_LINK_INVALID', 409);
      if (path === '/auth/me') return account;
      if (path === '/profiles') return [];
      if (path === '/scans/active') return null;
      throw new Error(`Unexpected request ${path}`);
    });

    const hook = bootApp();
    await waitFor(() => expect(hook.result.current.booting).toBe(false));

    expect(hook.result.current.account).toEqual(account);
    expect(hook.result.current.error).toBeNull();
    expect(window.location.search).toBe('');
    hook.unmount();
  });

  // The home page is served as a prerendered snapshot; an address with a token
  // must boot the app instead, or the token would never be spent.
  it('keeps the home page from booting as a static snapshot while a token is on it', () => {
    const home = publicPageRoute('/');
    const marker = `${home?.page}:${home?.language}`;
    expect(matchingPublicSnapshot(marker, '/', '', '')).toEqual(home);
    expect(matchingPublicSnapshot(marker, '/', '?sign_in_token=abc', '')).toBeNull();
    window.history.replaceState(null, '', '/?sign_in_token=abc');
    expect(readInitialRoute().screen).toBe('home');
  });
});
