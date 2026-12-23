// A site list that could not be read is not an account with no sites. Every
// screen that lists the owner's sites says the read failed, keeps what it
// already had, and offers the one thing that helps: reading them again. Only
// the newest read may write, so a late reply never puts back an older answer.

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from './api';
import { App } from './App';
import { useAppState } from './app-state';
import { saveCookieConsent } from './browser-consent';
import { copy } from './i18n';
import { newScanCopy } from './new-scan-copy';

const account = { accountId: 'account-1', email: 'operator@example.com' };
const kept = { id: 'profile-kept', name: 'Kept site', domain: 'https://kept.example.com' };
const gone = { id: 'profile-gone', name: 'Gone site', domain: 'https://gone.example.com' };

const loadFailed = copy.en.workspace.sitesLoadFailed;
const refreshFailed = copy.en.workspace.sitesRefreshFailed;
const retryLabel = copy.en.workspace.sitesRetry;

function envelope<T>(data: T): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function failure(status: number, message: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code: 'TEST_ERROR', message } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;

function stubApi(handler: Handler): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init: RequestInit = {}) =>
      Promise.resolve(handler(new URL(String(input)).pathname, init)),
    ),
  );
}

/** Opens the app on `path`, in English, with the consent banner already answered. */
function renderAt(path: string): void {
  saveCookieConsent({ preferences: true, analytics: false });
  window.localStorage.setItem('fluxradar.language', 'en');
  window.history.replaceState(null, '', path);
  render(<App />);
}

/** Answers `/profiles` from the queue in order; the last answer repeats. */
function profileAnswers(...answers: (() => Response)[]): () => Response {
  let calls = 0;
  return () => {
    const answer = answers[Math.min(calls, answers.length - 1)] as () => Response;
    calls += 1;
    return answer();
  };
}

function signedIn(profiles: () => Response): Handler {
  return (path) => {
    if (path === '/auth/me') return envelope(account);
    if (path === '/profiles') return profiles();
    return envelope(null);
  };
}

function rowNames(): string[] {
  return [...document.querySelectorAll<HTMLElement>('.profile-row')].map(
    (row) => row.textContent ?? '',
  );
}

function rowOf(name: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('.profile-row')].find(
    (candidate) => within(candidate).queryByText(name) !== null,
  );
  if (row === undefined) throw new Error(`no profile row for ${name}`);
  return row;
}

beforeEach(() => {
  // The loader logs each failed read; the tests make several on purpose.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the workspace site list', () => {
  it('says a failed first read failed, and shows the sites once a retry reads them', async () => {
    stubApi(
      signedIn(
        profileAnswers(
          () => failure(500, 'Profiles are temporarily unavailable.'),
          () => envelope([kept]),
        ),
      ),
    );
    renderAt('/profiles');

    expect(await screen.findByText(loadFailed)).toBeInTheDocument();
    expect(screen.queryByText(/No sites yet/)).not.toBeInTheDocument();
    // The add form stays closed: the owner's sites are still saved.
    expect(screen.queryByLabelText(copy.en.workspace.siteAddressLabel)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: retryLabel }));

    await waitFor(() => expect(rowOf('Kept site')).toBeInTheDocument());
    expect(screen.queryByText(loadFailed)).not.toBeInTheDocument();
    expect(screen.queryByText(refreshFailed)).not.toBeInTheDocument();
  });

  it('keeps the list it has when a refresh after a delete fails, and says it may be stale', async () => {
    let isDeleted = false;
    stubApi((path, init) => {
      if (path === '/auth/me') return envelope(account);
      if (path === `/profiles/${gone.id}` && init.method === 'DELETE') {
        isDeleted = true;
        return envelope(null);
      }
      if (path === '/profiles') {
        return isDeleted
          ? failure(500, 'Profiles are temporarily unavailable.')
          : envelope([kept, gone]);
      }
      return envelope(null);
    });
    renderAt('/profiles');
    await waitFor(() => expect(rowNames()).toHaveLength(2));

    fireEvent.click(
      within(rowOf('Gone site')).getByRole('button', { name: 'Actions for Gone site' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    const row = rowOf('Gone site');
    fireEvent.change(within(row).getByLabelText('Type gone.example.com to confirm'), {
      target: { value: 'gone.example.com' },
    });
    fireEvent.click(within(row).getByRole('button', { name: 'Delete site' }));

    expect(await screen.findByText(refreshFailed)).toBeInTheDocument();
    expect(rowOf('Kept site')).toBeInTheDocument();
    // The site the owner just deleted does not come back with the kept list.
    expect(rowNames()).toHaveLength(1);
    expect(screen.queryByText(loadFailed)).not.toBeInTheDocument();
    expect(screen.queryByText(/No sites yet/)).not.toBeInTheDocument();
  });

  it('reaches the workspace after a sign-in whose site read fails', async () => {
    let isAuthenticated = false;
    stubApi((path) => {
      if (path === '/auth/me') {
        return isAuthenticated ? envelope(account) : failure(401, 'no session');
      }
      if (path === '/auth/login') {
        isAuthenticated = true;
        return envelope(account);
      }
      if (path === '/profiles') return failure(500, 'Profiles are temporarily unavailable.');
      return envelope(null);
    });
    renderAt('/profiles');
    await screen.findByRole('dialog');

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: account.email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password-1234' } });
    fireEvent.click(
      screen
        .getAllByRole('button', { name: 'Sign in' })
        .filter((button) => button.getAttribute('type') === 'submit')[0]!,
    );

    expect(await screen.findByText(loadFailed)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/profiles');
    expect(screen.queryByText(/No sites yet/)).not.toBeInTheDocument();
  });
});

describe('the scan form', () => {
  it('says the sites could not be read instead of inviting a first site, and recovers', async () => {
    stubApi(
      signedIn(
        profileAnswers(
          () => failure(500, 'Profiles are temporarily unavailable.'),
          () => envelope([kept]),
        ),
      ),
    );
    renderAt('/scan');

    expect(await screen.findByText(loadFailed)).toBeInTheDocument();
    expect(screen.queryByText(newScanCopy.en.site.noneLead)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: newScanCopy.en.createProfile }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: retryLabel }));

    expect(
      await screen.findByRole('option', { name: 'Kept site · kept.example.com' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(loadFailed)).not.toBeInTheDocument();
  });
});

describe('the shared site loader', () => {
  type Resolve = (response: Response) => void;

  /** Every request waits until the test answers it, in whatever order it likes. */
  function heldRequests(): Resolve[] {
    const held: Resolve[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            held.push(resolve);
          }),
      ),
    );
    return held;
  }

  it('keeps the newer answer when an older read replies last', async () => {
    const held = heldRequests();
    const { result } = renderHook(() => useAppState());
    let older!: Promise<SiteProfile[] | null>;
    let newer!: Promise<SiteProfile[] | null>;
    act(() => {
      older = result.current.reloadProfiles();
      newer = result.current.reloadProfiles();
    });
    expect(held).toHaveLength(2);

    await act(async () => {
      held[1]!(envelope([kept]));
      await newer;
    });
    let olderResult: SiteProfile[] | null = [];
    await act(async () => {
      held[0]!(envelope([gone]));
      olderResult = await older;
    });

    // Overtaken is not failed: the older caller hears the newer list.
    expect(olderResult?.map((profile) => profile.id)).toEqual([kept.id]);
    expect(result.current.profiles.map((profile) => profile.id)).toEqual([kept.id]);
    expect(result.current.profilesFailed).toBe(false);
  });

  // Two boot effects each read the sites; the first must move on with what it
  // read rather than wait for the second's read, which may still be running.
  it('answers an older read that replies first with its own list, and lets the newer one write', async () => {
    const held = heldRequests();
    const { result } = renderHook(() => useAppState());
    let older!: Promise<SiteProfile[] | null>;
    let newer!: Promise<SiteProfile[] | null>;
    act(() => {
      older = result.current.reloadProfiles();
      newer = result.current.reloadProfiles();
    });

    let olderResult = null as SiteProfile[] | null;
    await act(async () => {
      held[0]!(envelope([gone]));
      olderResult = await older;
    });
    expect(olderResult?.map((profile) => profile.id)).toEqual([gone.id]);
    expect(result.current.profiles).toEqual([]);

    await act(async () => {
      held[1]!(envelope([kept]));
      await newer;
    });
    expect(result.current.profiles.map((profile) => profile.id)).toEqual([kept.id]);
  });

  it('does not raise the flag for an older read that fails after a newer one worked', async () => {
    const held = heldRequests();
    const { result } = renderHook(() => useAppState());
    let older!: Promise<SiteProfile[] | null>;
    let newer!: Promise<SiteProfile[] | null>;
    act(() => {
      older = result.current.reloadProfiles();
      newer = result.current.reloadProfiles();
    });

    await act(async () => {
      held[1]!(envelope([kept]));
      await newer;
    });
    let olderResult = null as SiteProfile[] | null;
    await act(async () => {
      held[0]!(failure(500, 'Profiles are temporarily unavailable.'));
      olderResult = await older;
    });

    expect(olderResult?.map((profile) => profile.id)).toEqual([kept.id]);
    expect(result.current.profilesFailed).toBe(false);
    expect(result.current.profiles.map((profile) => profile.id)).toEqual([kept.id]);
  });

  it('keeps the list and raises the flag when the newest read fails, without throwing', async () => {
    const held = heldRequests();
    const { result } = renderHook(() => useAppState());
    let first!: Promise<SiteProfile[] | null>;
    act(() => {
      first = result.current.reloadProfiles();
    });
    await act(async () => {
      held[0]!(envelope([kept]));
      await first;
    });

    let second!: Promise<SiteProfile[] | null>;
    act(() => {
      second = result.current.reloadProfiles();
    });
    let secondResult: SiteProfile[] | null = [];
    await act(async () => {
      held[1]!(failure(500, 'Profiles are temporarily unavailable.'));
      secondResult = await second;
    });

    expect(secondResult).toBeNull();
    expect(result.current.profilesFailed).toBe(true);
    expect(result.current.profiles.map((profile) => profile.id)).toEqual([kept.id]);
  });

  it('is not overwritten by a read still running when the session is reset', async () => {
    const held = heldRequests();
    const { result } = renderHook(() => useAppState());
    let pending!: Promise<SiteProfile[] | null>;
    act(() => {
      pending = result.current.reloadProfiles();
    });
    act(() => {
      result.current.resetProfiles();
    });

    let pendingResult: SiteProfile[] | null = [];
    await act(async () => {
      held[0]!(envelope([kept]));
      pendingResult = await pending;
    });

    expect(pendingResult).toBeNull();
    expect(result.current.profiles).toEqual([]);
    expect(result.current.profilesFailed).toBe(false);
  });

  it('clears the flag on reset, so the next account does not inherit it', async () => {
    const held = heldRequests();
    const { result } = renderHook(() => useAppState());
    let pending!: Promise<SiteProfile[] | null>;
    act(() => {
      pending = result.current.reloadProfiles();
    });
    await act(async () => {
      held[0]!(failure(500, 'Profiles are temporarily unavailable.'));
      await pending;
    });
    expect(result.current.profilesFailed).toBe(true);

    act(() => {
      result.current.resetProfiles();
    });

    expect(result.current.profilesFailed).toBe(false);
    expect(result.current.profiles).toEqual([]);
  });
});
