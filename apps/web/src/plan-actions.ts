import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Account } from './api';
import type { AppModel } from './app-model';
import { isPublicDocument, isWorkspaceScreen } from './app-routes';
import type { ChosenPlan } from './Pricing';
import { WORKSPACE_PATHS } from './workspace-paths';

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
        if (window.location.href !== href) window.history.replaceState(null, '', href);
        app.setScreen(screen);
        app.setAuthOrigin(null);
        return;
      }
      navigate('home');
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
