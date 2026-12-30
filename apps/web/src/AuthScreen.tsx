// Sign in, create an account, reset a password, confirm an email.
//
// This was the only screen of the app still written in English literals: the
// language switcher changed everything around it and left the first form a new
// owner fills in half-translated. It also drew two password fields when a reset
// link was followed — the sign-in field and "New password", both bound to the
// same value.
//
// It no longer asks whether to be remembered for 7 days. The question put a
// cookie-lifetime decision in front of someone who came here to sign in, and
// the honest answer for almost everyone is the default: the session cookie the
// server sets when nothing is requested, which lasts as long as the browser
// session. `rememberMe: false` is sent explicitly rather than left out, so the
// lifetime this form asks for is stated at the call site instead of depending
// on a schema default on the other side of the wire.

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { trackEvent } from './analytics';
import { ApiRequestError, apiRequest, type Account } from './api';
import { prepareGoogleReturn } from './google-auth-return';
import { readInitialRoute } from './app-routes';
import { authCopy } from './auth-copy';
import { authFormProblem } from './auth-validation';
import { AlertDialog, Button, Field, Window } from './components';
import { copy, type Language } from './i18n';
import { plausibleGoal } from './plausible';
import { publicPagePath } from './public-page-routing';
import { siteChromeCopy } from './site-chrome-copy';

export type AuthMode = 'login' | 'register';
export type EmailAction = {
  readonly kind: 'verify' | 'reset';
  readonly token: string;
  /** The confirmation link was already answered: it ended the session. */
  readonly isSignInRequired?: boolean;
};
/** The answer to a confirmation link. */
export type EmailConfirmation = {
  readonly status: 'verified';
  /** Set when the confirmation ended the account's sessions and password. */
  readonly signInRequired?: boolean;
};

export function AuthScreen(props: {
  language: Language;
  onAuthed: (account: Account) => Promise<void>;
  error: string | null;
  onError: (value: string | null) => void;
  onBack: () => void;
  initialMode: AuthMode;
  emailAction: EmailAction | null;
  /** The site a visitor typed on the home page, checked once the account exists. */
  pendingSite?: string | null;
}) {
  const t = authCopy[props.language];
  const legal = copy[props.language].legal;
  const [mode, setMode] = useState<AuthMode>(props.initialMode);
  const [forgotPassword, setForgotPassword] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<
    'idle' | 'working' | 'verified' | 'sign-in-again' | 'failed'
  >('idle');
  const verificationStarted = useRef(false);
  const [isSigningInAgain, setIsSigningInAgain] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<'loading' | 'ready'>('loading');
  const googleErrorHandled = useRef(false);
  const isReset = props.emailAction?.kind === 'reset';
  const isVerification = props.emailAction?.kind === 'verify' && !isSigningInAgain;
  const isAlreadyAnswered = props.emailAction?.isSignInRequired === true;
  const confirmation = isAlreadyAnswered ? 'sign-in-again' : verificationStatus;
  const { onError } = props;

  useEffect(() => {
    if (!isVerification || isAlreadyAnswered) return;
    if (props.emailAction === null || verificationStarted.current) return;
    verificationStarted.current = true;
    setVerificationStatus('working');
    void apiRequest<EmailConfirmation>(
      `/auth/verify-email?token=${encodeURIComponent(props.emailAction.token)}`,
    )
      .then(({ signInRequired }) =>
        setVerificationStatus(signInRequired ? 'sign-in-again' : 'verified'),
      )
      .catch((caught) => {
        // Without an end state the page kept saying "checking…" forever after
        // the error dialog was closed, with nothing left to do.
        setVerificationStatus('failed');
        onError(caught instanceof Error ? caught.message : t.verificationFailed);
      });
  }, [isVerification, isAlreadyAnswered, props.emailAction, onError, t.verificationFailed]);

  useEffect(() => {
    let active = true;
    void apiRequest<{ enabled: boolean }>('/auth/google/status')
      .then((status) => {
        if (active) setGoogleEnabled(status.enabled);
      })
      .catch(() => {
        if (active) setGoogleEnabled(false);
      })
      .finally(() => {
        if (active) setGoogleStatus('ready');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (googleErrorHandled.current) return;
    const url = new URL(window.location.href);
    const code = url.searchParams.get('google_auth_error');
    if (code === null) return;
    googleErrorHandled.current = true;
    url.searchParams.delete('google_auth_error');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    onError(
      code === 'email_exists'
        ? t.googleEmailExists
        : code === 'cancelled'
          ? t.googleCancelled
          : code === 'use_email'
            ? t.googleUseEmail
            : code === 'email_changed'
              ? t.googleEmailChanged
              : t.googleFailed,
    );
  }, [
    onError,
    t.googleEmailExists,
    t.googleCancelled,
    t.googleFailed,
    t.googleUseEmail,
    t.googleEmailChanged,
  ]);

  const startGoogle = async (): Promise<void> => {
    setBusy(true);
    props.onError(null);
    try {
      const { url } = await apiRequest<{ url: string }>('/auth/google/start', {
        method: 'POST',
        body: JSON.stringify({ rememberMe: false, language: props.language }),
      });
      prepareGoogleReturn(readInitialRoute());
      window.location.assign(url);
    } catch {
      props.onError(t.googleFailed);
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    props.onError(null);
    const problem = authFormProblem({
      kind: forgotPassword ? 'forgot' : isReset ? 'reset' : mode,
      email,
      password,
    });
    if (problem !== null) {
      props.onError(t.problems[problem]);
      return;
    }
    setBusy(true);
    try {
      if (forgotPassword) {
        await apiRequest<{ status: string }>('/auth/password-reset/request', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim() }),
        });
        setSent(true);
        return;
      }
      if (isReset && props.emailAction !== null) {
        await apiRequest<{ status: string }>('/auth/password-reset/confirm', {
          method: 'POST',
          body: JSON.stringify({ token: props.emailAction.token, password }),
        });
        setResetDone(true);
        return;
      }
      const account = await apiRequest<Account>(`/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password, rememberMe: false }),
      });
      // GA4's recommended names, so both land in the standard acquisition reports.
      trackEvent(mode === 'register' ? 'sign_up' : 'login', { method: 'email' });
      // The same milestone in the cookieless count, which asks for no consent
      // and so counts the registrations GA4 never sees. Registrations only: a
      // sign-in is a returning account, and `login` is not one of the names in
      // PLAUSIBLE_GOALS.
      if (mode === 'register') plausibleGoal('sign_up');
      await props.onAuthed(account);
    } catch (caught) {
      props.onError(submitErrorMessage(caught, t));
    } finally {
      setBusy(false);
    }
  };

  const title = isVerification
    ? t.titles.verify
    : isReset
      ? t.titles.reset
      : forgotPassword
        ? t.titles.forgot
        : t.titles[mode];
  const isConfirmed = confirmation === 'verified' || confirmation === 'sign-in-again';
  const heading = isVerification
    ? isConfirmed
      ? t.headings.verified
      : t.headings.verify
    : isReset
      ? resetDone
        ? t.headings.resetDone
        : t.headings.reset
      : forgotPassword
        ? t.headings.forgot
        : t.headings[mode];
  const lead = isVerification
    ? confirmation === 'working'
      ? t.leads.verifying
      : confirmation === 'verified'
        ? t.leads.verified
        : confirmation === 'sign-in-again'
          ? t.leads.verifiedSignInAgain
          : confirmation === 'failed'
            ? t.leads.verifyFailed
            : t.leads.verifyPending
    : isReset
      ? resetDone
        ? t.leads.resetDone
        : t.leads.reset
      : forgotPassword
        ? sent
          ? t.leads.forgotSent
          : t.leads.forgot
        : mode === 'register'
          ? props.pendingSite
            ? t.leads.registerForSite(props.pendingSite)
            : null
          : t.leads.login;
  const signingIn = !isVerification && !isReset && !forgotPassword && !sent;
  const choosingPassword = (signingIn || (isReset && !resetDone)) && !isVerification;
  const passwordType = showPassword ? 'text' : 'password';

  return (
    <Window
      title={title}
      className="window--dialog"
      onClose={props.onBack}
      closeLabel={siteChromeCopy[props.language].closeWindow}
    >
      {/* noValidate: the browser's own bubble speaks the browser's language, not
          the page's; authFormProblem says the same things in the reader's. */}
      <form className="stack" onSubmit={submit} noValidate>
        {/* Creating an account shows no heading or pitch: the window title
            already says what this is, and on a phone the two lines pushed the
            form itself below the fold. The heading stays for screen readers. */}
        <div>
          <h1
            id="auth-title"
            className={mode === 'register' && signingIn ? 'sr-only' : 'section-heading'}
          >
            {heading}
          </h1>
          {lead === null ? null : (
            <p className="muted" role={isVerification ? 'status' : undefined}>
              {lead}
            </p>
          )}
        </div>
        {signingIn ? (
          <div className="stack">
            <Button
              onClick={() => {
                void startGoogle();
              }}
              disabled={busy || !googleEnabled}
            >
              {busy ? t.working : t.googleContinue}
            </Button>
            {googleStatus === 'loading' ? (
              <p className="muted" role="status">
                {t.googleChecking}
              </p>
            ) : googleStatus === 'ready' && !googleEnabled ? (
              <p className="muted">{t.googleUnavailable}</p>
            ) : null}
            <p className="muted">{t.googleOrEmail}</p>
          </div>
        ) : null}
        {!isVerification && !isReset ? (
          <Field
            label={t.email}
            name="email"
            autoComplete={mode === 'login' ? 'username' : 'email'}
            value={email}
            onChange={setEmail}
            type="email"
            placeholder={t.emailPlaceholder}
          />
        ) : null}
        {choosingPassword ? (
          <>
            <Field
              label={isReset ? t.newPassword : t.password}
              name="password"
              autoComplete={mode === 'login' && !isReset ? 'current-password' : 'new-password'}
              value={password}
              onChange={setPassword}
              type={passwordType}
              placeholder={t.passwordPlaceholder}
              trailing={
                <PasswordVisibilityToggle
                  isVisible={showPassword}
                  label={showPassword ? t.hidePassword : t.showPassword}
                  onToggle={() => setShowPassword(!showPassword)}
                />
              }
            />
          </>
        ) : null}
        <div className="button-row">
          {!isVerification && !sent && !resetDone ? (
            <Button type="submit" variant="primary" disabled={busy}>
              {busy
                ? t.working
                : isReset
                  ? t.submit.reset
                  : forgotPassword
                    ? t.submit.forgot
                    : t.submit[mode]}
            </Button>
          ) : null}
          {isVerification && confirmation === 'sign-in-again' ? (
            <Button
              variant="primary"
              onClick={() => {
                setMode('login');
                setIsSigningInAgain(true);
              }}
            >
              {t.submit.login}
            </Button>
          ) : null}
          {isVerification || isReset || resetDone ? null : !forgotPassword ? (
            <Button onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
              {mode === 'login' ? t.toRegister : t.toLogin}
            </Button>
          ) : (
            <Button
              onClick={() => {
                setForgotPassword(false);
                setSent(false);
              }}
            >
              {t.toLogin}
            </Button>
          )}
          <Button onClick={props.onBack}>
            {isVerification && confirmation === 'verified' ? t.toWorkspace : t.toHome}
          </Button>
        </div>
        {mode === 'login' && !forgotPassword && !isVerification && !isReset ? (
          <button
            className="auth__text-action"
            type="button"
            onClick={() => {
              setForgotPassword(true);
              props.onError(null);
            }}
          >
            {t.forgotLink}
          </button>
        ) : null}
        {/* The fine print closes the form, under the buttons it applies to. */}
        {signingIn ? (
          <p className="muted auth__legal">
            {mode === 'login' ? t.cookieNote : t.consentNote}
            <a href={publicPagePath('terms', props.language)}>{legal.terms.title}</a>
            {' · '}
            <a href={publicPagePath('privacy', props.language)}>{legal.privacy.title}</a>
            {' · '}
            <a href={publicPagePath('cookies', props.language)}>{legal.cookies.title}</a>
          </p>
        ) : null}
        {props.error ? (
          <AlertDialog
            message={props.error}
            language={props.language}
            onClose={() => props.onError(null)}
          />
        ) : null}
      </form>
    </Window>
  );
}

/**
 * Show or hide the password: an eye inside the field, as people expect from
 * every other sign-in form, instead of a checkbox row of its own. Its label
 * says what a press does next (show or hide), so it carries no `aria-pressed`.
 */
function PasswordVisibilityToggle(props: {
  readonly isVisible: boolean;
  readonly label: string;
  readonly onToggle: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="field__trailing-button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onToggle}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <path
          d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
        {props.isVisible ? (
          <path d="M4 20 20 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        ) : null}
      </svg>
    </button>
  );
}

/**
 * The server's refusals are friendly sentences except VALIDATION, whose message
 * lists schema issues for developers. The form checks the usual mistakes before
 * sending, so this only covers what slipped past it.
 */
function submitErrorMessage(
  caught: unknown,
  t: { readonly failed: string; readonly checkFields: string },
): string {
  if (caught instanceof ApiRequestError && caught.code === 'VALIDATION') return t.checkFields;
  return caught instanceof Error ? caught.message : t.failed;
}
