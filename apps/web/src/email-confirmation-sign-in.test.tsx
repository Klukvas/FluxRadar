// A confirmation link whose answer asks for a new sign-in: the signed-in
// browser and a visitor both get the dialog that says how to get back in, as a
// status rather than an error, with the way to the sign-in form.

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { authCopy } from './auth-copy';
import { AuthScreen } from './AuthScreen';

const account = { accountId: 'account-1', email: 'owner@example.com', emailVerified: false };
const profile = { id: 'profile-1', name: 'Shop', domain: 'https://shop.example.com' };

function ok(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function signedOut(): Response {
  return new Response(
    JSON.stringify({
      success: false,
      data: null,
      error: { code: 'UNAUTHORIZED', message: 'session is invalid or expired' },
    }),
    { status: 401, headers: { 'content-type': 'application/json' } },
  );
}

function expectSuccessStatus(text: string): void {
  expect(screen.getByText(text)).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
}

function followSignIn(language: 'en' | 'uk' | 'ru'): void {
  const t = authCopy[language];
  fireEvent.click(screen.getByRole('button', { name: t.submit.login }));
  expect(screen.getByRole('button', { name: t.forgotLink })).toBeInTheDocument();
  expect(screen.getByLabelText(t.email)).toBeInTheDocument();
  expect(screen.queryByText(t.leads.verifiedSignInAgain)).not.toBeInTheDocument();
}

/** The API around one confirmation, after which the session may be gone. */
function stubConfirmation({ endsSession }: { readonly endsSession: boolean }): void {
  let isConfirmed = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/auth/verify-email') {
        isConfirmed = true;
        return Promise.resolve(ok({ status: 'verified', signInRequired: true }));
      }
      if (path === '/auth/me') {
        return Promise.resolve(isConfirmed && endsSession ? signedOut() : ok(account));
      }
      if (path === '/profiles') return Promise.resolve(ok([profile]));
      if (path === '/auth/google/status') return Promise.resolve(ok({ enabled: false }));
      return Promise.resolve(ok(null));
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('a confirmation link that asks for a new sign-in', () => {
  it('opens the sign-in dialog when the signed-in session has ended', async () => {
    stubConfirmation({ endsSession: true });
    window.history.replaceState(null, '', '/?verify_email=token-123');

    render(<App />);

    expect(await screen.findByText(authCopy.en.leads.verifiedSignInAgain)).toBeInTheDocument();
    expectSuccessStatus(authCopy.en.leads.verifiedSignInAgain);
    expect(screen.queryByText(authCopy.en.leads.verified)).not.toBeInTheDocument();
    followSignIn('en');
  });

  it('keeps a session that the confirmation did not end', async () => {
    stubConfirmation({ endsSession: false });
    window.history.replaceState(null, '', '/?verify_email=token-123');

    render(<App />);

    expect(await screen.findByText(authCopy.en.leads.verified)).toBeInTheDocument();
    expect(window.location.pathname).toBe('/profiles');
  });

  it.each(['en', 'uk', 'ru'] as const)('tells a visitor how to get back in (%s)', async (lang) => {
    stubConfirmation({ endsSession: true });

    render(
      <AuthScreen
        language={lang}
        onAuthed={() => Promise.resolve()}
        error={null}
        onError={() => {}}
        onBack={() => {}}
        initialMode="login"
        emailAction={{ kind: 'verify', token: 'token-123' }}
      />,
    );

    expect(await screen.findByText(authCopy[lang].leads.verifiedSignInAgain)).toBeInTheDocument();
    expectSuccessStatus(authCopy[lang].leads.verifiedSignInAgain);
    expect(screen.getByRole('button', { name: authCopy[lang].toHome })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: authCopy[lang].toWorkspace })).toBeNull();
    followSignIn(lang);
  });
});
