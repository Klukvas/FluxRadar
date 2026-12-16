import { StrictMode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiRequestError, apiRequest } from './api';
import { useOpenScanById } from './app-navigation';
import { readInitialRoute } from './app-routes';
import { useSessionBoot } from './app-session';
import { useAppState } from './app-state';
import { freeCheckLinkCopy } from './free-check-link';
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

function bootApp(strict = false) {
  const confirmEmailSignedIn = vi.fn();
  return renderHook(
    () => {
      const state = useAppState();
      const openScanById = useOpenScanById(state);
      useSessionBoot({ ...state, language: 'en', openScanById, confirmEmailSignedIn });
      return state;
    },
    strict ? { wrapper: StrictMode } : undefined,
  );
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
    window.history.replaceState(
      null,
      '',
      '/?sign_in_token=used-token-value-123&free_check_site=shop.example.com',
    );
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
    expect(hook.result.current.screen).not.toBe('auth');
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

describe('the site in a free-check email', () => {
  const link = '/?sign_in_token=link-token-value-123&free_check_site=Shop.Example.com&lang=uk';
  it('starts once across two boot effects with a slow profiles load, and reopens on signed-out replay', async () => {
    window.history.replaceState(null, '', link);
    const replace = vi.spyOn(window.history, 'replaceState');
    let consumed = false;
    let scans = 0;
    let profileReads = 0;
    let replay = false;
    let releaseProfiles!: () => void;
    const slowProfiles = new Promise<void>((resolve) => {
      releaseProfiles = resolve;
    });
    vi.mocked(apiRequest).mockImplementation(async (path, init) => {
      if (path === '/auth/sign-in-link/consume') {
        if (consumed) throw refusal('SIGN_IN_LINK_INVALID', 409);
        consumed = true;
        return account;
      }
      if (path === '/auth/me') {
        if (replay) throw refusal('UNAUTHENTICATED', 401);
        return account;
      }
      if (path === '/profiles') {
        if (++profileReads === 2) await slowProfiles;
        return [];
      }
      if (path === '/scans/active') return null;
      if (path === '/profiles/resolve') {
        expect(consumed).toBe(true);
        expect(JSON.parse(String(init?.body))).toEqual({ domain: 'https://shop.example.com' });
        return { profile: { id: 'profile' } };
      }
      if (path.endsWith('/reachability'))
        return { state: 'reachable', canPurchase: true, checkedAt: null };
      if (path.endsWith('/free-check')) {
        scans++;
        return { id: 'free', plan: 'Free' };
      }
      throw new Error(path);
    });
    const first = bootApp(true);
    await waitFor(() => expect(first.result.current.screen).toBe('scan'));
    expect(replace.mock.calls[0]?.[2]).toBe('/?lang=uk');
    expect(profileReads).toBe(3);
    releaseProfiles();
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/scans/active'));
    expect(scans).toBe(1);
    first.unmount();
    replay = true;
    window.history.replaceState(null, '', link);
    const second = bootApp();
    await waitFor(() => expect(second.result.current.authMode).toBe('free-check'));
    expect(second.result.current.intent?.site).toBe('https://shop.example.com');
    expect(second.result.current.error).toBe(freeCheckLinkCopy.en.expired);
    expect(scans).toBe(1);
    second.unmount();
    replace.mockRestore();
  });
  it('removes a stray site without spending a token or starting a check', async () => {
    window.history.replaceState(null, '', '/?free_check_site=shop.example.com&lang=uk#home');
    vi.mocked(apiRequest).mockRejectedValue(refusal('UNAUTHENTICATED', 401));
    const view = bootApp();
    await waitFor(() => expect(view.result.current.booting).toBe(false));
    expect(window.location.search + window.location.hash).toBe('?lang=uk#home');
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith('/auth/me');
    view.unmount();
  });

  it('keeps a session service error visible after a failed link', async () => {
    window.history.replaceState(null, '', link);
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(refusal('SIGN_IN_LINK_INVALID', 409))
      .mockRejectedValueOnce(refusal('UNAVAILABLE', 503));
    const view = bootApp();
    await waitFor(() => expect(view.result.current.sessionError).toBe('UNAVAILABLE'));
    expect(view.result.current.screen).not.toBe('auth');
    view.unmount();
  });
  it('ignores an invalid site after spending the token', async () => {
    window.history.replaceState(
      null,
      '',
      '/?sign_in_token=test-token&free_check_site=javascript:alert(1)',
    );
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === '/auth/me' || path.endsWith('/consume')) return account;
      if (path === '/profiles') return [];
      return null;
    });
    const view = bootApp();
    await waitFor(() => expect(view.result.current.booting).toBe(false));
    expect(window.location.search).toBe('');
    expect(vi.mocked(apiRequest).mock.calls.map(([path]) => path)).not.toContain(
      '/profiles/resolve',
    );
    view.unmount();
  });
});
