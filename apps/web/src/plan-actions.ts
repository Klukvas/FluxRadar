import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Account } from './api';
import type { AppModel } from './app-model';
import { isPublicDocument, isWorkspaceScreen } from './app-routes';
import type { ChosenPlan } from './Pricing';
import { publicPagePath } from './public-page-routing';
import { WORKSPACE_PATHS } from './workspace-paths';

/** Marks the history entry the sign-in dialog pushed over a public page. */
export const AUTH_DIALOG_ENTRY_KEY = 'fluxAuthDialog';

function isAuthDialogEntry(): boolean {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && AUTH_DIALOG_ENTRY_KEY in state;
}

/** Guest offers share the email link, sign-in and paid plan dialogs. */
export function visitorHandlers(app: AppModel) {
  const { navigate, setAccount, setAuthMode, setEmailAction, setError, setIntent } = app;
  function openAuth(mode: AppModel['authMode']) {
    setError(null);
    setAuthMode(mode);
    // Snapshot before navigate changes the URL, keeping the first opener in a batch.
    const origin = isPublicDocument(app.screen)
      ? { screen: app.screen, href: window.location.href }
      : null;
    app.setAuthOrigin((current) => current ?? origin);
    navigate('auth');
    // Close pops this entry, so the page is not left in history twice.
    // A second opener in the same batch replaces the entry and marks it again.
    if (origin !== null || app.authOrigin !== null) {
      window.history.replaceState({ [AUTH_DIALOG_ENTRY_KEY]: true }, '', window.location.href);
    }
  }
  return {
    // The Basic dialog made a guest account: the page is now the signed-in one.
    onGuestAccount: (account: Account) => setAccount(account),
    onSignInForPlan: (site: string | null, plan: ChosenPlan) => {
      setIntent({ site, plan });
      openAuth('login');
    },
    onStartSite: (site: string | null) => {
      setIntent(site === null ? null : { site, plan: null });
      openAuth('free-check');
    },
    onChoosePlan: (plan: ChosenPlan) => {
      setIntent({ site: null, plan });
      openAuth('register');
    },
    onCloseAuth: () => {
      setError(null);
      setEmailAction(null);
      setIntent(null);
      if (app.authOrigin) {
        const { screen, href } = app.authOrigin;
        app.setScreen(screen);
        app.setAuthOrigin(null);
        // A signed-in owner's hand-off to Basic calls location.assign right
        // after this close, and a pending Back could race that navigation.
        const leavesPageNext = app.account !== null;
        if (isAuthDialogEntry() && !leavesPageNext) window.history.back();
        else if (window.location.href !== href) window.history.replaceState(null, '', href);
        return;
      }
      // Replace: the dialog arrived without its own entry (/login, a deep link).
      window.history.replaceState(null, '', publicPagePath('home', app.language));
      app.setScreen('home');
    },
  };
}

export function ownerPlanHandlers(
  app: Pick<AppModel, 'screen' | 'language' | 'setNewScanPlan' | 'navigate'>,
) {
  return {
    onChoosePlan: (plan: ChosenPlan) => {
      if (!isWorkspaceScreen(app.screen)) {
        // Let workspace boot load the owner's saved sites before the form opens.
        const query = new URLSearchParams({ plan, lang: app.language });
        window.location.assign(`${WORKSPACE_PATHS['new-scan']}?${query.toString()}`);
        return;
      }
      app.setNewScanPlan(plan);
      app.navigate('new-scan');
    },
  };
}

export interface PlanActions {
  renderAuth?: (openBasic: () => void) => ReactNode;
  onStartSite?: (site: string | null) => void;
  onChoosePlan: (plan: ChosenPlan) => void;
  onGuestAccount?: (account: Account) => void;
  onSignInForPlan?: (site: string | null, plan: ChosenPlan) => void;
}

export interface PublicNavigationGuard {
  readonly disabled: boolean;
  /** Event handlers can run again before React renders the disabled controls. */
  readonly beginSite: () => boolean;
  readonly release: () => void;
}

/** Lock before analytics, even while React is still rendering the previous screen. */
export function usePublicNavigation(
  signedIn: boolean,
  actions: PlanActions,
  authOpen = actions.renderAuth !== undefined,
) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pending, setPending] = useState<ChosenPlan | 'site' | null>(null);
  const navigating = useRef(false);
  const wasAuthOpen = useRef(authOpen);
  function release() {
    navigating.current = false;
    setPending(null);
  }
  useEffect(() => {
    // Dismissal (including Back) releases the guard. A hand-off to Express
    // or to an owner's pending workspace navigation keeps the new guard.
    if (wasAuthOpen.current && !authOpen && !dialogOpen && pending === null) release();
    wasAuthOpen.current = authOpen;
  }, [authOpen, dialogOpen, pending]);
  useEffect(() => {
    // Back can restore this same document, including its disabled controls.
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      if (!dialogOpen && !authOpen) release();
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [authOpen, dialogOpen]);

  const guard: PublicNavigationGuard = {
    disabled: pending !== null,
    beginSite: () => begin('site'),
    release,
  };
  function begin(target: ChosenPlan | 'site') {
    if (navigating.current) return false;
    navigating.current = true;
    if (signedIn) setPending(target);
    return true;
  }
  return {
    authDialog: actions.renderAuth?.(() => {
      release();
      if (!begin('Basic')) return;
      if (signedIn) actions.onChoosePlan('Basic');
      else setDialogOpen(true);
    }),
    pendingPlan: pending === 'site' ? null : pending,
    guard,
    dialogOpen,
    openBasic() {
      if (begin('Basic')) setDialogOpen(true);
    },
    closeBasic() {
      release();
      setDialogOpen(false);
    },
    onChoosePlan(plan: ChosenPlan) {
      if (begin(plan)) actions.onChoosePlan(plan);
    },
    onStartSite(site: string | null) {
      if (actions.onStartSite && begin('site')) actions.onStartSite(site);
    },
  };
}

export function publicPlanActions(app: AppModel): PlanActions {
  if (app.account === null) return visitorHandlers(app);
  return {
    ...ownerPlanHandlers(app),
    onStartSite: (site) => {
      // Public documents only read the session. Let workspace boot load the saved sites.
      const query = new URLSearchParams();
      if (site !== null) query.set('add', site);
      query.set('lang', app.language);
      window.location.assign(`${WORKSPACE_PATHS.desktop}?${query.toString()}`);
    },
  };
}
