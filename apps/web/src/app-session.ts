// How a session starts: reading who is signed in and putting them on the screen
// their address asked for, including a confirmation link opened in a browser
// that is already signed in.

import { useCallback, useEffect, useRef } from 'react';

import { apiRequest, ApiRequestError, type Account, type Scan } from './api';
import type { OpenScanById } from './app-navigation';
import {
  isPublicDocument,
  isTerminalScan,
  isWorkspaceScreen,
  newScanPath,
  pathForScreen,
  scanRoutePreference,
  type Screen,
} from './app-routes';
import type { AppState, VisitorIntent } from './app-state';
import { authCopy } from './auth-copy';
import type { EmailConfirmation } from './AuthScreen';
import { startFreeCheckForSite } from './auto-free-check';
import { freeCheckLinkCopy } from './free-check-link';
import { consumeGoogleReturn } from './google-auth-return';
import { isLanguage, readStoredLanguage, type Language } from './i18n';
import {
  SIGN_IN_LINK_FAILED,
  spendSignInLinkFromAddress,
  finishSignInLink,
  type SignInLinkOutcome,
} from './sign-in-link';

type ConfirmEmailSignedIn = (token: string, current: Account) => Promise<void>;

type SessionBoot = Pick<
  AppState,
  | 'setIntent'
  | 'setAuthMode'
  | 'entryRoute'
  | 'setAccount'
  | 'setBooting'
  | 'setSessionError'
  | 'sessionAttempt'
  | 'reloadProfiles'
  | 'setScreen'
  | 'setSelectedProfile'
  | 'setSelectedScan'
  | 'setTourOpen'
  | 'setNewScanPlan'
  | 'setError'
  | 'setFreeAiAskScanId'
  | 'setStartingCheckFor'
  | 'freeCheckStarting'
> & {
  readonly language: Language;
  readonly openScanById: OpenScanById;
  readonly confirmEmailSignedIn: ConfirmEmailSignedIn;
};

/**
 * Confirms the address in a verification link opened in a browser that is
 * already signed in, and shows the owner their workspace. When the confirmation
 * ended that session, the sign-in dialog opens instead.
 */
export function useConfirmEmailSignedIn(
  language: Language,
  {
    resetProfiles,
    setAccount,
    setEmailAction,
    setError,
    setNotice,
    setScreen,
    setSelectedProfile,
  }: Pick<
    AppState,
    | 'resetProfiles'
    | 'setAccount'
    | 'setEmailAction'
    | 'setError'
    | 'setNotice'
    | 'setScreen'
    | 'setSelectedProfile'
  >,
): ConfirmEmailSignedIn {
  // Read by the boot effect, which runs once and must not re-run on a language switch.
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  return useCallback(async (token: string, current: Account) => {
    setEmailAction(null);
    setScreen('desktop');
    window.history.replaceState(null, '', pathForScreen('desktop', null));
    try {
      const { signInRequired } = await apiRequest<EmailConfirmation>(
        `/auth/verify-email?token=${encodeURIComponent(token)}`,
      );
      // The link may belong to another account than the one signed in here, so
      // the session itself says whether it survived.
      const account = signInRequired
        ? await readSessionAccount()
        : { ...current, emailVerified: true };
      if (account === null) {
        setAccount(null);
        resetProfiles();
        setSelectedProfile(null);
        setEmailAction({ kind: 'verify', token, isSignInRequired: true });
        setScreen('auth');
        window.history.replaceState(null, '', pathForScreen('auth', null));
        return;
      }
      setAccount(account);
      setNotice(authCopy[languageRef.current].leads.verified);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Verification failed');
    }
  }, []);
}

/** Who this browser is signed in as, or null once the session is gone. */
async function readSessionAccount(): Promise<Account | null> {
  try {
    return await apiRequest<Account>('/auth/me');
  } catch (caught) {
    if (caught instanceof ApiRequestError && caught.status === 401) return null;
    throw caught;
  }
}

/**
 * Reads the session once, on mount. A public document never waits for it; any
 * other screen waits, and a visitor who followed a workspace link is asked to
 * sign in.
 */
export function useSessionBoot(boot: SessionBoot): void {
  const { entryRoute, setAccount, setBooting, setScreen, setSessionError, sessionAttempt } = boot;
  const { openScanById, confirmEmailSignedIn, language, setError } = boot;
  const hasRequestedPlan = useRef(false);
  useEffect(() => {
    if (entryRoute.screen === 'new-scan') {
      const url = new URL(window.location.href);
      const plan = url.searchParams.get('plan');
      if (plan === 'Basic' || plan === 'Complete') {
        boot.setNewScanPlan(plan);
        hasRequestedPlan.current = true;
        url.searchParams.delete('plan');
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      }
    }
    if (entryRoute.screen === 'not-found') {
      // A missing page needs no session, and a signed-in owner must not be moved
      // on to a running scan from an address that names nothing.
      setBooting(false);
      return;
    }
    // A sign-in link is spent first, so the session read below is the one it
    // opened. With no link the session is read at once, as it always was.
    const signIn = spendSignInLinkFromAddress();
    let linkOutcome: SignInLinkOutcome | null = null;
    const readSession = (): Promise<Account> =>
      signIn === null
        ? apiRequest<Account>('/auth/me')
        : signIn.then((outcome) => {
            linkOutcome = outcome;
            return apiRequest<Account>('/auth/me');
          });
    if (isPublicDocument(entryRoute.screen)) {
      // A public document renders at once for anyone and never waits on the API.
      // The session is read alongside only so its header can offer the workspace
      // to a signed-in reader, as the header on every other page does.
      setBooting(false);
      readSession()
        .then(setAccount)
        .catch((caught: unknown) => {
          // Either way the header keeps its visitor state. A visitor with no
          // session is the ordinary answer; anything else is worth a console line.
          if (caught instanceof ApiRequestError && caught.status === 401) return;
          console.error('FluxRadar session unavailable', caught);
        });
      return;
    }
    const reopenFreeLink = () => {
      if (!linkOutcome || linkOutcome.signedIn || !linkOutcome.site) return false;
      boot.setIntent({ site: linkOutcome.site, plan: null });
      boot.setAuthMode('free-check');
      setError(freeCheckLinkCopy[language].expired);
      setScreen('auth');
      return true;
    };
    readSession()
      .then((value) => {
        return restoreSignedInSession(
          value,
          boot,
          finishSignInLink(signIn, linkOutcome),
          hasRequestedPlan.current,
        );
      })
      .catch((caught: unknown) => {
        // Authentication is required before any workspace screen is fetched. The
        // same home surface then presents the login modal without exposing
        // whether another account owns the requested scan.
        if (caught instanceof ApiRequestError && caught.status === 401) {
          finishSignInLink(signIn, linkOutcome);
          if (reopenFreeLink()) return;
          // A link that no longer works says so where the visitor can sign in
          // instead. Someone it failed for who is still signed in hears nothing:
          // they are where the link was taking them.
          if (linkOutcome?.signedIn === false) {
            setError(SIGN_IN_LINK_FAILED[language]);
            setScreen('auth');
            return;
          }
          if (entryRoute.scanId !== null || isWorkspaceScreen(entryRoute.screen)) setScreen('auth');
          return;
        }
        console.error('FluxRadar session unavailable', caught);
        setSessionError(
          caught instanceof Error ? caught.message : 'FluxRadar is temporarily unavailable.',
        );
      })
      .finally(() => setBooting(false));
  }, [
    entryRoute.scanId,
    entryRoute.screen,
    entryRoute.emailAction,
    openScanById,
    confirmEmailSignedIn,
    sessionAttempt,
  ]);
}

/**
 * The address a visitor typed before signing in with Google, carried out after
 * the redirect brought them back.
 *
 * The same rule as the sign-in dialog's own path (`followIntentFor`): with no
 * paid plan picked the free homepage check starts at once; with one picked, or
 * when the site could not be saved, the add-a-site form opens on the address.
 * It lives here because the redirect reloads the app, and the boot is all that
 * runs before the first screen is drawn.
 */
async function followReturnedSite(
  pending: { readonly site: string; readonly plan: VisitorIntent['plan'] },
  googleLanguage: Language | null,
  account: Account,
  boot: SessionBoot,
): Promise<void> {
  const { freeCheckStarting, setBooting, setScreen, setStartingCheckFor } = boot;
  const withLanguage = (path: string): string => {
    if (googleLanguage === null) return path;
    return `${path}${path.includes('?') ? '&' : '?'}lang=${googleLanguage}`;
  };
  const openAddSite = (): void => {
    setScreen('desktop');
    window.history.replaceState(
      null,
      '',
      withLanguage(`/profiles?add=${encodeURIComponent(pending.site)}`),
    );
  };
  // Nothing to start: the form, at once, with no window flashing over it.
  if (pending.plan !== null || account.freeCheckUsed === true || freeCheckStarting.current) {
    if (!freeCheckStarting.current) openAddSite();
    return;
  }
  freeCheckStarting.current = true;
  // The boot loader would otherwise stay up for as long as the site takes to
  // answer; the workspace opens under a window that says what is happening,
  // and stays covered until the screen the start ends on is in place.
  setScreen('desktop');
  setStartingCheckFor(pending.site);
  setBooting(false);
  try {
    await finishReturnedStart(pending.site, googleLanguage, account, boot, {
      openAddSite,
      withLanguage,
    });
  } finally {
    freeCheckStarting.current = false;
    setStartingCheckFor(null);
  }
}

/** The automatic start of `followReturnedSite`, from the request to the screen it ends on. */
async function finishReturnedStart(
  site: string,
  googleLanguage: Language | null,
  account: Account,
  boot: SessionBoot,
  routes: { readonly openAddSite: () => void; readonly withLanguage: (path: string) => string },
): Promise<void> {
  const { reloadProfiles, setAccount, setError, setFreeAiAskScanId, setNewScanPlan } = boot;
  const { setScreen, setSelectedProfile, setSelectedScan } = boot;
  const outcome = await startFreeCheckForSite(
    site,
    googleLanguage ?? readStoredLanguage(),
    account,
  );
  if (outcome.kind === 'free-check-used') {
    routes.openAddSite();
    return;
  }
  if (outcome.kind === 'profile-failed') {
    setError(outcome.message);
    routes.openAddSite();
    return;
  }
  setSelectedProfile(outcome.profile);
  // A failed re-read keeps the list and says so; the next screen still opens.
  await reloadProfiles();
  if (outcome.kind !== 'started') {
    setError(outcome.message);
    setNewScanPlan(null);
    setScreen('new-scan');
    window.history.replaceState(null, '', routes.withLanguage(newScanPath(outcome.profile.id)));
    return;
  }
  // Functional, like `onScanCreated`: requests have passed since the session
  // was read, and this must not write that older copy back.
  setAccount((current) => (current === null ? null : { ...current, freeCheckUsed: true }));
  setFreeAiAskScanId(outcome.scan.id);
  setSelectedScan(outcome.scan);
  setScreen('scan');
  window.history.replaceState(
    null,
    '',
    routes.withLanguage(pathForScreen('scan', outcome.scan.id)),
  );
}

/** Puts a signed-in owner on the screen their address asked for, or on their running scan. */
async function restoreSignedInSession(
  value: Account,
  boot: SessionBoot,
  freeSite: string | null,
  hasRequestedPlan: boolean,
): Promise<void> {
  const { entryRoute, confirmEmailSignedIn, openScanById, reloadProfiles } = boot;
  const { setAccount, setScreen, setSelectedProfile, setSelectedScan, setTourOpen } = boot;
  setAccount(value);
  try {
    // The loader has already logged a failure and raised the flag the
    // workspace shows; the rest of the restore waits for a list it can trust.
    const profiles = await reloadProfiles();
    if (profiles === null) return;
    // The site a new-scan address names. Matched against the owner's own
    // profiles, so an id that was edited, deleted or simply made up selects
    // nothing and the form falls back to its first site as before.
    if (entryRoute.profileId !== null) {
      const named = profiles.find((profile) => profile.id === entryRoute.profileId);
      if (named !== undefined) setSelectedProfile(named);
    }
    // The confirmation link is usually opened in the browser the owner is
    // already signed in to. That session used to land on an empty
    // workspace — the sign-in dialog that confirms the link is only drawn
    // for visitors — and the address stayed unconfirmed.
    if (entryRoute.emailAction?.kind === 'verify') {
      await confirmEmailSignedIn(entryRoute.emailAction.token, value);
      return;
    }
    if (entryRoute.emailAction?.kind === 'reset') return;
    // The language the visitor signed in from, handed back by the API on the
    // redirect so the workspace opens in it. Any interface language is valid
    // here: nothing is written in it, it only selects the UI.
    const requested = new URLSearchParams(window.location.search).get('lang');
    const googleLanguage = isLanguage(requested) ? requested : null;
    const languageSearch = googleLanguage === null ? '' : `?lang=${googleLanguage}`;
    if (freeSite) {
      await followReturnedSite({ site: freeSite, plan: null }, googleLanguage, value, boot);
      return;
    }
    const googleReturn = consumeGoogleReturn();
    if (new URLSearchParams(window.location.search).get('google_auth') === 'success') {
      const pending = googleReturn?.intent;
      boot.setNewScanPlan(pending?.plan ?? null);
      if (googleReturn?.route.scanId) {
        window.history.replaceState(
          null,
          '',
          pathForScreen(googleReturn.route.screen, googleReturn.route.scanId) + languageSearch,
        );
        await openScanById(
          googleReturn.route.scanId,
          scanRoutePreference(googleReturn.route.screen),
        );
        if (googleLanguage !== null) {
          const restoredUrl = new URL(window.location.href);
          restoredUrl.searchParams.set('lang', googleLanguage);
          window.history.replaceState(
            null,
            '',
            restoredUrl.pathname + restoredUrl.search + restoredUrl.hash,
          );
        }
      } else if (pending?.site) {
        await followReturnedSite(
          { site: pending.site, plan: pending.plan },
          googleLanguage,
          value,
          boot,
        );
      } else if (pending?.plan) {
        setScreen('new-scan');
        window.history.replaceState(null, '', '/scan' + languageSearch);
      } else {
        const target =
          googleReturn !== null && isWorkspaceScreen(googleReturn.route.screen)
            ? googleReturn.route.screen
            : 'desktop';
        setScreen(target);
        const requestedProfileId = googleReturn?.route.profileId ?? null;
        const requestedProfile = profiles.find((profile) => profile.id === requestedProfileId);
        if (target === 'new-scan' && requestedProfile !== undefined)
          setSelectedProfile(requestedProfile);
        const targetUrl = new URL(
          target === 'new-scan'
            ? newScanPath(requestedProfile?.id ?? null)
            : pathForScreen(target, null),
          window.location.origin,
        );
        if (googleLanguage !== null) targetUrl.searchParams.set('lang', googleLanguage);
        window.history.replaceState(null, '', targetUrl.pathname + targetUrl.search);
        if (value.onboarding?.status === 'pending') setTourOpen(true);
      }
      return;
    }
    // Someone already signed in who opens /login has nothing to sign in to.
    if (entryRoute.screen === 'auth') {
      setScreen('desktop');
      window.history.replaceState(null, '', pathForScreen('desktop', null));
      return;
    }
    if (entryRoute.scanId !== null) {
      await openScanById(entryRoute.scanId, scanRoutePreference(entryRoute.screen));
      return;
    }
    // Keep the explicit plan ahead of onboarding, including on session retry.
    if (hasRequestedPlan) return;
    if (value.onboarding?.status === 'pending') {
      setScreen('desktop');
      window.history.replaceState(null, '', pathForScreen('desktop', null));
      setTourOpen(true);
      return;
    }
    // A workspace URL is an explicit request for that screen, so the
    // active-scan shortcut below must not overrule it — someone who opened
    // their reports did not ask to be moved to a running scan.
    if (isWorkspaceScreen(entryRoute.screen)) return;
    const active = await apiRequest<Scan | null>('/scans/active');
    if (active !== null) {
      setSelectedScan(active);
      const target: Screen = isTerminalScan(active) ? 'results' : 'scan';
      window.history.replaceState(null, '', pathForScreen(target, active.id));
      setScreen(target);
    }
  } catch (caught: unknown) {
    console.error('FluxRadar boot data unavailable', caught);
  }
}
