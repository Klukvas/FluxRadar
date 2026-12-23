// The state the app shell keeps across screens, in the groups it falls into.
//
// These were declared one after another at the top of the shell component. They
// keep their initial values; only their order relative to one another changed,
// which React does not observe: a state hook is matched to its call position,
// and that position is the same on every render.

import { useCallback, useEffect, useRef, useState } from 'react';

import { apiRequest, type Account, type CurrentPlan, type Scan, type SiteProfile } from './api';
import {
  readInitialRoute,
  type InitialRoute,
  type PublicDocumentScreen,
  type Screen,
} from './app-routes';
import { googleRetryIntent, rememberGoogleIntent } from './google-auth-return';
import type { ChosenPlan } from './Pricing';

/** What a visitor asked for before they had an account. */
export interface VisitorIntent {
  readonly site: string | null;
  readonly plan: ChosenPlan | null;
}

/** Where the app is, and the sign-in dialog a visitor may have open over it. */
function useRouteState(initialRoute?: InitialRoute) {
  const [entryRoute] = useState<InitialRoute>(() => initialRoute ?? readInitialRoute());
  const [screen, setScreen] = useState<Screen>(entryRoute.screen);
  const [emailAction, setEmailAction] = useState(entryRoute.emailAction);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'free-check'>('login');
  const [authOrigin, setAuthOrigin] = useState<{
    screen: PublicDocumentScreen;
    href: string;
  } | null>(null);
  // Back and successful sign-in leave auth without calling the close handler.
  useEffect(() => {
    if (screen !== 'auth') setAuthOrigin(null);
  }, [screen]);
  const [intent, setIntent] = useState<VisitorIntent | null>(googleRetryIntent);
  useEffect(() => rememberGoogleIntent(intent), [intent]);
  return {
    entryRoute,
    screen,
    setScreen,
    emailAction,
    setEmailAction,
    authMode,
    setAuthMode,
    authOrigin,
    setAuthOrigin,
    intent,
    setIntent,
  };
}

/** The newest site read that has answered, and what it found (null: it failed). */
type ProfilesAnswer = { readonly request: number; readonly profiles: SiteProfile[] | null };

/** Who is signed in, the sites they saved, and what the workspace shows them first. */
function useSessionState() {
  const [account, setAccount] = useState<Account | null>(null);
  const [profiles, setProfiles] = useState<SiteProfile[]>([]);
  // A failed load is not an empty account: without this the workspace said
  // "no sites yet" and invited the owner to add a duplicate.
  const [profilesFailed, setProfilesFailed] = useState(false);
  // Only the newest read may write: a late reply from an older one (a retry
  // racing the boot, or a read still running at sign-out) would otherwise put
  // back a list or a failure that is no longer true.
  const profilesRequest = useRef(0);
  const profilesSession = useRef(0);
  const newestRead = useRef<Promise<SiteProfile[] | null>>(Promise.resolve(null));
  const newestAnswer = useRef<ProfilesAnswer>({ request: 0, profiles: null });
  /**
   * What a read that was overtaken tells its caller. It writes nothing, but it
   * must not say "failed" either: the boot stops on null, and two boot effects
   * overtake each other's read. A read overtaken by a sign-out says nothing.
   */
  const supersededAnswer = useCallback(
    (request: number, session: number, loaded: SiteProfile[] | null) => {
      if (session !== profilesSession.current) return Promise.resolve(null);
      const newest = newestAnswer.current;
      if (newest.request > request) return Promise.resolve(newest.profiles);
      if (loaded === null) return newestRead.current;
      // Its own list, not a wait for the newer read: that read may be held
      // until this caller moves on, as the second boot effect's read is.
      newestAnswer.current = { request, profiles: loaded };
      return Promise.resolve(loaded);
    },
    [],
  );
  /** Reads the sites again. Never throws: a failure keeps the list, raises the flag and returns null. */
  const reloadProfiles = useCallback((): Promise<SiteProfile[] | null> => {
    const request = ++profilesRequest.current;
    const session = profilesSession.current;
    const read = (async (): Promise<SiteProfile[] | null> => {
      let loaded: SiteProfile[] | null;
      try {
        loaded = await apiRequest<SiteProfile[]>('/profiles');
      } catch (caught: unknown) {
        if (request === profilesRequest.current)
          console.error('FluxRadar sites could not be loaded', caught);
        loaded = null;
      }
      if (request !== profilesRequest.current) return supersededAnswer(request, session, loaded);
      newestAnswer.current = { request, profiles: loaded };
      if (loaded === null) {
        setProfilesFailed(true);
        return null;
      }
      setProfiles(loaded);
      setProfilesFailed(false);
      return loaded;
    })();
    newestRead.current = read;
    return read;
  }, [supersededAnswer]);
  /** Forgets the sites, and any read still running, when the session ends. */
  const resetProfiles = useCallback(() => {
    profilesRequest.current += 1;
    profilesSession.current += 1;
    setProfiles([]);
    setProfilesFailed(false);
  }, []);
  const [booting, setBooting] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const retrySession = useCallback(() => {
    setSessionError(null);
    setBooting(true);
    setSessionAttempt((attempt) => attempt + 1);
  }, []);
  const [tourOpen, setTourOpen] = useState(false);
  const [verifyBannerHidden, setVerifyBannerHidden] = useState(false);
  return {
    account,
    setAccount,
    profiles,
    setProfiles,
    profilesFailed,
    setProfilesFailed,
    reloadProfiles,
    resetProfiles,
    booting,
    setBooting,
    sessionError,
    setSessionError,
    sessionAttempt,
    retrySession,
    tourOpen,
    setTourOpen,
    verifyBannerHidden,
    setVerifyBannerHidden,
  };
}

/** The site, scan, problem and plan the owner is working with. */
function useSelectionState() {
  const [selectedProfile, setSelectedProfile] = useState<SiteProfile | null>(null);
  // Which profile the reports list is scoped to; null lists the whole account.
  const [reportsProfile, setReportsProfile] = useState<SiteProfile | null>(null);
  const [selectedScan, setSelectedScan] = useState<Scan | null>(null);
  const updateSelectedScan = useCallback((scan: Scan) => setSelectedScan(scan), []);
  // The problem the Issue Center opens on, when "Fix these first" sent the owner there.
  const [issueRuleFilter, setIssueRuleFilter] = useState<string | null>(null);
  // The plan the scan form opens on: chosen on the pricing cards, or from a
  // report's upgrade button (Complete from a Free report's upsell or locked
  // preview, and from the Action Plan's locked block).
  const [newScanPlan, setNewScanPlan] = useState<CurrentPlan | null>(null);
  // The Free check started straight from the public page's address field. It
  // was launched without its AI question — nobody had been shown the consent —
  // so its progress screen asks for it (auto-free-check.ts, FreeAiAsk.tsx).
  const [freeAiAskScanId, setFreeAiAskScanId] = useState<string | null>(null);
  // One automatic start at a time: a second press of the home page's button
  // while the first is still asking the site would race it to the screen.
  const freeCheckStarting = useRef(false);
  // The site whose free check is being started, while it is: drawn as a
  // "checking your site" window over whatever screen is current.
  const [startingCheckFor, setStartingCheckFor] = useState<string | null>(null);
  return {
    selectedProfile,
    setSelectedProfile,
    reportsProfile,
    setReportsProfile,
    selectedScan,
    setSelectedScan,
    updateSelectedScan,
    issueRuleFilter,
    setIssueRuleFilter,
    newScanPlan,
    setNewScanPlan,
    freeAiAskScanId,
    setFreeAiAskScanId,
    freeCheckStarting,
    startingCheckFor,
    setStartingCheckFor,
  };
}

/** The alert for what failed, and its counterpart for what just worked. */
function useFeedbackState() {
  const [error, setError] = useState<string | null>(null);
  // A confirmation for what just worked — "Password changed", "Status saved" —
  // pinned where the owner is looking, like the error alert.
  const [notice, setNotice] = useState<string | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);
  return { error, setError, notice, setNotice, clearNotice };
}

export function useAppState(initialRoute?: InitialRoute) {
  const route = useRouteState(initialRoute);
  const session = useSessionState();
  const selection = useSelectionState();
  const feedback = useFeedbackState();
  return { ...route, ...session, ...selection, ...feedback };
}

export type AppState = Readonly<ReturnType<typeof useAppState>>;
